import { Prisma } from '@prisma/client';
import { prisma } from '../config/prisma';
import { AppError, ConflictError, NotFoundError } from '../utils/errors';
import { PricingSnapshotData } from './billing.service';

export interface AvailabilityQuery {
  checkInAt: Date;
  checkOutAt: Date;
  roomTypeId?: string;
  excludeBookingId?: string;
  excludeStayId?: string;
  minGuests?: number;
}

export async function assertValidTimeWindow(checkInAt: Date, checkOutAt: Date) {
  if (!(checkInAt instanceof Date) || Number.isNaN(checkInAt.getTime())) {
    throw new AppError('Invalid check-in date/time', 400, 'INVALID_DATES');
  }
  if (!(checkOutAt instanceof Date) || Number.isNaN(checkOutAt.getTime())) {
    throw new AppError('Invalid checkout date/time', 400, 'INVALID_DATES');
  }
  if (checkOutAt <= checkInAt) {
    throw new AppError('Checkout time must be strictly after check-in time', 400, 'INVALID_DATE_RANGE');
  }
}

export async function checkRoomAvailability(
  params: {
    roomId: string;
    checkInAt: Date;
    checkOutAt: Date;
    excludeBookingId?: string;
    excludeStayId?: string;
  },
  tx?: Prisma.TransactionClient,
): Promise<{ available: boolean; reason?: string }> {
  const client = tx ?? prisma;
  await assertValidTimeWindow(params.checkInAt, params.checkOutAt);

  const room = await client.room.findUnique({
    where: { id: params.roomId },
    include: { roomType: true },
  });

  if (!room) {
    throw new NotFoundError('Room');
  }

  if (room.operationalStatus !== 'ACTIVE') {
    return {
      available: false,
      reason: `Room ${room.roomNumber} is currently marked as ${room.operationalStatus}`,
    };
  }

  // Check overlapping maintenance/hold room blocks
  const overlappingBlock = await client.roomBlock.findFirst({
    where: {
      roomId: params.roomId,
      isActive: true,
      startAt: { lt: params.checkOutAt },
      endAt: { gt: params.checkInAt },
    },
  });

  if (overlappingBlock) {
    return {
      available: false,
      reason: `Room ${room.roomNumber} has a ${overlappingBlock.blockType.toLowerCase()} block (${overlappingBlock.reason})`,
    };
  }

  // Check overlapping active BookingRoom rows
  const overlappingBookingRoom = await client.bookingRoom.findFirst({
    where: {
      roomId: params.roomId,
      isActive: true,
      ...(params.excludeBookingId ? { bookingId: { not: params.excludeBookingId } } : {}),
      checkInAt: { lt: params.checkOutAt },
      checkOutAt: { gt: params.checkInAt },
      booking: {
        status: { in: ['PENDING', 'CONFIRMED', 'CHECKED_IN'] },
      },
    },
    include: {
      booking: { select: { bookingNumber: true, status: true } },
    },
  });

  if (overlappingBookingRoom) {
    return {
      available: false,
      reason: `Room ${room.roomNumber} is already reserved (${overlappingBookingRoom.booking.bookingNumber})`,
    };
  }

  // Check overlapping active Stay
  const overlappingStay = await client.stay.findFirst({
    where: {
      roomId: params.roomId,
      status: 'ACTIVE',
      ...(params.excludeStayId ? { id: { not: params.excludeStayId } } : {}),
      checkInAt: { lt: params.checkOutAt },
      expectedCheckOutAt: { gt: params.checkInAt },
    },
  });

  if (overlappingStay) {
    return {
      available: false,
      reason: `Room ${room.roomNumber} currently has an active stay`,
    };
  }

  return { available: true };
}

export async function assertRoomAvailable(
  params: {
    roomId: string;
    checkInAt: Date;
    checkOutAt: Date;
    excludeBookingId?: string;
    excludeStayId?: string;
  },
  tx?: Prisma.TransactionClient,
) {
  const result = await checkRoomAvailability(params, tx);
  if (!result.available) {
    throw new ConflictError(result.reason || 'Room is not available for the selected dates');
  }
}

export async function findAvailableRooms(query: AvailabilityQuery) {
  await assertValidTimeWindow(query.checkInAt, query.checkOutAt);

  const rooms = await prisma.room.findMany({
    where: {
      operationalStatus: 'ACTIVE',
      ...(query.roomTypeId ? { roomTypeId: query.roomTypeId } : {}),
      ...(query.minGuests ? { maxGuests: { gte: query.minGuests } } : {}),
      roomBlocks: {
        none: {
          isActive: true,
          startAt: { lt: query.checkOutAt },
          endAt: { gt: query.checkInAt },
        },
      },
      bookingRooms: {
        none: {
          isActive: true,
          ...(query.excludeBookingId ? { bookingId: { not: query.excludeBookingId } } : {}),
          checkInAt: { lt: query.checkOutAt },
          checkOutAt: { gt: query.checkInAt },
          booking: {
            status: { in: ['PENDING', 'CONFIRMED', 'CHECKED_IN'] },
          },
        },
      },
      stays: {
        none: {
          status: 'ACTIVE',
          ...(query.excludeStayId ? { id: { not: query.excludeStayId } } : {}),
          checkInAt: { lt: query.checkOutAt },
          expectedCheckOutAt: { gt: query.checkInAt },
        },
      },
    },
    include: {
      roomType: {
        include: {
          ratePlans: {
            where: {
              isActive: true,
              effectiveFrom: { lte: query.checkInAt },
              OR: [{ effectiveTo: null }, { effectiveTo: { gte: query.checkInAt } }],
            },
            orderBy: { effectiveFrom: 'desc' },
            take: 1,
          },
        },
      },
    },
    orderBy: [{ floor: 'asc' }, { roomNumber: 'asc' }],
  });

  return rooms;
}

export async function resolveEffectiveRatePlan(
  roomTypeId: string,
  atDate: Date,
  tx?: Prisma.TransactionClient,
): Promise<PricingSnapshotData> {
  const client = tx ?? prisma;

  let plan = await client.ratePlan.findFirst({
    where: {
      roomTypeId,
      isActive: true,
      effectiveFrom: { lte: atDate },
      OR: [{ effectiveTo: null }, { effectiveTo: { gte: atDate } }],
    },
    orderBy: { effectiveFrom: 'desc' },
  });

  // Fallback to latest active rate plan for the room type if none matches effectiveFrom <= atDate
  if (!plan) {
    plan = await client.ratePlan.findFirst({
      where: { roomTypeId, isActive: true },
      orderBy: { effectiveFrom: 'desc' },
    });
  }

  if (!plan) {
    throw new AppError(
      'No active rate plan configured for the selected room type. Please configure pricing first.',
      400,
      'RATE_PLAN_MISSING',
    );
  }

  return {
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
  };
}

