import { Router } from 'express';
import { prisma } from '../config/prisma';
import { authenticate, requirePermission } from '../middleware/auth';
import { validateRequest } from '../middleware/validate';
import { idempotencyGuard } from '../middleware/idempotency';
import { PERMISSIONS } from '../utils/permissions';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../utils/response';
import { AppError, NotFoundError } from '../utils/errors';
import { recordAuditLog } from '../utils/audit';
import { generateSequenceNumber } from '../services/sequence.service';
import { generateReceiptPdfBuffer } from '../services/pdf.service';
import {
  dispatchEventsAfterCommit,
  enqueueOutboxEventInTx,
} from '../services/notifications/notificationQueue.service';
import { d, maxZero, round2, sumMoney } from '../utils/decimal';
import { createPaymentSchema, createRefundSchema, uuidParam } from '../validators/schemas';

export const paymentsRouter = Router();
paymentsRouter.use(authenticate);

async function recomputeInvoiceStatus(invoiceId: string, tx: typeof prisma | Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) {
  const invoice = await tx.invoice.findUnique({
    where: { id: invoiceId },
    include: {
      creditNotes: { select: { grandTotal: true } },
    },
  });
  if (!invoice || invoice.type === 'CREDIT_NOTE') return;

  const [payments, refunds] = await Promise.all([
    tx.payment.findMany({ where: { bookingId: invoice.bookingId, status: 'SUCCESS' } }),
    tx.refund.findMany({ where: { bookingId: invoice.bookingId, status: 'SUCCESS' } }),
  ]);

  const netInvoiceTotal = maxZero(
    d(invoice.grandTotal).minus(sumMoney(invoice.creditNotes.map((c) => c.grandTotal))),
  );
  const netPaid = sumMoney(payments.map((p) => p.amount)).minus(sumMoney(refunds.map((r) => r.amount)));

  let status: 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' | 'CREDITED' = 'ISSUED';
  if (netInvoiceTotal.eq(0) && invoice.creditNotes.length > 0) {
    status = 'CREDITED';
  } else if (netPaid.gte(netInvoiceTotal)) {
    status = 'PAID';
  } else if (netPaid.gt(0)) {
    status = 'PARTIALLY_PAID';
  }

  await tx.invoice.update({
    where: { id: invoice.id },
    data: { status },
  });
}

paymentsRouter.get('/', requirePermission(PERMISSIONS.PAYMENTS_READ), async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req);
    const status = req.query.status ? String(req.query.status) : undefined;
    const method = req.query.method ? String(req.query.method) : undefined;
    const bookingId = req.query.bookingId ? String(req.query.bookingId) : undefined;
    const from = req.query.from ? new Date(String(req.query.from)) : undefined;
    const to = req.query.to ? new Date(String(req.query.to)) : undefined;

    const where = {
      ...(status ? { status: status as never } : {}),
      ...(method ? { paymentMethod: method as never } : {}),
      ...(bookingId ? { bookingId } : {}),
      ...(from || to
        ? {
            paymentDate: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.payment.findMany({
        where,
        skip,
        take: limit,
        orderBy: { paymentDate: 'desc' },
        include: {
          booking: {
            select: {
              id: true,
              bookingNumber: true,
              guest: { select: { id: true, fullName: true, mobile: true } },
            },
          },
          invoice: { select: { id: true, invoiceNumber: true } },
          recordedByUser: { select: { id: true, fullName: true } },
        },
      }),
      prisma.payment.count({ where }),
    ]);

    return sendPaginated(res, items, {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    });
  } catch (err) {
    return next(err);
  }
});

paymentsRouter.post(
  '/',
  requirePermission(PERMISSIONS.PAYMENTS_WRITE),
  idempotencyGuard(),
  validateRequest({ body: createPaymentSchema }),
  async (req, res, next) => {
    try {
      const {
        bookingId,
        invoiceId,
        paymentType,
        paymentMethod,
        status,
        amount,
        referenceNumber,
        paymentDate,
        notes,
      } = req.body;

      const paymentOutboxIds: string[] = [];
      const created = await prisma.$transaction(async (tx) => {
        const [booking, settings] = await Promise.all([
          tx.booking.findUnique({ where: { id: bookingId } }),
          tx.propertySettings.findFirst(),
        ]);
        if (!booking) throw new NotFoundError('Booking');

        let resolvedInvoiceId = invoiceId || null;
        if (!resolvedInvoiceId) {
          const latestInvoice = await tx.invoice.findFirst({
            where: { bookingId, type: 'TAX_INVOICE' },
            orderBy: { issueDate: 'desc' },
          });
          if (latestInvoice) resolvedInvoiceId = latestInvoice.id;
        }

        const receiptNumber = await generateSequenceNumber(
          settings?.receiptPrefix || 'RCP',
          'payment',
          tx,
        );

        const payment = await tx.payment.create({
          data: {
            receiptNumber,
            bookingId,
            invoiceId: resolvedInvoiceId,
            paymentType,
            paymentMethod,
            status,
            amount: round2(d(amount)).toFixed(2),
            referenceNumber: referenceNumber || null,
            paymentDate: paymentDate || new Date(),
            notes: notes || null,
            recordedBy: req.user!.id,
          },
          include: {
            booking: { select: { bookingNumber: true } },
            invoice: { select: { invoiceNumber: true } },
          },
        });

        if (resolvedInvoiceId && status === 'SUCCESS') {
          await recomputeInvoiceStatus(resolvedInvoiceId, tx);
        }

        if (payment.status === 'SUCCESS') {
          const payEv = await enqueueOutboxEventInTx(tx, {
            eventType: 'PAYMENT_SUCCESS',
            aggregateType: 'Payment',
            aggregateId: payment.id,
            idempotencyKey: `payment-success:${payment.id}`,
          });
          paymentOutboxIds.push(payEv.id);
        }

        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'PAYMENT_RECORDED',
            entityType: 'Payment',
            entityId: payment.id,
            newValues: {
              receiptNumber: payment.receiptNumber,
              amount: payment.amount,
              method: payment.paymentMethod,
              status: payment.status,
            },
            ipAddress: req.ip,
          },
          tx,
        );

        return payment;
      });

      await dispatchEventsAfterCommit(paymentOutboxIds);

      return sendCreated(res, created, 'Payment recorded');
    } catch (err) {
      return next(err);
    }
  },
);

