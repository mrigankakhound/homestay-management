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
import { assertRoomAvailable, resolveEffectiveRatePlan } from '../services/availability.service';
import {
  calculateEstimatedBookingAmount,
  calculateStayBilling,
  PricingSnapshotData,
} from '../services/billing.service';
import { generateSequenceNumber } from '../services/sequence.service';
import {
  cancelStayReminderEventsInTx,
  dispatchEventsAfterCommit,
  enqueueOutboxEventInTx,
  removeScheduledBullJobs,
  scheduleStayReminderEventsInTx,
} from '../services/notifications/notificationQueue.service';
import { d, maxZero, round2, sumMoney } from '../utils/decimal';
import {
  checkInExistingSchema,
  checkoutSchema,
  extendStaySchema,
  stayChargeSchema,
  transferRoomSchema,
  uuidParam,
  walkInCheckInSchema,
} from '../validators/schemas';

async function loadBillingContext(stayId: string, actualCheckOutAt: Date, discountAmount = 0) {
  const stay = await prisma.stay.findUnique({
    where: { id: stayId },
    include: {
      booking: {
        include: {
          bookingRooms: true,
          payments: { where: { status: 'SUCCESS' } },
          refunds: { where: { status: 'SUCCESS' } },
          invoices: true,
        },
      },
      guest: true,
      room: { include: { roomType: true } },
      charges: { orderBy: { chargeDate: 'asc' } },
    },
  });

  if (!stay) throw new NotFoundError('Stay');

  const property = await prisma.property.findFirst({
    include: {
      settings: true,
      taxConfigurations: {
        where: { isActive: true },
        orderBy: { effectiveFrom: 'desc' },
      },
    },
  });
  if (!property || !property.settings) throw new NotFoundError('PropertySettings');

  const pricing = stay.booking.pricingSnapshot as unknown as PricingSnapshotData;
  const activeTaxRules = property.taxConfigurations
    .filter((t) => t.effectiveFrom <= actualCheckOutAt && (!t.effectiveTo || t.effectiveTo >= actualCheckOutAt))
    .map((t) => ({
      taxCategory: t.taxCategory,
      taxPercentage: t.taxPercentage.toFixed(2),
      cgstPercent: t.cgstPercent.toFixed(2),
      sgstPercent: t.sgstPercent.toFixed(2),
      sacCode: t.sacCode,
      minTariff: t.minTariff ? t.minTariff.toFixed(2) : null,
      maxTariff: t.maxTariff ? t.maxTariff.toFixed(2) : null,
    }));

  const billing = calculateStayBilling({
    bookingType: stay.booking.bookingType,
    checkInAt: stay.checkInAt,
    expectedCheckOutAt: stay.expectedCheckOutAt,
    actualCheckOutAt,
    adultsCount: stay.adultsCount,
    childrenCount: stay.childrenCount,
    pricing,
    overrideAmount: stay.booking.overrideAmount ? stay.booking.overrideAmount.toFixed(2) : null,
    discountAmount,
    stayCharges: stay.charges.map((c) => ({
      id: c.id,
      category: c.category,
      description: c.description,
      quantity: c.quantity.toFixed(2),
      unitPrice: c.unitPrice.toFixed(2),
      taxApplicable: c.taxApplicable,
      totalAmount: c.totalAmount.toFixed(2),
    })),
    isGstRegistered: property.settings.isGstRegistered,
    applyGstOnRoom: property.settings.applyGstOnRoom,
    applyGstOnServices: property.settings.applyGstOnServices,
    taxRules: activeTaxRules,
  });

  const totalPaid = sumMoney(stay.booking.payments.map((p) => p.amount));
  const totalRefunded = sumMoney(stay.booking.refunds.map((r) => r.amount));
  const remainingBalance = maxZero(d(billing.grandTotal).minus(totalPaid).plus(totalRefunded));

  return {
    stay,
    property,
    settings: property.settings,
    billing,
    totalPaid: totalPaid.toFixed(2),
    totalRefunded: totalRefunded.toFixed(2),
    remainingBalance: remainingBalance.toFixed(2),
  };
}

// ==========================================
// 1. CHECK-IN ROUTER (/api/v1/check-in)
// ==========================================
export const checkInRouter = Router();
checkInRouter.use(authenticate);

