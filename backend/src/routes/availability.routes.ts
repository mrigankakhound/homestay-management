import { Router } from 'express';
import dayjs from 'dayjs';
import { prisma } from '../config/prisma';
import { authenticate, requirePermission } from '../middleware/auth';
import { PERMISSIONS } from '../utils/permissions';
import { sendSuccess } from '../utils/response';
import { AppError } from '../utils/errors';
import { checkRoomAvailability, findAvailableRooms } from '../services/availability.service';
import { calculateEstimatedBookingAmount } from '../services/billing.service';

const router = Router();
router.use(authenticate);

router.get('/', requirePermission(PERMISSIONS.ROOMS_READ), async (req, res, next) => {
  try {
    const checkInStr = String(req.query.checkIn || '');
    const checkOutStr = String(req.query.checkOut || '');
    if (!checkInStr || !checkOutStr) {
      throw new AppError('checkIn and checkOut query parameters are required', 400, 'MISSING_DATES');
    }

    const checkInAt = new Date(checkInStr);
    const checkOutAt = new Date(checkOutStr);
    const roomTypeId = req.query.roomTypeId ? String(req.query.roomTypeId) : undefined;
    const excludeBookingId = req.query.excludeBookingId ? String(req.query.excludeBookingId) : undefined;
    const minGuests = req.query.minGuests ? Number.parseInt(String(req.query.minGuests), 10) : undefined;
    const bookingType = req.query.bookingType === 'HOURLY' ? 'HOURLY' : 'NIGHTLY';

    const rooms = await findAvailableRooms({
      checkInAt,
      checkOutAt,
      roomTypeId,
      excludeBookingId,
      minGuests,
    });

    const withEstimates = rooms.map((r) => {
      const plan = r.roomType.ratePlans[0];
      let estimatedAmount: string | null = null;
      if (plan) {
        const est = calculateEstimatedBookingAmount({
          bookingType,
          expectedCheckIn: checkInAt,
          expectedCheckOut: checkOutAt,
          adultsCount: minGuests || 1,
          childrenCount: 0,
          pricing: {
            ratePlanId: plan.id,
            ratePlanName: plan.name,
            hourlyRate: plan.hourlyRate.toFixed(2),
            nightlyRate: plan.nightlyRate.toFixed(2),
            minHourlyDuration: plan.minHourlyDuration,
            hourlyGraceMinutes: plan.hourlyGraceMinutes,
            additionalHourRate: plan.additionalHourRate.toFixed(2),
            hourlyRoundingPolicy: plan.hourlyRoundingPolicy,
            nightlyPolicy: plan.nightlyPolicy,
            standardCheckInTime: plan.standardCheckInTime,
            standardCheckOutTime: plan.standardCheckOutTime,
            maxGuests: plan.maxGuests,
            extraGuestCharge: plan.extraGuestCharge.toFixed(2),
            earlyCheckInGraceMinutes: plan.earlyCheckInGraceMinutes,
            earlyCheckInFeeType: plan.earlyCheckInFeeType,
            earlyCheckInFee: plan.earlyCheckInFee.toFixed(2),
            lateCheckOutGraceMinutes: plan.lateCheckOutGraceMinutes,
            lateCheckOutFeeType: plan.lateCheckOutFeeType,
            lateCheckOutFee: plan.lateCheckOutFee.toFixed(2),
          },
        });
        estimatedAmount = est.estimatedAmount;
      }
      return { ...r, estimatedAmount };
    });

    return sendSuccess(res, withEstimates);
  } catch (err) {
    return next(err);
  }
});

router.get('/check-room', requirePermission(PERMISSIONS.ROOMS_READ), async (req, res, next) => {
  try {
    const roomId = String(req.query.roomId || '');
    const checkInStr = String(req.query.checkIn || '');
    const checkOutStr = String(req.query.checkOut || '');
    const excludeBookingId = req.query.excludeBookingId ? String(req.query.excludeBookingId) : undefined;
    const excludeStayId = req.query.excludeStayId ? String(req.query.excludeStayId) : undefined;

    if (!roomId || !checkInStr || !checkOutStr) {
      throw new AppError('roomId, checkIn and checkOut are required', 400, 'MISSING_PARAMS');
    }

    const result = await checkRoomAvailability({
      roomId,
      checkInAt: new Date(checkInStr),
      checkOutAt: new Date(checkOutStr),
      excludeBookingId,
      excludeStayId,
    });
    return sendSuccess(res, result);
  } catch (err) {
    return next(err);
  }
});

router.get('/calendar', requirePermission(PERMISSIONS.BOOKINGS_READ), async (req, res, next) => {
  try {
    const startStr = req.query.start ? String(req.query.start) : dayjs().startOf('day').toISOString();
    const endStr = req.query.end
      ? String(req.query.end)
      : dayjs(startStr).add(14, 'day').endOf('day').toISOString();

    const startDate = new Date(startStr);
    const endDate = new Date(endStr);

    const [rooms, bookingRooms, roomBlocks] = await Promise.all([
      prisma.room.findMany({
        where: { operationalStatus: { not: 'INACTIVE' } },
        include: { roomType: { select: { id: true, name: true, code: true } } },
        orderBy: [{ floor: 'asc' }, { roomNumber: 'asc' }],
      }),
      prisma.bookingRoom.findMany({
        where: {
          checkInAt: { lt: endDate },
          checkOutAt: { gt: startDate },
          booking: {
            status: { in: ['PENDING', 'CONFIRMED', 'CHECKED_IN', 'CHECKED_OUT'] },
          },
        },
        include: {
          booking: {
            select: {
              id: true,
              bookingNumber: true,
              bookingType: true,
              status: true,
              source: true,
              expectedCheckIn: true,
              expectedCheckOut: true,
              guest: { select: { id: true, fullName: true, mobile: true } },
            },
          },
        },
        orderBy: { checkInAt: 'asc' },
      }),
      prisma.roomBlock.findMany({
        where: {
          isActive: true,
          startAt: { lt: endDate },
          endAt: { gt: startDate },
        },
      }),
    ]);

    return sendSuccess(res, {
      startDate,
      endDate,
      rooms,
      reservations: bookingRooms,
      blocks: roomBlocks,
    });
  } catch (err) {
    return next(err);
  }
});

export default router;

