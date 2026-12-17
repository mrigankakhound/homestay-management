import { Router } from 'express';
import { prisma } from '../config/prisma';
import { authenticate, requirePermission } from '../middleware/auth';
import { validateRequest } from '../middleware/validate';
import { PERMISSIONS } from '../utils/permissions';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../utils/response';
import { NotFoundError } from '../utils/errors';
import { recordAuditLog } from '../utils/audit';
import { d, maxZero, sumMoney } from '../utils/decimal';
import { guestSchema, uuidParam } from '../validators/schemas';

const router = Router();
router.use(authenticate);

function maskIdProof(idNumber: string | null | undefined, canViewFull: boolean): string | null {
  if (!idNumber) return null;
  if (canViewFull) return idNumber;
  if (idNumber.length <= 4) return '****';
  return `${'*'.repeat(Math.max(4, idNumber.length - 4))}${idNumber.slice(-4)}`;
}

router.get('/', requirePermission(PERMISSIONS.GUESTS_READ), async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req);
    const search = String(req.query.search || '').trim();
    const canViewId = req.user!.permissions.includes(PERMISSIONS.GUESTS_VIEW_ID);

    const where = search
      ? {
          OR: [
            { fullName: { contains: search, mode: 'insensitive' as const } },
            { mobile: { contains: search, mode: 'insensitive' as const } },
            { email: { contains: search, mode: 'insensitive' as const } },
          ],
        }
      : {};

    const [guests, total] = await Promise.all([
      prisma.guest.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          _count: { select: { bookings: true, stays: true } },
        },
      }),
      prisma.guest.count({ where }),
    ]);

    const mapped = guests.map((g) => ({
      ...g,
      idProofNumber: maskIdProof(g.idProofNumber, canViewId),
    }));

    return sendPaginated(res, mapped, {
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
  requirePermission(PERMISSIONS.GUESTS_READ),
  validateRequest({ params: uuidParam }),
  async (req, res, next) => {
    try {
      const canViewId = req.user!.permissions.includes(PERMISSIONS.GUESTS_VIEW_ID);
      const guest = await prisma.guest.findUnique({
        where: { id: req.params.id },
        include: {
          bookings: {
            orderBy: { createdAt: 'desc' },
            include: {
              bookingRooms: { include: { room: { select: { roomNumber: true } } } },
              invoices: {
                where: { type: 'TAX_INVOICE' },
                select: { id: true, invoiceNumber: true, grandTotal: true, status: true },
              },
              payments: {
                where: { status: 'SUCCESS' },
                select: { amount: true },
              },
              refunds: {
                where: { status: 'SUCCESS' },
                select: { amount: true },
              },
            },
          },
          stays: {
            orderBy: { checkInAt: 'desc' },
            include: { room: { select: { roomNumber: true } } },
          },
        },
      });

      if (!guest) throw new NotFoundError('Guest');

      let totalInvoiced = d(0);
      let totalPaid = d(0);
      let totalRefunded = d(0);

      for (const b of guest.bookings) {
        const invSum = sumMoney(b.invoices.map((i) => i.grandTotal));
        const paySum = sumMoney(b.payments.map((p) => p.amount));
        const refSum = sumMoney(b.refunds.map((r) => r.amount));
        totalInvoiced = totalInvoiced.plus(invSum);
        totalPaid = totalPaid.plus(paySum);
        totalRefunded = totalRefunded.plus(refSum);
      }

      const outstandingBalance = maxZero(totalInvoiced.minus(totalPaid).plus(totalRefunded));

      if (canViewId && guest.idProofNumber) {
        await recordAuditLog({
          userId: req.user!.id,
          action: 'GUEST_ID_VIEWED',
          entityType: 'Guest',
          entityId: guest.id,
          ipAddress: req.ip,
        });
      }

      return sendSuccess(res, {
        ...guest,
        idProofNumber: maskIdProof(guest.idProofNumber, canViewId),
        financialSummary: {
          totalInvoiced: totalInvoiced.toFixed(2),
          totalPaid: totalPaid.toFixed(2),
          totalRefunded: totalRefunded.toFixed(2),
          outstandingBalance: outstandingBalance.toFixed(2),
        },
      });
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  '/',
  requirePermission(PERMISSIONS.GUESTS_WRITE),
  validateRequest({ body: guestSchema }),
  async (req, res, next) => {
    try {
      const created = await prisma.$transaction(async (tx) => {
        const guest = await tx.guest.create({
          data: {
            fullName: req.body.fullName.trim(),
            mobile: req.body.mobile.trim(),
            email: req.body.email ? req.body.email.trim().toLowerCase() : null,
            address: req.body.address || null,
            idProofType: req.body.idProofType || null,
            idProofNumber: req.body.idProofNumber || null,
            adultsCount: req.body.adultsCount,
            childrenCount: req.body.childrenCount,
            notes: req.body.notes || null,
            defaultCountryCode: req.body.defaultCountryCode || 'IN',
            whatsappOptIn: req.body.whatsappOptIn ?? true,
            whatsappOptOut: req.body.whatsappOptOut ?? false,
            promotionalOptIn: req.body.promotionalOptIn ?? false,
            consentSource: req.body.consentSource || 'FRONT_DESK',
            consentRecordedAt: new Date(),
          },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'GUEST_CREATED',
            entityType: 'Guest',
            entityId: guest.id,
            newValues: { fullName: guest.fullName, mobile: guest.mobile },
            ipAddress: req.ip,
          },
          tx,
        );
        return guest;
      });
      return sendCreated(res, created, 'Guest registered');
    } catch (err) {
      return next(err);
    }
  },
);

router.put(
  '/:id',
  requirePermission(PERMISSIONS.GUESTS_WRITE),
  validateRequest({ params: uuidParam, body: guestSchema }),
  async (req, res, next) => {
    try {
      const existing = await prisma.guest.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new NotFoundError('Guest');

      const updated = await prisma.$transaction(async (tx) => {
        const guest = await tx.guest.update({
          where: { id: existing.id },
          data: {
            fullName: req.body.fullName.trim(),
            mobile: req.body.mobile.trim(),
            email: req.body.email ? req.body.email.trim().toLowerCase() : null,
            address: req.body.address || null,
            idProofType: req.body.idProofType || null,
            idProofNumber:
              req.body.idProofNumber !== undefined ? req.body.idProofNumber : existing.idProofNumber,
            adultsCount: req.body.adultsCount,
            childrenCount: req.body.childrenCount,
            notes: req.body.notes || null,
            ...(req.body.defaultCountryCode !== undefined
              ? { defaultCountryCode: req.body.defaultCountryCode }
              : {}),
            ...(req.body.whatsappOptIn !== undefined
              ? { whatsappOptIn: req.body.whatsappOptIn, consentRecordedAt: new Date() }
              : {}),
            ...(req.body.whatsappOptOut !== undefined
              ? { whatsappOptOut: req.body.whatsappOptOut, consentRecordedAt: new Date() }
              : {}),
            ...(req.body.promotionalOptIn !== undefined
              ? { promotionalOptIn: req.body.promotionalOptIn, consentRecordedAt: new Date() }
              : {}),
            ...(req.body.consentSource !== undefined
              ? { consentSource: req.body.consentSource }
              : {}),
          },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'GUEST_UPDATED',
            entityType: 'Guest',
            entityId: guest.id,
            oldValues: {
              fullName: existing.fullName,
              mobile: existing.mobile,
              email: existing.email,
              address: existing.address,
            },
            newValues: {
              fullName: guest.fullName,
              mobile: guest.mobile,
              email: guest.email,
              address: guest.address,
            },
            ipAddress: req.ip,
          },
          tx,
        );
        return guest;
      });
      return sendSuccess(res, updated, 'Guest information updated');
    } catch (err) {
      return next(err);
    }
  },
);

export default router;