checkInRouter.post(
  '/',
  requirePermission(PERMISSIONS.CHECKIN_EXECUTE),
  validateRequest({ body: checkInExistingSchema }),
  async (req, res, next) => {
    try {
      const {
        bookingId,
        roomId,
        actualCheckInAt,
        expectedCheckOutAt,
        adultsCount,
        childrenCount,
        notes,
        advancePayment,
      } = req.body;

      const checkInTime = actualCheckInAt || new Date();
      const outboxIds: string[] = [];

      const result = await prisma.$transaction(async (tx) => {
        const booking = await tx.booking.findUnique({
          where: { id: bookingId },
          include: { bookingRooms: true, stays: true },
        });
        if (!booking) throw new NotFoundError('Booking');

        if (!['PENDING', 'CONFIRMED'].includes(booking.status)) {
          throw new ConflictError(`Cannot check in booking with status ${booking.status}`);
        }

        const bookingRoom = booking.bookingRooms[0];
        if (!bookingRoom) throw new AppError('Booking has no room assigned', 400, 'NO_ROOM');

        const targetRoomId = roomId || bookingRoom.roomId;
        const targetCheckOut = expectedCheckOutAt || booking.expectedCheckOut;
        const nextAdults = adultsCount ?? booking.adultsCount;
        const nextChildren = childrenCount ?? booking.childrenCount;

        if (targetCheckOut <= checkInTime) {
          throw new AppError('Expected checkout must be after actual check-in time', 400, 'INVALID_DATES');
        }

        const room = await tx.room.findUnique({ where: { id: targetRoomId } });
        if (!room) throw new NotFoundError('Room');

        if (nextAdults + nextChildren > room.maxGuests) {
          throw new AppError(
            `Room ${room.roomNumber} supports maximum ${room.maxGuests} guests`,
            400,
            'CAPACITY_EXCEEDED',
          );
        }

        await assertRoomAvailable(
          {
            roomId: targetRoomId,
            checkInAt: checkInTime,
            checkOutAt: targetCheckOut,
            excludeBookingId: booking.id,
          },
          tx,
        );

        await tx.bookingRoom.update({
          where: { id: bookingRoom.id },
          data: {
            roomId: targetRoomId,
            checkInAt: checkInTime,
            checkOutAt: targetCheckOut,
            isActive: true,
          },
        });

        await tx.booking.update({
          where: { id: booking.id },
          data: {
            status: 'CHECKED_IN',
            adultsCount: nextAdults,
            childrenCount: nextChildren,
          },
        });

        const stay = await tx.stay.create({
          data: {
            bookingId: booking.id,
            guestId: booking.guestId,
            roomId: targetRoomId,
            status: 'ACTIVE',
            checkInAt: checkInTime,
            expectedCheckOutAt: targetCheckOut,
            adultsCount: nextAdults,
            childrenCount: nextChildren,
            notes: notes || booking.notes,
          },
          include: {
            guest: true,
            room: { include: { roomType: true } },
            booking: true,
          },
        });

        if (advancePayment) {
          const settings = await tx.propertySettings.findFirst();
          const receiptNumber = await generateSequenceNumber(
            settings?.receiptPrefix || 'RCP',
            'payment',
            tx,
          );
          const advPay = await tx.payment.create({
            data: {
              receiptNumber,
              bookingId: booking.id,
              paymentType: 'ADVANCE',
              paymentMethod: advancePayment.paymentMethod,
              status: 'SUCCESS',
              amount: Number(advancePayment.amount).toFixed(2),
              referenceNumber: advancePayment.referenceNumber || null,
              notes: 'Advance payment collected at check-in',
              recordedBy: req.user!.id,
            },
          });
          const payEv = await enqueueOutboxEventInTx(tx, {
            eventType: 'PAYMENT_SUCCESS',
            aggregateType: 'Payment',
            aggregateId: advPay.id,
            idempotencyKey: `payment-success:${advPay.id}`,
          });
          outboxIds.push(payEv.id);
        }

        const ciEv = await enqueueOutboxEventInTx(tx, {
          eventType: 'CHECKED_IN',
          aggregateType: 'Stay',
          aggregateId: stay.id,
          idempotencyKey: `checked-in:${stay.id}`,
        });
        outboxIds.push(ciEv.id);

        const { createdEvents } = await scheduleStayReminderEventsInTx(tx, stay.id, targetCheckOut);
        outboxIds.push(...createdEvents.map((e) => e.id));

        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'GUEST_CHECKED_IN',
            entityType: 'Stay',
            entityId: stay.id,
            newValues: {
              bookingNumber: booking.bookingNumber,
              roomId: targetRoomId,
              checkInAt: checkInTime,
              expectedCheckOutAt: targetCheckOut,
            },
            ipAddress: req.ip,
          },
          tx,
        );

        return stay;
      });

      await dispatchEventsAfterCommit(outboxIds);

      return sendCreated(res, result, 'Guest checked in successfully');
    } catch (err) {
      return next(err);
    }
  },
);

