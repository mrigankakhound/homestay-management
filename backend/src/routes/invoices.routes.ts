import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { authenticate, requirePermission } from '../middleware/auth';
import { validateRequest } from '../middleware/validate';
import { idempotencyGuard } from '../middleware/idempotency';
import { PERMISSIONS } from '../utils/permissions';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../utils/response';
import { AppError, ConflictError, NotFoundError } from '../utils/errors';
import { recordAuditLog } from '../utils/audit';
import { generateSequenceNumber } from '../services/sequence.service';
import { generateInvoicePdfBuffer } from '../services/pdf.service';
import { d, maxZero, round2, sumMoney } from '../utils/decimal';
import { creditNoteSchema, uuidParam } from '../validators/schemas';

const router = Router();
router.use(authenticate);

async function fetchInvoiceWithDetails(invoiceId: string) {
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId },
    include: {
      items: true,
      parentInvoice: { select: { id: true, invoiceNumber: true } },
      creditNotes: { select: { id: true, invoiceNumber: true, grandTotal: true, issueDate: true } },
      issuedByUser: { select: { id: true, fullName: true } },
      stay: {
        include: {
          room: { include: { roomType: true } },
        },
      },
      booking: {
        include: {
          guest: true,
          bookingRooms: { include: { room: true } },
          payments: { where: { status: 'SUCCESS' }, orderBy: { paymentDate: 'asc' } },
          refunds: { where: { status: 'SUCCESS' }, orderBy: { refundDate: 'asc' } },
        },
      },
    },
  });
  if (!invoice) throw new NotFoundError('Invoice');
  return invoice;
}

router.get('/', requirePermission(PERMISSIONS.INVOICES_READ), async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req);
    const search = String(req.query.search || '').trim();
    const status = req.query.status ? String(req.query.status) : undefined;
    const from = req.query.from ? new Date(String(req.query.from)) : undefined;
    const to = req.query.to ? new Date(String(req.query.to)) : undefined;

    const where: Prisma.InvoiceWhereInput = {
      ...(status ? { status: status as never } : {}),
      ...(from || to
        ? {
            issueDate: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { invoiceNumber: { contains: search, mode: 'insensitive' } },
              { booking: { bookingNumber: { contains: search, mode: 'insensitive' } } },
              { booking: { guest: { fullName: { contains: search, mode: 'insensitive' } } } },
              { booking: { guest: { mobile: { contains: search, mode: 'insensitive' } } } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.invoice.findMany({
        where,
        skip,
        take: limit,
        orderBy: { issueDate: 'desc' },
        include: {
          booking: {
            select: {
              id: true,
              bookingNumber: true,
              bookingType: true,
              guest: { select: { id: true, fullName: true, mobile: true } },
              payments: { where: { status: 'SUCCESS' }, select: { amount: true } },
              refunds: { where: { status: 'SUCCESS' }, select: { amount: true } },
            },
          },
          stay: {
            select: {
              room: { select: { roomNumber: true } },
            },
          },
        },
      }),
      prisma.invoice.count({ where }),
    ]);

    const enriched = items.map((inv) => {
      const paid = sumMoney(inv.booking.payments.map((p) => p.amount));
      const refunded = sumMoney(inv.booking.refunds.map((r) => r.amount));
      const balance = maxZero(d(inv.grandTotal).minus(paid).plus(refunded));
      return {
        ...inv,
        paidAmount: paid.toFixed(2),
        refundedAmount: refunded.toFixed(2),
        balanceDue: inv.type === 'CREDIT_NOTE' ? '0.00' : balance.toFixed(2),
      };
    });

    return sendPaginated(res, enriched, {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit) || 1,
    });
  } catch (err) {
    return next(err);
  }
});