paymentsRouter.get(
  '/:id/receipt-pdf',
  requirePermission(PERMISSIONS.PAYMENTS_READ),
  validateRequest({ params: uuidParam }),
  async (req, res, next) => {
    try {
      const payment = await prisma.payment.findUnique({
        where: { id: req.params.id },
        include: {
          booking: {
            include: { guest: true },
          },
        },
      });
      if (!payment) throw new NotFoundError('Payment');

      const property = await prisma.property.findFirst({ include: { settings: true } });
      if (!property) throw new NotFoundError('Property');

      const pdfBuffer = await generateReceiptPdfBuffer({
        property,
        currencyCode: property.settings?.currencyCode || 'INR',
        receiptNumber: payment.receiptNumber,
        bookingNumber: payment.booking.bookingNumber,
        guestName: payment.booking.guest.fullName,
        guestMobile: payment.booking.guest.mobile,
        paymentType: payment.paymentType,
        paymentMethod: payment.paymentMethod,
        amount: payment.amount.toFixed(2),
        paymentDate: payment.paymentDate,
        referenceNumber: payment.referenceNumber,
        notes: payment.notes,
      });

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `inline; filename="${payment.receiptNumber}.pdf"`);
      return res.send(pdfBuffer);
    } catch (err) {
      return next(err);
    }
  },
);

// ==========================================
// REFUNDS ROUTER (/api/v1/refunds)
// ==========================================
export const refundsRouter = Router();
refundsRouter.use(authenticate);

refundsRouter.get('/', requirePermission(PERMISSIONS.PAYMENTS_READ), async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req);
    const [items, total] = await Promise.all([
      prisma.refund.findMany({
        skip,
        take: limit,
        orderBy: { refundDate: 'desc' },
        include: {
          booking: {
            select: {
              id: true,
              bookingNumber: true,
              guest: { select: { fullName: true, mobile: true } },
            },
          },
          invoice: { select: { id: true, invoiceNumber: true } },
          processedByUser: { select: { id: true, fullName: true } },
        },
      }),
      prisma.refund.count(),
    ]);
    return sendPaginated(res, items, {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    });
  } catch (err) {
    return next(err);
  }
});

refundsRouter.post(
  '/',
  requirePermission(PERMISSIONS.REFUNDS_WRITE),
  idempotencyGuard(),
  validateRequest({ body: createRefundSchema }),
  async (req, res, next) => {
    try {
      const { bookingId, invoiceId, paymentId, amount, refundMethod, reason, referenceNumber } =
        req.body;

      const paymentOutboxIds: string[] = [];
      const created = await prisma.$transaction(async (tx) => {
        const booking = await tx.booking.findUnique({
          where: { id: bookingId },
          include: {
            payments: { where: { status: 'SUCCESS' } },
            refunds: { where: { status: 'SUCCESS' } },
          },
        });
        if (!booking) throw new NotFoundError('Booking');

        const totalPaid = sumMoney(booking.payments.map((p) => p.amount));
        const totalAlreadyRefunded = sumMoney(booking.refunds.map((r) => r.amount));
        const maxRefundable = maxZero(totalPaid.minus(totalAlreadyRefunded));
        const reqAmt = round2(d(amount));

        if (reqAmt.gt(maxRefundable)) {
          throw new AppError(
            `Refund amount (${reqAmt.toFixed(2)}) exceeds net collected amount (${maxRefundable.toFixed(2)})`,
            400,
            'REFUND_EXCEEDS_PAID',
          );
        }

        const refundNumber = await generateSequenceNumber('RF', 'refund', tx);
        const refund = await tx.refund.create({
          data: {
            refundNumber,
            bookingId,
            invoiceId: invoiceId || null,
            paymentId: paymentId || null,
            amount: reqAmt.toFixed(2),
            refundMethod,
            status: 'SUCCESS',
            reason: reason.trim(),
            referenceNumber: referenceNumber || null,
            processedBy: req.user!.id,
          },
        });

        if (invoiceId) {
          await recomputeInvoiceStatus(invoiceId, tx);
        }

        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'REFUND_PROCESSED',
            entityType: 'Refund',
            entityId: refund.id,
            newValues: {
              refundNumber: refund.refundNumber,
              bookingId,
              amount: refund.amount,
              reason: refund.reason,
            },
            ipAddress: req.ip,
          },
          tx,
        );

        return refund;
      });

      return sendCreated(res, created, 'Refund processed');
    } catch (err) {
      return next(err);
    }
  },
);