checkInRouter.post(
  '/walk-in',
  requirePermission(PERMISSIONS.CHECKIN_EXECUTE),
  validateRequest({ body: walkInCheckInSchema }),
  async (req, res, next) => {
    try {
      const {
        guestId,
        guest: guestPayload,
        roomId,
        bookingType,
        actualCheckInAt,
        expectedCheckOutAt,
        adultsCount,
        childrenCount,
        notes,
        advancePayment,
      } = req.body;

      if (!guestId && !guestPayload) {
        throw new AppError('Either guestId or guest details must be provided', 400, 'GUEST_REQUIRED');
      }

      const checkInTime = actualCheckInAt || new Date();
      if (expectedCheckOutAt <= checkInTime) {
        throw new AppError('Expected checkout must be after check-in time', 400, 'INVALID_DATES');
      }

      const walkInOutboxIds: string[] = [];
      const result = await prisma.$transaction(async (tx) => {
        const [room, settings] = await Promise.all([
          tx.room.findUnique({ where: { id: roomId }, include: { roomType: true } }),
          tx.propertySettings.findFirst(),
        ]);
        if (!room) throw new NotFoundError('Room');

        if (adultsCount + childrenCount > room.maxGuests) {
          throw new AppError(
            `Room ${room.roomNumber} supports maximum ${room.maxGuests} guests`,
            400,
            'CAPACITY_EXCEEDED',
          );
        }

        await assertRoomAvailable(
          { roomId, checkInAt: checkInTime, checkOutAt: expectedCheckOutAt },
          tx,
        );

        let resolvedGuestId = guestId;
        if (!resolvedGuestId && guestPayload) {
          const newGuest = await tx.guest.create({
            data: {
              fullName: guestPayload.fullName.trim(),
              mobile: guestPayload.mobile.trim(),
              email: guestPayload.email ? guestPayload.email.trim().toLowerCase() : null,
              address: guestPayload.address || null,
              idProofType: guestPayload.idProofType || null,
              idProofNumber: guestPayload.idProofNumber || null,
              adultsCount,
              childrenCount,
              notes: guestPayload.notes || null,
            },
          });
          resolvedGuestId = newGuest.id;
        } else if (resolvedGuestId) {
          const g = await tx.guest.findUnique({ where: { id: resolvedGuestId } });
          if (!g) throw new NotFoundError('Guest');
        }

        const pricingSnapshot = await resolveEffectiveRatePlan(room.roomTypeId, checkInTime, tx);
        const estimate = calculateEstimatedBookingAmount({
          bookingType,
          expectedCheckIn: checkInTime,
          expectedCheckOut: expectedCheckOutAt,
          adultsCount,
          childrenCount,
          pricing: pricingSnapshot,
        });

        const bookingNumber = await generateSequenceNumber(
          settings?.bookingPrefix || 'BK',
          'booking',
          tx,
        );

        const booking = await tx.booking.create({
          data: {
            bookingNumber,
            guestId: resolvedGuestId!,
            bookingType,
            source: 'WALK_IN',
            status: 'CHECKED_IN',
            expectedCheckIn: checkInTime,
            expectedCheckOut: expectedCheckOutAt,
            adultsCount,
            childrenCount,
            pricingSnapshot: pricingSnapshot as unknown as Prisma.InputJsonValue,
            estimatedAmount: estimate.estimatedAmount,
            notes: notes || null,
            createdBy: req.user!.id,
            bookingRooms: {
              create: {
                roomId,
                checkInAt: checkInTime,
                checkOutAt: expectedCheckOutAt,
                ratePerUnit: estimate.ratePerUnit,
                pricingSnapshot: pricingSnapshot as unknown as Prisma.InputJsonValue,
                isActive: true,
              },
            },
          },
        });

        const stay = await tx.stay.create({
          data: {
            bookingId: booking.id,
            guestId: resolvedGuestId!,
            roomId,
            status: 'ACTIVE',
            checkInAt: checkInTime,
            expectedCheckOutAt,
            adultsCount,
            childrenCount,
            notes: notes || null,
          },
          include: {
            guest: true,
            room: { include: { roomType: true } },
            booking: true,
          },
        });

        if (advancePayment) {
          const receiptNumber = await generateSequenceNumber(
            settings?.receiptPrefix || 'RCP',
            'payment',
            tx,
          );
          const advPay = await tx.payment.create({
            data: {
              receiptNumber,
              bookingId: booking.id,
              paymentType: 'ADVANCE',
              paymentMethod: advancePayment.paymentMethod,
              status: 'SUCCESS',
              amount: Number(advancePayment.amount).toFixed(2),
              referenceNumber: advancePayment.referenceNumber || null,
              notes: 'Walk-in advance payment',
              recordedBy: req.user!.id,
            },
          });
          const payEv = await enqueueOutboxEventInTx(tx, {
            eventType: 'PAYMENT_SUCCESS',
            aggregateType: 'Payment',
            aggregateId: advPay.id,
            idempotencyKey: `payment-success:${advPay.id}`,
          });
          walkInOutboxIds.push(payEv.id);
        }

        const ciEv = await enqueueOutboxEventInTx(tx, {
          eventType: 'CHECKED_IN',
          aggregateType: 'Stay',
          aggregateId: stay.id,
          idempotencyKey: `checked-in:${stay.id}`,
        });
        walkInOutboxIds.push(ciEv.id);

        const { createdEvents } = await scheduleStayReminderEventsInTx(
          tx,
          stay.id,
          expectedCheckOutAt,
        );
        walkInOutboxIds.push(...createdEvents.map((e) => e.id));

        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'WALK_IN_CHECKED_IN',
            entityType: 'Stay',
            entityId: stay.id,
            newValues: {
              bookingNumber: booking.bookingNumber,
              roomId,
              bookingType,
              checkInAt: checkInTime,
            },
            ipAddress: req.ip,
          },
          tx,
        );

        return stay;
      });

      await dispatchEventsAfterCommit(walkInOutboxIds);

      return sendCreated(res, result, 'Walk-in check-in completed');
    } catch (err) {
      return next(err);
    }
  },
);

