import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { authenticate, requirePermission } from '../middleware/auth';
import { validateRequest } from '../middleware/validate';
import { PERMISSIONS } from '../utils/permissions';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../utils/response';
import { AppError, ConflictError, NotFoundError } from '../utils/errors';
import { recordAuditLog } from '../utils/audit';
import { assertRoomAvailable, resolveEffectiveRatePlan } from '../services/availability.service';
import { calculateEstimatedBookingAmount } from '../services/billing.service';
import { generateSequenceNumber } from '../services/sequence.service';
import {
  cancelStayReminderEventsInTx,
  dispatchEventsAfterCommit,
  enqueueOutboxEventInTx,
  removeScheduledBullJobs,
} from '../services/notifications/notificationQueue.service';
import { d, maxZero, sumMoney } from '../utils/decimal';
import {
  cancelBookingSchema,
  createBookingSchema,
  overridePriceSchema,
  updateBookingSchema,
  uuidParam,
} from '../validators/schemas';

const router = Router();
router.use(authenticate);

router.get('/', requirePermission(PERMISSIONS.BOOKINGS_READ), async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req);
    const search = String(req.query.search || '').trim();
    const status = req.query.status ? String(req.query.status) : undefined;
    const bookingType = req.query.bookingType ? String(req.query.bookingType) : undefined;
    const from = req.query.from ? new Date(String(req.query.from)) : undefined;
    const to = req.query.to ? new Date(String(req.query.to)) : undefined;

    const where: Prisma.BookingWhereInput = {
      ...(status ? { status: status as never } : {}),
      ...(bookingType ? { bookingType: bookingType as never } : {}),
      ...(from || to
        ? {
            expectedCheckIn: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
      ...(search
        ? {
            OR: [
              { bookingNumber: { contains: search, mode: 'insensitive' } },
              { guest: { fullName: { contains: search, mode: 'insensitive' } } },
              { guest: { mobile: { contains: search, mode: 'insensitive' } } },
            ],
          }
        : {}),
    };

    const [items, total] = await Promise.all([
      prisma.booking.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          guest: { select: { id: true, fullName: true, mobile: true, email: true } },
          bookingRooms: {
            include: {
              room: {
                select: {
                  id: true,
                  roomNumber: true,
                  roomType: { select: { name: true, code: true } },
                },
              },
            },
          },
          payments: { where: { status: 'SUCCESS' }, select: { amount: true } },
          invoices: { where: { type: 'TAX_INVOICE' }, select: { id: true, invoiceNumber: true, grandTotal: true } },
          stays: { select: { id: true, status: true, checkInAt: true, actualCheckOutAt: true } },
        },
      }),
      prisma.booking.count({ where }),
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

router.get(
  '/:id',
  requirePermission(PERMISSIONS.BOOKINGS_READ),
  validateRequest({ params: uuidParam }),
  async (req, res, next) => {
    try {
      const booking = await prisma.booking.findUnique({
        where: { id: req.params.id },
        include: {
          guest: true,
          createdByUser: { select: { id: true, fullName: true } },
          bookingRooms: {
            include: {
              room: { include: { roomType: true } },
            },
          },
          stays: {
            include: {
              room: { include: { roomType: true } },
              charges: {
                include: { addedByUser: { select: { id: true, fullName: true } } },
                orderBy: { chargeDate: 'desc' },
              },
              roomTransfers: {
                include: {
                  fromRoom: { select: { roomNumber: true } },
                  toRoom: { select: { roomNumber: true } },
                },
                orderBy: { transferredAt: 'desc' },
              },
            },
            orderBy: { checkInAt: 'desc' },
          },
          payments: {
            include: { recordedByUser: { select: { fullName: true } } },
            orderBy: { paymentDate: 'desc' },
          },
          refunds: {
            include: { processedByUser: { select: { fullName: true } } },
            orderBy: { refundDate: 'desc' },
          },
          invoices: {
            include: { items: true },
            orderBy: { issueDate: 'desc' },
          },
        },
      });

      if (!booking) throw new NotFoundError('Booking');

      const canViewId = req.user!.permissions.includes(PERMISSIONS.GUESTS_VIEW_ID);
      if (!canViewId && booking.guest.idProofNumber) {
        booking.guest.idProofNumber = `****${booking.guest.idProofNumber.slice(-4)}`;
      }

      const successfulPaid = sumMoney(
        booking.payments.filter((p) => p.status === 'SUCCESS').map((p) => p.amount),
      );
      const successfulRefunded = sumMoney(
        booking.refunds.filter((r) => r.status === 'SUCCESS').map((r) => r.amount),
      );
      const totalInvoiced = sumMoney(
        booking.invoices.filter((i) => i.type === 'TAX_INVOICE').map((i) => i.grandTotal),
      );
      const totalCredited = sumMoney(
        booking.invoices.filter((i) => i.type === 'CREDIT_NOTE').map((i) => i.grandTotal),
      );
      const netInvoiced = maxZero(totalInvoiced.minus(totalCredited));

      return sendSuccess(res, {
        ...booking,
        financialSummary: {
          estimatedAmount: booking.estimatedAmount.toFixed(2),
          overrideAmount: booking.overrideAmount ? booking.overrideAmount.toFixed(2) : null,
          totalInvoiced: netInvoiced.toFixed(2),
          totalPaid: successfulPaid.toFixed(2),
          totalRefunded: successfulRefunded.toFixed(2),
          outstandingBalance: maxZero(
            (netInvoiced.gt(0) ? netInvoiced : d(booking.overrideAmount ?? booking.estimatedAmount))
              .minus(successfulPaid)
              .plus(successfulRefunded),
          ).toFixed(2),
        },
      });
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  '/',
  requirePermission(PERMISSIONS.BOOKINGS_WRITE),
  validateRequest({ body: createBookingSchema }),
  async (req, res, next) => {
    try {
      const {
        guestId,
        roomId,
        bookingType,
        source,
        status,
        expectedCheckIn,
        expectedCheckOut,
        adultsCount,
        childrenCount,
        notes,
        advancePayment,
      } = req.body;

      const outboxIds: string[] = [];
      const created = await prisma.$transaction(async (tx) => {
        const [guest, room, settings] = await Promise.all([
          tx.guest.findUnique({ where: { id: guestId } }),
          tx.room.findUnique({ where: { id: roomId }, include: { roomType: true } }),
          tx.propertySettings.findFirst(),
        ]);

        if (!guest) throw new NotFoundError('Guest');
        if (!room) throw new NotFoundError('Room');

        const totalGuests = adultsCount + childrenCount;
        if (totalGuests > room.maxGuests) {
          throw new AppError(
            `Room ${room.roomNumber} supports maximum ${room.maxGuests} guests (requested ${totalGuests})`,
            400,
            'CAPACITY_EXCEEDED',
          );
        }

        await assertRoomAvailable(
          { roomId, checkInAt: expectedCheckIn, checkOutAt: expectedCheckOut },
          tx,
        );

        const pricingSnapshot = await resolveEffectiveRatePlan(room.roomTypeId, expectedCheckIn, tx);
        const estimate = calculateEstimatedBookingAmount({
          bookingType,
          expectedCheckIn,
          expectedCheckOut,
          adultsCount,
          childrenCount,
          pricing: pricingSnapshot,
        });

        const bookingPrefix = settings?.bookingPrefix || 'BK';
        const bookingNumber = await generateSequenceNumber(bookingPrefix, 'booking', tx);

        const booking = await tx.booking.create({
          data: {
            bookingNumber,
            guestId,
            bookingType,
            source,
            status,
            expectedCheckIn,
            expectedCheckOut,
            adultsCount,
            childrenCount,
            pricingSnapshot: pricingSnapshot as unknown as Prisma.InputJsonValue,
            estimatedAmount: estimate.estimatedAmount,
            notes: notes || null,
            createdBy: req.user!.id,
            bookingRooms: {
              create: {
                roomId,
                checkInAt: expectedCheckIn,
                checkOutAt: expectedCheckOut,
                ratePerUnit: estimate.ratePerUnit,
                pricingSnapshot: pricingSnapshot as unknown as Prisma.InputJsonValue,
                isActive: true,
              },
            },
          },
          include: {
            guest: true,
            bookingRooms: { include: { room: { include: { roomType: true } } } },
          },
        });

        if (advancePayment) {
          const receiptPrefix = settings?.receiptPrefix || 'RCP';
          const receiptNumber = await generateSequenceNumber(receiptPrefix, 'payment', tx);
          const advPayment = await tx.payment.create({
            data: {
              receiptNumber,
              bookingId: booking.id,
              paymentType: 'ADVANCE',
              paymentMethod: advancePayment.paymentMethod,
              status: 'SUCCESS',
              amount: Number(advancePayment.amount).toFixed(2),
              referenceNumber: advancePayment.referenceNumber || null,
              notes: advancePayment.notes || 'Advance payment at booking',
              recordedBy: req.user!.id,
            },
          });
          const payEv = await enqueueOutboxEventInTx(tx, {
            eventType: 'PAYMENT_SUCCESS',
            aggregateType: 'Payment',
            aggregateId: advPayment.id,
            idempotencyKey: `payment-success:${advPayment.id}`,
          });
          outboxIds.push(payEv.id);
        }

        if (booking.status === 'CONFIRMED') {
          const bkEv = await enqueueOutboxEventInTx(tx, {
            eventType: 'BOOKING_CONFIRMED',
            aggregateType: 'Booking',
            aggregateId: booking.id,
            idempotencyKey: `booking-confirmed:${booking.id}`,
          });
          outboxIds.push(bkEv.id);
        }

        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'BOOKING_CREATED',
            entityType: 'Booking',
            entityId: booking.id,
            newValues: {
              bookingNumber: booking.bookingNumber,
              roomId,
              bookingType,
              expectedCheckIn,
              expectedCheckOut,
              estimatedAmount: estimate.estimatedAmount,
            },
            ipAddress: req.ip,
          },
          tx,
        );

        return booking;
      });

      await dispatchEventsAfterCommit(outboxIds);

      return sendCreated(res, created, 'Booking created successfully');
    } catch (err) {
      return next(err);
    }
  },
);

router.put(
  '/:id',
  requirePermission(PERMISSIONS.BOOKINGS_WRITE),
  validateRequest({ params: uuidParam, body: updateBookingSchema }),
  async (req, res, next) => {
    try {
      const existing = await prisma.booking.findUnique({
        where: { id: req.params.id },
        include: { bookingRooms: true },
      });
      if (!existing) throw new NotFoundError('Booking');

      if (!['PENDING', 'CONFIRMED'].includes(existing.status)) {
        throw new ConflictError(`Cannot edit booking with status ${existing.status}`);
      }

      const currentBookingRoom = existing.bookingRooms[0];
      if (!currentBookingRoom) {
        throw new AppError('Booking has no room assignment', 400, 'NO_ROOM_ASSIGNED');
      }

      const nextRoomId = req.body.roomId ?? currentBookingRoom.roomId;
      const nextCheckIn = req.body.expectedCheckIn ?? existing.expectedCheckIn;
      const nextCheckOut = req.body.expectedCheckOut ?? existing.expectedCheckOut;
      const nextType = req.body.bookingType ?? existing.bookingType;
      const nextAdults = req.body.adultsCount ?? existing.adultsCount;
      const nextChildren = req.body.childrenCount ?? existing.childrenCount;

      const editOutboxIds: string[] = [];
      const updated = await prisma.$transaction(async (tx) => {
        const room = await tx.room.findUnique({ where: { id: nextRoomId } });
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
            roomId: nextRoomId,
            checkInAt: nextCheckIn,
            checkOutAt: nextCheckOut,
            excludeBookingId: existing.id,
          },
          tx,
        );

        // Preserve original snapshot unless room type changed
        let pricingSnapshot = existing.pricingSnapshot as never;
        let ratePerUnit = currentBookingRoom.ratePerUnit.toFixed(2);
        if (nextRoomId !== currentBookingRoom.roomId) {
          pricingSnapshot = (await resolveEffectiveRatePlan(room.roomTypeId, nextCheckIn, tx)) as never;
        }

        const estimate = calculateEstimatedBookingAmount({
          bookingType: nextType,
          expectedCheckIn: nextCheckIn,
          expectedCheckOut: nextCheckOut,
          adultsCount: nextAdults,
          childrenCount: nextChildren,
          pricing: pricingSnapshot,
        });
        ratePerUnit = estimate.ratePerUnit;

        await tx.bookingRoom.update({
          where: { id: currentBookingRoom.id },
          data: {
            roomId: nextRoomId,
            checkInAt: nextCheckIn,
            checkOutAt: nextCheckOut,
            ratePerUnit,
            pricingSnapshot: pricingSnapshot as Prisma.InputJsonValue,
          },
        });

        const booking = await tx.booking.update({
          where: { id: existing.id },
          data: {
            bookingType: nextType,
            source: req.body.source ?? existing.source,
            status: req.body.status ?? existing.status,
            expectedCheckIn: nextCheckIn,
            expectedCheckOut: nextCheckOut,
            adultsCount: nextAdults,
            childrenCount: nextChildren,
            pricingSnapshot: pricingSnapshot as Prisma.InputJsonValue,
            estimatedAmount: estimate.estimatedAmount,
            notes: req.body.notes !== undefined ? req.body.notes : existing.notes,
          },
          include: {
            guest: true,
            bookingRooms: { include: { room: { include: { roomType: true } } } },
          },
        });

        if (existing.status === 'PENDING' && booking.status === 'CONFIRMED') {
          const bkEv = await enqueueOutboxEventInTx(tx, {
            eventType: 'BOOKING_CONFIRMED',
            aggregateType: 'Booking',
            aggregateId: booking.id,
            idempotencyKey: `booking-confirmed:${booking.id}`,
          });
          editOutboxIds.push(bkEv.id);
        }

        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'BOOKING_UPDATED',
            entityType: 'Booking',
            entityId: booking.id,
            oldValues: {
              roomId: currentBookingRoom.roomId,
              expectedCheckIn: existing.expectedCheckIn,
              expectedCheckOut: existing.expectedCheckOut,
            },
            newValues: {
              roomId: nextRoomId,
              expectedCheckIn: nextCheckIn,
              expectedCheckOut: nextCheckOut,
            },
            ipAddress: req.ip,
          },
          tx,
        );

        return booking;
      });

      await dispatchEventsAfterCommit(editOutboxIds);

      return sendSuccess(res, updated, 'Booking updated');
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  '/:id/override-price',
  requirePermission(PERMISSIONS.BOOKING_OVERRIDE_PRICE),
  validateRequest({ params: uuidParam, body: overridePriceSchema }),
  async (req, res, next) => {
    try {
      const existing = await prisma.booking.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new NotFoundError('Booking');
      if (existing.status === 'CHECKED_OUT' || existing.status === 'CANCELLED') {
        throw new ConflictError(`Cannot override price for ${existing.status} booking`);
      }

      const updated = await prisma.$transaction(async (tx) => {
        const booking = await tx.booking.update({
          where: { id: existing.id },
          data: {
            overrideAmount: Number(req.body.overrideAmount).toFixed(2),
            overrideReason: req.body.overrideReason.trim(),
          },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'BOOKING_PRICE_OVERRIDDEN',
            entityType: 'Booking',
            entityId: booking.id,
            oldValues: {
              estimatedAmount: existing.estimatedAmount,
              overrideAmount: existing.overrideAmount,
            },
            newValues: {
              overrideAmount: booking.overrideAmount,
              overrideReason: booking.overrideReason,
            },
            ipAddress: req.ip,
          },
          tx,
        );
        return booking;
      });

      return sendSuccess(res, updated, 'Booking price overridden');
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  '/:id/cancel',
  requirePermission(PERMISSIONS.BOOKINGS_CANCEL),
  validateRequest({ params: uuidParam, body: cancelBookingSchema }),
  async (req, res, next) => {
    try {
      const existing = await prisma.booking.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new NotFoundError('Booking');

      if (!['PENDING', 'CONFIRMED'].includes(existing.status)) {
        throw new ConflictError(`Only PENDING or CONFIRMED bookings can be cancelled (current: ${existing.status})`);
      }

      const cancelledJobIds: string[] = [];
      const updated = await prisma.$transaction(async (tx) => {
        await tx.bookingRoom.updateMany({
          where: { bookingId: existing.id },
          data: { isActive: false },
        });
        const booking = await tx.booking.update({
          where: { id: existing.id },
          data: {
            status: req.body.status,
            cancelReason: req.body.reason.trim(),
            cancelledAt: new Date(),
          },
        });
        const relatedStays = await tx.stay.findMany({
          where: { bookingId: existing.id },
          select: { id: true },
        });
        for (const st of relatedStays) {
          const ids = await cancelStayReminderEventsInTx(tx, st.id, `Booking ${req.body.status}`);
          cancelledJobIds.push(...ids);
        }
        await tx.notificationEvent.updateMany({
          where: {
            aggregateType: 'Booking',
            aggregateId: existing.id,
            status: { in: ['PENDING', 'SCHEDULED'] },
          },
          data: { status: 'CANCELLED', errorMessage: `Booking ${req.body.status}` },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: `BOOKING_${req.body.status}`,
            entityType: 'Booking',
            entityId: booking.id,
            oldValues: { status: existing.status },
            newValues: { status: booking.status, cancelReason: booking.cancelReason },
            ipAddress: req.ip,
          },
          tx,
        );
        return booking;
      });

      await removeScheduledBullJobs(cancelledJobIds);

      return sendSuccess(res, updated, `Booking marked as ${req.body.status}`);
    } catch (err) {
      return next(err);
    }
  },
);

export default router;