router.get(
  '/:id',
  requirePermission(PERMISSIONS.INVOICES_READ),
  validateRequest({ params: uuidParam }),
  async (req, res, next) => {
    try {
      const invoice = await fetchInvoiceWithDetails(req.params.id);
      const paid = sumMoney(invoice.booking.payments.map((p) => p.amount));
      const refunded = sumMoney(invoice.booking.refunds.map((r) => r.amount));
      const credited = sumMoney(invoice.creditNotes.map((c) => c.grandTotal));
      const netTotal = maxZero(d(invoice.grandTotal).minus(credited));
      const balanceDue = maxZero(netTotal.minus(paid).plus(refunded));

      return sendSuccess(res, {
        ...invoice,
        summary: {
          paidAmount: paid.toFixed(2),
          refundedAmount: refunded.toFixed(2),
          creditedAmount: credited.toFixed(2),
          netTotal: netTotal.toFixed(2),
          balanceDue: balanceDue.toFixed(2),
        },
      });
    } catch (err) {
      return next(err);
    }
  },
);

router.get(
  '/:id/pdf',
  requirePermission(PERMISSIONS.INVOICES_READ),
  validateRequest({ params: uuidParam }),
  async (req, res, next) => {
    try {
      const invoice = await fetchInvoiceWithDetails(req.params.id);
      const property = await prisma.property.findFirst({ include: { settings: true } });
      if (!property || !property.settings) throw new NotFoundError('Property');

      const roomNumbers = invoice.stay?.room?.roomNumber
        ? invoice.stay.room.roomNumber
        : invoice.booking.bookingRooms.map((br) => br.room.roomNumber).join(', ');

      const pdfBuffer = await generateInvoicePdfBuffer({
        property,
        settings: property.settings,
        invoice: {
          invoiceNumber: invoice.invoiceNumber,
          type: invoice.type,
          status: invoice.status,
          issueDate: invoice.issueDate,
          billableUnits: invoice.billableUnits.toFixed(2),
          billableUnitLabel: invoice.billableUnitLabel,
          roomCharges: invoice.roomCharges.toFixed(2),
          extraCharges: invoice.extraCharges.toFixed(2),
          discountAmount: invoice.discountAmount.toFixed(2),
          taxableAmount: invoice.taxableAmount.toFixed(2),
          cgstAmount: invoice.cgstAmount.toFixed(2),
          sgstAmount: invoice.sgstAmount.toFixed(2),
          taxAmount: invoice.taxAmount.toFixed(2),
          grandTotal: invoice.grandTotal.toFixed(2),
          isGstInvoice: invoice.isGstInvoice,
          gstinSnapshot: invoice.gstinSnapshot,
          notes: invoice.notes,
          parentInvoiceNumber: invoice.parentInvoice?.invoiceNumber ?? null,
        },
        booking: {
          bookingNumber: invoice.booking.bookingNumber,
          bookingType: invoice.booking.bookingType,
          roomNumbers,
        },
        stay: invoice.stay
          ? {
              checkInAt: invoice.stay.checkInAt,
              actualCheckOutAt: invoice.stay.actualCheckOutAt,
            }
          : null,
        guest: {
          fullName: invoice.booking.guest.fullName,
          mobile: invoice.booking.guest.mobile,
          email: invoice.booking.guest.email,
          address: invoice.booking.guest.address,
        },
        items: invoice.items.map((item) => ({
          description: item.description,
          sacCode: item.sacCode,
          quantity: item.quantity.toFixed(2),
          unitPrice: item.unitPrice.toFixed(2),
          lineSubtotal: item.lineSubtotal.toFixed(2),
          taxPercentage: item.taxPercentage.toFixed(2),
          taxAmount: item.taxAmount.toFixed(2),
          totalAmount: item.totalAmount.toFixed(2),
        })),
        payments: invoice.booking.payments.map((p) => ({
          receiptNumber: p.receiptNumber,
          paymentType: p.paymentType,
          paymentMethod: p.paymentMethod,
          amount: p.amount.toFixed(2),
          paymentDate: p.paymentDate,
          referenceNumber: p.referenceNumber,
        })),
        refunds: invoice.booking.refunds.map((r) => ({
          refundNumber: r.refundNumber,
          amount: r.amount.toFixed(2),
          refundMethod: r.refundMethod,
          refundDate: r.refundDate,
        })),
      });

      const disposition = req.query.download === 'true' ? 'attachment' : 'inline';
      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `${disposition}; filename="${invoice.invoiceNumber}.pdf"`);
      return res.send(pdfBuffer);
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  '/:id/credit-note',
  requirePermission(PERMISSIONS.INVOICES_CREDIT_NOTE),
  idempotencyGuard(),
  validateRequest({ params: uuidParam, body: creditNoteSchema }),
  async (req, res, next) => {
    try {
      const original = await prisma.invoice.findUnique({
        where: { id: req.params.id },
        include: { creditNotes: true },
      });
      if (!original) throw new NotFoundError('Invoice');
      if (original.type === 'CREDIT_NOTE') {
        throw new ConflictError('Cannot issue a credit note against another credit note');
      }

      const alreadyCredited = sumMoney(original.creditNotes.map((c) => c.grandTotal));
      const maxCreditable = maxZero(d(original.grandTotal).minus(alreadyCredited));
      const reqAmount = round2(d(req.body.amount));

      if (reqAmount.gt(maxCreditable)) {
        throw new AppError(
          `Credit note amount exceeds remaining creditable invoice total (${maxCreditable.toFixed(2)})`,
          400,
          'CREDIT_EXCEEDS_INVOICE',
        );
      }

      const settings = await prisma.propertySettings.findFirst();
      const creditNote = await prisma.$transaction(async (tx) => {
        const cnNumber = await generateSequenceNumber(
          settings?.creditNotePrefix || 'CN',
          'invoice',
          tx,
        );

        const created = await tx.invoice.create({
          data: {
            invoiceNumber: cnNumber,
            type: 'CREDIT_NOTE',
            status: 'ISSUED',
            bookingId: original.bookingId,
            stayId: original.stayId,
            parentInvoiceId: original.id,
            billableUnits: '1.00',
            billableUnitLabel: 'Adjustment',
            roomCharges: reqAmount.toFixed(2),
            extraCharges: '0.00',
            discountAmount: '0.00',
            taxableAmount: reqAmount.toFixed(2),
            cgstAmount: '0.00',
            sgstAmount: '0.00',
            taxAmount: '0.00',
            grandTotal: reqAmount.toFixed(2),
            isGstInvoice: original.isGstInvoice,
            gstinSnapshot: original.gstinSnapshot,
            billingSnapshot: {
              parentInvoiceNumber: original.invoiceNumber,
              reason: req.body.reason,
            } as Prisma.InputJsonValue,
            notes: req.body.reason.trim(),
            issuedBy: req.user!.id,
            items: {
              create: [
                {
                  category: 'GENERAL',
                  description: `Credit Note for ${original.invoiceNumber}: ${req.body.reason.trim()}`,
                  quantity: '1.00',
                  unitPrice: reqAmount.toFixed(2),
                  lineSubtotal: reqAmount.toFixed(2),
                  taxPercentage: '0.00',
                  cgstAmount: '0.00',
                  sgstAmount: '0.00',
                  taxAmount: '0.00',
                  totalAmount: reqAmount.toFixed(2),
                },
              ],
            },
          },
          include: { items: true },
        });

        const totalCreditedNow = alreadyCredited.plus(reqAmount);
        if (totalCreditedNow.gte(d(original.grandTotal))) {
          await tx.invoice.update({
            where: { id: original.id },
            data: { status: 'CREDITED' },
          });
        }

        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'CREDIT_NOTE_ISSUED',
            entityType: 'Invoice',
            entityId: created.id,
            newValues: {
              creditNoteNumber: created.invoiceNumber,
              parentInvoiceNumber: original.invoiceNumber,
              amount: created.grandTotal,
              reason: req.body.reason,
            },
            ipAddress: req.ip,
          },
          tx,
        );

        return created;
      });

      return sendCreated(res, creditNote, 'Credit note issued');
    } catch (err) {
      return next(err);
    }
  },
);

export default router;