// ==========================================
// 2. STAYS ROUTER (/api/v1/stays)
// ==========================================
export const staysRouter = Router();
staysRouter.use(authenticate);

staysRouter.get('/', requirePermission(PERMISSIONS.STAYS_READ), async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req);
    const status = req.query.status ? String(req.query.status) : undefined;
    const search = String(req.query.search || '').trim();

    const where: Prisma.StayWhereInput = {
      ...(status ? { status: status as never } : {}),
      ...(search
        ? {
            OR: [
              { booking: { bookingNumber: { contains: search, mode: 'insensitive' } } },
              { guest: { fullName: { contains: search, mode: 'insensitive' } } },
              { guest: { mobile: { contains: search, mode: 'insensitive' } } },
              { room: { roomNumber: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.stay.findMany({
        where,
        skip,
        take: limit,
        orderBy: { checkInAt: 'desc' },
        include: {
          guest: { select: { id: true, fullName: true, mobile: true } },
          room: {
            select: {
              id: true,
              roomNumber: true,
              floor: true,
              roomType: { select: { id: true, name: true } },
            },
          },
          booking: {
            select: {
              id: true,
              bookingNumber: true,
              bookingType: true,
              estimatedAmount: true,
              overrideAmount: true,
              payments: { where: { status: 'SUCCESS' }, select: { amount: true } },
            },
          },
          charges: { select: { totalAmount: true } },
        },
      }),
      prisma.stay.count({ where }),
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

staysRouter.get(
  '/:id',
  requirePermission(PERMISSIONS.STAYS_READ),
  validateRequest({ params: uuidParam }),
  async (req, res, next) => {
    try {
      const checkOutPreviewAt = req.query.checkOutAt
        ? new Date(String(req.query.checkOutAt))
        : new Date();
      const discount = Number(req.query.discountAmount || 0);
      const ctx = await loadBillingContext(req.params.id, checkOutPreviewAt, discount);

      const canViewId = req.user!.permissions.includes(PERMISSIONS.GUESTS_VIEW_ID);
      if (!canViewId && ctx.stay.guest.idProofNumber) {
        ctx.stay.guest.idProofNumber = `****${ctx.stay.guest.idProofNumber.slice(-4)}`;
      }

      return sendSuccess(res, {
        stay: ctx.stay,
        billingPreview: ctx.billing,
        totalPaid: ctx.totalPaid,
        totalRefunded: ctx.totalRefunded,
        remainingBalance: ctx.remainingBalance,
      });
    } catch (err) {
      return next(err);
    }
  },
);

staysRouter.post(
  '/:id/extend',
  requirePermission(PERMISSIONS.STAYS_EXTEND),
  validateRequest({ params: uuidParam, body: extendStaySchema }),
  async (req, res, next) => {
    try {
      const existing = await prisma.stay.findUnique({
        where: { id: req.params.id },
        include: { booking: { include: { bookingRooms: true } } },
      });
      if (!existing) throw new NotFoundError('Stay');
      if (existing.status !== 'ACTIVE') {
        throw new ConflictError('Only ACTIVE stays can be extended');
      }

      const newEnd = req.body.newExpectedCheckOutAt;
      if (newEnd <= existing.checkInAt) {
        throw new AppError('New checkout time must be after check-in time', 400, 'INVALID_DATES');
      }

      let extendCancelledJobIds: string[] = [];
      let extendCreatedEventIds: string[] = [];
      const updated = await prisma.$transaction(async (tx) => {
        await assertRoomAvailable(
          {
            roomId: existing.roomId,
            checkInAt: existing.checkInAt,
            checkOutAt: newEnd,
            excludeBookingId: existing.bookingId,
            excludeStayId: existing.id,
          },
          tx,
        );

        const bookingRoom = existing.booking.bookingRooms[0];
        if (bookingRoom) {
          await tx.bookingRoom.update({
            where: { id: bookingRoom.id },
            data: { checkOutAt: newEnd },
          });
        }

        await tx.booking.update({
          where: { id: existing.bookingId },
          data: { expectedCheckOut: newEnd },
        });

        const stay = await tx.stay.update({
          where: { id: existing.id },
          data: {
            expectedCheckOutAt: newEnd,
            notes: req.body.notes ?? existing.notes,
          },
          include: { room: true, guest: true, booking: true },
        });

        const sched = await scheduleStayReminderEventsInTx(tx, stay.id, newEnd);
        extendCancelledJobIds = sched.cancelledBullJobIds;
        extendCreatedEventIds = sched.createdEvents.map((e) => e.id);

        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'STAY_EXTENDED',
            entityType: 'Stay',
            entityId: stay.id,
            oldValues: { expectedCheckOutAt: existing.expectedCheckOutAt },
            newValues: { expectedCheckOutAt: newEnd },
            ipAddress: req.ip,
          },
          tx,
        );
        return stay;
      });

      await removeScheduledBullJobs(extendCancelledJobIds);
      await dispatchEventsAfterCommit(extendCreatedEventIds);

      return sendSuccess(res, updated, 'Stay extended successfully');
    } catch (err) {
      return next(err);
    }
  },
);

staysRouter.post(
  '/:id/transfer',
  requirePermission(PERMISSIONS.STAYS_TRANSFER),
  validateRequest({ params: uuidParam, body: transferRoomSchema }),
  async (req, res, next) => {
    try {
      const existing = await prisma.stay.findUnique({
        where: { id: req.params.id },
        include: { booking: { include: { bookingRooms: true } } },
      });
      if (!existing) throw new NotFoundError('Stay');
      if (existing.status !== 'ACTIVE') {
        throw new ConflictError('Only ACTIVE stays can be transferred');
      }
      if (req.body.toRoomId === existing.roomId) {
        throw new AppError('Guest is already in the selected room', 400, 'SAME_ROOM');
      }

      const transferred = await prisma.$transaction(async (tx) => {
        const toRoom = await tx.room.findUnique({ where: { id: req.body.toRoomId } });
        if (!toRoom) throw new NotFoundError('Destination Room');

        const guestsTotal = existing.adultsCount + existing.childrenCount;
        if (guestsTotal > toRoom.maxGuests) {
          throw new AppError(
            `Room ${toRoom.roomNumber} supports maximum ${toRoom.maxGuests} guests`,
            400,
            'CAPACITY_EXCEEDED',
          );
        }

        const now = new Date();
        const checkUntil = existing.expectedCheckOutAt > now ? existing.expectedCheckOutAt : new Date(now.getTime() + 60 * 60 * 1000);

        await assertRoomAvailable(
          {
            roomId: toRoom.id,
            checkInAt: now,
            checkOutAt: checkUntil,
            excludeBookingId: existing.bookingId,
            excludeStayId: existing.id,
          },
          tx,
        );

        const bookingRoom = existing.booking.bookingRooms[0];
        if (bookingRoom) {
          await tx.bookingRoom.update({
            where: { id: bookingRoom.id },
            data: { roomId: toRoom.id },
          });
        }

        await tx.stayRoomTransfer.create({
          data: {
            stayId: existing.id,
            fromRoomId: existing.roomId,
            toRoomId: toRoom.id,
            reason: req.body.reason.trim(),
            transferredBy: req.user!.id,
          },
        });

        const stay = await tx.stay.update({
          where: { id: existing.id },
          data: { roomId: toRoom.id },
          include: { room: { include: { roomType: true } }, guest: true },
        });

        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'STAY_ROOM_TRANSFERRED',
            entityType: 'Stay',
            entityId: stay.id,
            oldValues: { roomId: existing.roomId },
            newValues: { roomId: toRoom.id, reason: req.body.reason },
            ipAddress: req.ip,
          },
          tx,
        );

        return stay;
      });

      return sendSuccess(res, transferred, 'Room transferred successfully');
    } catch (err) {
      return next(err);
    }
  },
);

// ==========================================
// 3. CHARGES ROUTER (/api/v1/charges)
// ==========================================
export const chargesRouter = Router();
chargesRouter.use(authenticate);

chargesRouter.post(
  '/',
  requirePermission(PERMISSIONS.CHARGES_WRITE),
  validateRequest({ body: stayChargeSchema }),
  async (req, res, next) => {
    try {
      const stay = await prisma.stay.findUnique({ where: { id: req.body.stayId } });
      if (!stay) throw new NotFoundError('Stay');
      if (stay.status !== 'ACTIVE') {
        throw new ConflictError('Charges can only be added to ACTIVE stays');
      }

      const qty = round2(d(req.body.quantity));
      const unitPrice = round2(d(req.body.unitPrice));
      const totalAmount = round2(qty.mul(unitPrice));

      const charge = await prisma.$transaction(async (tx) => {
        const created = await tx.stayCharge.create({
          data: {
            stayId: stay.id,
            category: req.body.category,
            description: req.body.description.trim(),
            quantity: qty.toFixed(2),
            unitPrice: unitPrice.toFixed(2),
            taxApplicable: req.body.taxApplicable,
            totalAmount: totalAmount.toFixed(2),
            chargeDate: req.body.chargeDate || new Date(),
            addedBy: req.user!.id,
          },
          include: { addedByUser: { select: { id: true, fullName: true } } },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'STAY_CHARGE_ADDED',
            entityType: 'StayCharge',
            entityId: created.id,
            newValues: created,
            ipAddress: req.ip,
          },
          tx,
        );
        return created;
      });

      return sendCreated(res, charge, 'Additional charge added');
    } catch (err) {
      return next(err);
    }
  },
);

chargesRouter.delete(
  '/:id',
  requirePermission(PERMISSIONS.CHARGES_WRITE),
  validateRequest({ params: uuidParam }),
  async (req, res, next) => {
    try {
      const charge = await prisma.stayCharge.findUnique({
        where: { id: req.params.id },
        include: { stay: true },
      });
      if (!charge) throw new NotFoundError('StayCharge');
      if (charge.stay.status !== 'ACTIVE') {
        throw new ConflictError('Cannot remove charge from a checked-out stay');
      }

      await prisma.$transaction(async (tx) => {
        await tx.stayCharge.delete({ where: { id: charge.id } });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'STAY_CHARGE_REMOVED',
            entityType: 'StayCharge',
            entityId: charge.id,
            oldValues: charge,
            ipAddress: req.ip,
          },
          tx,
        );
      });

      return sendSuccess(res, { deleted: true }, 'Charge removed');
    } catch (err) {
      return next(err);
    }
  },
);

// ==========================================
// 4. CHECKOUT ROUTER (/api/v1/checkout)
// ==========================================
export const checkoutRouter = Router();
checkoutRouter.use(authenticate);

checkoutRouter.get(
  '/:id/preview',
  requirePermission(PERMISSIONS.CHECKOUT_EXECUTE),
  validateRequest({ params: uuidParam }),
  async (req, res, next) => {
    try {
      const actualCheckOutAt = req.query.actualCheckOutAt
        ? new Date(String(req.query.actualCheckOutAt))
        : new Date();
      const discountAmount = Number(req.query.discountAmount || 0);
      const ctx = await loadBillingContext(req.params.id, actualCheckOutAt, discountAmount);

      if (actualCheckOutAt < ctx.stay.checkInAt) {
        throw new AppError('Checkout time cannot be before check-in time', 400, 'INVALID_CHECKOUT_TIME');
      }

      return sendSuccess(res, {
        stay: ctx.stay,
        billing: ctx.billing,
        totalPaid: ctx.totalPaid,
        totalRefunded: ctx.totalRefunded,
        remainingBalance: ctx.remainingBalance,
      });
    } catch (err) {
      return next(err);
    }
  },
);

checkoutRouter.post(
  '/:id',
  requirePermission(PERMISSIONS.CHECKOUT_EXECUTE),
  idempotencyGuard(),
  validateRequest({ params: uuidParam, body: checkoutSchema }),
  async (req, res, next) => {
    try {
      const actualCheckOutAt = req.body.actualCheckOutAt || new Date();
      const discountAmount = req.body.discountAmount || 0;

      const ctx = await loadBillingContext(req.params.id, actualCheckOutAt, discountAmount);
      if (ctx.stay.status !== 'ACTIVE') {
        throw new ConflictError('Stay is already checked out or inactive');
      }
      if (actualCheckOutAt < ctx.stay.checkInAt) {
        throw new AppError('Checkout time cannot be before check-in time', 400, 'INVALID_CHECKOUT_TIME');
      }

      let checkoutCancelledJobIds: string[] = [];
      const checkoutOutboxIds: string[] = [];
      const result = await prisma.$transaction(async (tx) => {
        const invoiceNumber = await generateSequenceNumber(
          ctx.settings.invoicePrefix || 'INV',
          'invoice',
          tx,
        );

        let totalCollected = d(ctx.totalPaid);
        let createdFinalPayment = null;

        // Calculate invoice status after optional final payment
        const finalPayAmt = req.body.finalPayment ? round2(d(req.body.finalPayment.amount)) : d(0);
        const projectedCollected = totalCollected.plus(finalPayAmt).minus(d(ctx.totalRefunded));
        const grandTotalDec = d(ctx.billing.grandTotal);

        let invoiceStatus: 'ISSUED' | 'PARTIALLY_PAID' | 'PAID' = 'ISSUED';
        if (projectedCollected.gte(grandTotalDec)) {
          invoiceStatus = 'PAID';
        } else if (projectedCollected.gt(0)) {
          invoiceStatus = 'PARTIALLY_PAID';
        }

        const invoice = await tx.invoice.create({
          data: {
            invoiceNumber,
            type: 'TAX_INVOICE',
            status: invoiceStatus,
            bookingId: ctx.stay.bookingId,
            stayId: ctx.stay.id,
            issueDate: actualCheckOutAt,
            billableUnits: ctx.billing.billableUnits,
            billableUnitLabel: ctx.billing.billableUnitLabel,
            roomCharges: ctx.billing.roomChargesNetBeforeDiscount,
            extraCharges: ctx.billing.extraChargesSubtotal,
            discountAmount: ctx.billing.discountAmount,
            discountReason: req.body.discountReason || null,
            taxableAmount: ctx.billing.taxableAmount,
            cgstAmount: ctx.billing.cgstAmount,
            sgstAmount: ctx.billing.sgstAmount,
            taxAmount: ctx.billing.taxAmount,
            grandTotal: ctx.billing.grandTotal,
            isGstInvoice: ctx.settings.isGstRegistered,
            gstinSnapshot: ctx.settings.isGstRegistered ? ctx.settings.gstin : null,
            billingSnapshot: ctx.billing as unknown as Prisma.InputJsonValue,
            notes: req.body.notes || null,
            issuedBy: req.user!.id,
            items: {
              create: ctx.billing.lines.map((line) => ({
                category: line.category,
                description: line.description,
                sacCode: line.sacCode,
                quantity: line.quantity,
                unitPrice: line.unitPrice,
                lineSubtotal: line.lineSubtotal,
                taxPercentage: line.taxPercentage,
                cgstAmount: line.cgstAmount,
                sgstAmount: line.sgstAmount,
                taxAmount: line.taxAmount,
                totalAmount: line.totalAmount,
              })),
            },
          },
          include: { items: true },
        });

        // Attach prior booking advance/partial payments that don't yet have an invoiceId
        await tx.payment.updateMany({
          where: { bookingId: ctx.stay.bookingId, invoiceId: null, status: 'SUCCESS' },
          data: { invoiceId: invoice.id },
        });

        if (req.body.finalPayment) {
          const receiptNumber = await generateSequenceNumber(
            ctx.settings.receiptPrefix || 'RCP',
            'payment',
            tx,
          );
          createdFinalPayment = await tx.payment.create({
            data: {
              receiptNumber,
              bookingId: ctx.stay.bookingId,
              invoiceId: invoice.id,
              paymentType: 'FINAL',
              paymentMethod: req.body.finalPayment.paymentMethod,
              status: 'SUCCESS',
              amount: finalPayAmt.toFixed(2),
              referenceNumber: req.body.finalPayment.referenceNumber || null,
              notes: req.body.finalPayment.notes || 'Final checkout payment',
              recordedBy: req.user!.id,
            },
          });
          totalCollected = totalCollected.plus(finalPayAmt);
          const payEv = await enqueueOutboxEventInTx(tx, {
            eventType: 'PAYMENT_SUCCESS',
            aggregateType: 'Payment',
            aggregateId: createdFinalPayment.id,
            idempotencyKey: `payment-success:${createdFinalPayment.id}`,
          });
          checkoutOutboxIds.push(payEv.id);
        }

        await tx.stay.update({
          where: { id: ctx.stay.id },
          data: {
            status: 'CHECKED_OUT',
            actualCheckOutAt,
          },
        });

        checkoutCancelledJobIds = await cancelStayReminderEventsInTx(
          tx,
          ctx.stay.id,
          'Stay checked out',
        );

        const coEv = await enqueueOutboxEventInTx(tx, {
          eventType: 'CHECKED_OUT',
          aggregateType: 'Stay',
          aggregateId: ctx.stay.id,
          idempotencyKey: `checked-out:${ctx.stay.id}`,
        });
        checkoutOutboxIds.push(coEv.id);

        await tx.bookingRoom.updateMany({
          where: { bookingId: ctx.stay.bookingId },
          data: {
            checkOutAt: actualCheckOutAt,
            isActive: false,
          },
        });

        await tx.booking.update({
          where: { id: ctx.stay.bookingId },
          data: {
            status: 'CHECKED_OUT',
            discountAmount: ctx.billing.discountAmount,
            discountReason: req.body.discountReason || null,
          },
        });

        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'GUEST_CHECKED_OUT',
            entityType: 'Invoice',
            entityId: invoice.id,
            newValues: {
              stayId: ctx.stay.id,
              invoiceNumber: invoice.invoiceNumber,
              grandTotal: invoice.grandTotal,
              actualCheckOutAt,
            },
            ipAddress: req.ip,
          },
          tx,
        );

        return {
          invoice,
          finalPayment: createdFinalPayment,
          remainingBalance: maxZero(
            grandTotalDec.minus(totalCollected).plus(d(ctx.totalRefunded)),
          ).toFixed(2),
        };
      });

      await removeScheduledBullJobs(checkoutCancelledJobIds);
      await dispatchEventsAfterCommit(checkoutOutboxIds);

      return sendCreated(res, result, 'Checkout completed and invoice generated');
    } catch (err) {
      return next(err);
    }
  },
);

