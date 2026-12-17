import { Router } from 'express';
import { prisma } from '../config/prisma';
import { authenticate, requirePermission } from '../middleware/auth';
import { validateRequest } from '../middleware/validate';
import { PERMISSIONS } from '../utils/permissions';
import { sendCreated, sendSuccess } from '../utils/response';
import { AppError, ConflictError, NotFoundError } from '../utils/errors';
import { recordAuditLog } from '../utils/audit';
import { roomBlockSchema, roomSchema, uuidParam } from '../validators/schemas';

const router = Router();
router.use(authenticate);

// List all rooms with dynamic occupancy calculated from Stay & BookingRoom
router.get('/', requirePermission(PERMISSIONS.ROOMS_READ), async (req, res, next) => {
  try {
    const now = new Date();
    const statusFilter = req.query.status ? String(req.query.status) : undefined;
    const roomTypeId = req.query.roomTypeId ? String(req.query.roomTypeId) : undefined;

    const rooms = await prisma.room.findMany({
      where: {
        ...(statusFilter ? { operationalStatus: statusFilter as never } : {}),
        ...(roomTypeId ? { roomTypeId } : {}),
      },
      include: {
        roomType: {
          include: {
            ratePlans: {
              where: {
                isActive: true,
                effectiveFrom: { lte: now },
                OR: [{ effectiveTo: null }, { effectiveTo: { gte: now } }],
              },
              orderBy: { effectiveFrom: 'desc' },
              take: 1,
            },
          },
        },
        stays: {
          where: { status: 'ACTIVE' },
          include: {
            guest: { select: { id: true, fullName: true, mobile: true } },
            booking: { select: { id: true, bookingNumber: true, bookingType: true } },
          },
          take: 1,
        },
        bookingRooms: {
          where: {
            isActive: true,
            checkInAt: { lte: new Date(now.getTime() + 24 * 60 * 60 * 1000) },
            checkOutAt: { gt: now },
            booking: { status: { in: ['PENDING', 'CONFIRMED'] } },
          },
          include: {
            booking: {
              select: {
                id: true,
                bookingNumber: true,
                status: true,
                expectedCheckIn: true,
                expectedCheckOut: true,
                guest: { select: { fullName: true } },
              },
            },
          },
          orderBy: { checkInAt: 'asc' },
          take: 1,
        },
        roomBlocks: {
          where: {
            isActive: true,
            startAt: { lte: now },
            endAt: { gt: now },
          },
          take: 1,
        },
      },
      orderBy: [{ floor: 'asc' }, { roomNumber: 'asc' }],
    });

    const enriched = rooms.map((room) => {
      const activeStay = room.stays[0] ?? null;
      const activeBlock = room.roomBlocks[0] ?? null;
      const upcomingReservation = room.bookingRooms[0] ?? null;

      let liveOccupancyStatus: 'AVAILABLE' | 'OCCUPIED' | 'RESERVED' | 'MAINTENANCE' | 'INACTIVE' =
        'AVAILABLE';

      if (room.operationalStatus === 'INACTIVE') {
        liveOccupancyStatus = 'INACTIVE';
      } else if (room.operationalStatus === 'MAINTENANCE' || activeBlock) {
        liveOccupancyStatus = 'MAINTENANCE';
      } else if (activeStay) {
        liveOccupancyStatus = 'OCCUPIED';
      } else if (
        upcomingReservation &&
        upcomingReservation.checkInAt <= new Date(now.getTime() + 2 * 60 * 60 * 1000)
      ) {
        liveOccupancyStatus = 'RESERVED';
      }

      return {
        ...room,
        activeStay,
        activeBlock,
        upcomingReservation,
        liveOccupancyStatus,
      };
    });

    return sendSuccess(res, enriched);
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/',
  requirePermission(PERMISSIONS.ROOMS_WRITE),
  validateRequest({ body: roomSchema }),
  async (req, res, next) => {
    try {
      const property = await prisma.property.findFirst();
      if (!property) throw new NotFoundError('Property');

      const roomType = await prisma.roomType.findUnique({ where: { id: req.body.roomTypeId } });
      if (!roomType) throw new NotFoundError('RoomType');

      const created = await prisma.$transaction(async (tx) => {
        const room = await tx.room.create({
          data: {
            propertyId: property.id,
            roomTypeId: req.body.roomTypeId,
            roomNumber: req.body.roomNumber.trim(),
            floor: req.body.floor || null,
            maxGuests: req.body.maxGuests,
            description: req.body.description || null,
            operationalStatus: req.body.operationalStatus,
          },
          include: { roomType: true },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'ROOM_CREATED',
            entityType: 'Room',
            entityId: room.id,
            newValues: room,
            ipAddress: req.ip,
          },
          tx,
        );
        return room;
      });
      return sendCreated(res, created, 'Room created');
    } catch (err) {
      return next(err);
    }
  },
);

router.put(
  '/:id',
  requirePermission(PERMISSIONS.ROOMS_WRITE),
  validateRequest({ params: uuidParam, body: roomSchema }),
  async (req, res, next) => {
    try {
      const existing = await prisma.room.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new NotFoundError('Room');

      if (req.body.operationalStatus !== 'ACTIVE') {
        const activeStay = await prisma.stay.findFirst({
          where: { roomId: existing.id, status: 'ACTIVE' },
        });
        if (activeStay) {
          throw new ConflictError('Cannot deactivate or place room in maintenance while a stay is active');
        }
      }

      const updated = await prisma.$transaction(async (tx) => {
        const room = await tx.room.update({
          where: { id: existing.id },
          data: {
            roomTypeId: req.body.roomTypeId,
            roomNumber: req.body.roomNumber.trim(),
            floor: req.body.floor || null,
            maxGuests: req.body.maxGuests,
            description: req.body.description || null,
            operationalStatus: req.body.operationalStatus,
          },
          include: { roomType: true },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'ROOM_UPDATED',
            entityType: 'Room',
            entityId: room.id,
            oldValues: existing,
            newValues: room,
            ipAddress: req.ip,
          },
          tx,
        );
        return room;
      });
      return sendSuccess(res, updated, 'Room updated');
    } catch (err) {
      return next(err);
    }
  },
);

router.delete(
  '/:id',
  requirePermission(PERMISSIONS.ROOMS_WRITE),
  validateRequest({ params: uuidParam }),
  async (req, res, next) => {
    try {
      const existing = await prisma.room.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new NotFoundError('Room');

      const [bookingRefs, stayRefs] = await Promise.all([
        prisma.bookingRoom.count({ where: { roomId: existing.id } }),
        prisma.stay.count({ where: { roomId: existing.id } }),
      ]);

      if (bookingRefs > 0 || stayRefs > 0) {
        throw new AppError(
          'Room has booking or stay history and cannot be deleted. Mark it INACTIVE instead.',
          409,
          'ROOM_HAS_HISTORY',
        );
      }

      await prisma.$transaction(async (tx) => {
        await tx.room.delete({ where: { id: existing.id } });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'ROOM_DELETED',
            entityType: 'Room',
            entityId: existing.id,
            oldValues: existing,
            ipAddress: req.ip,
          },
          tx,
        );
      });

      return sendSuccess(res, { deleted: true }, 'Room deleted');
    } catch (err) {
      return next(err);
    }
  },
);

// Room Blocks (Maintenance / Holds)
router.get('/blocks', requirePermission(PERMISSIONS.ROOMS_READ), async (req, res, next) => {
  try {
    const activeOnly = req.query.activeOnly === 'true';
    const blocks = await prisma.roomBlock.findMany({
      where: activeOnly ? { isActive: true } : {},
      include: {
        room: { select: { id: true, roomNumber: true, floor: true } },
        createdByUser: { select: { id: true, fullName: true } },
      },
      orderBy: { startAt: 'desc' },
    });
    return sendSuccess(res, blocks);
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/blocks',
  requirePermission(PERMISSIONS.ROOM_BLOCKS_WRITE),
  validateRequest({ body: roomBlockSchema }),
  async (req, res, next) => {
    try {
      if (req.body.endAt <= req.body.startAt) {
        throw new AppError('End time must be after start time', 400, 'INVALID_DATE_RANGE');
      }

      // Prevent blocking over active bookings/stays
      const conflictBooking = await prisma.bookingRoom.findFirst({
        where: {
          roomId: req.body.roomId,
          isActive: true,
          checkInAt: { lt: req.body.endAt },
          checkOutAt: { gt: req.body.startAt },
          booking: { status: { in: ['PENDING', 'CONFIRMED', 'CHECKED_IN'] } },
        },
        include: { booking: { select: { bookingNumber: true } } },
      });

      if (conflictBooking) {
        throw new ConflictError(
          `Cannot block room: conflicts with booking ${conflictBooking.booking.bookingNumber}`,
        );
      }

      const block = await prisma.$transaction(async (tx) => {
        const created = await tx.roomBlock.create({
          data: {
            roomId: req.body.roomId,
            blockType: req.body.blockType,
            reason: req.body.reason,
            startAt: req.body.startAt,
            endAt: req.body.endAt,
            isActive: true,
            createdBy: req.user!.id,
          },
          include: { room: { select: { roomNumber: true } } },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'ROOM_BLOCK_CREATED',
            entityType: 'RoomBlock',
            entityId: created.id,
            newValues: created,
            ipAddress: req.ip,
          },
          tx,
        );
        return created;
      });

      return sendCreated(res, block, 'Room block created');
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  '/blocks/:id/release',
  requirePermission(PERMISSIONS.ROOM_BLOCKS_WRITE),
  validateRequest({ params: uuidParam }),
  async (req, res, next) => {
    try {
      const existing = await prisma.roomBlock.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new NotFoundError('RoomBlock');

      const updated = await prisma.roomBlock.update({
        where: { id: existing.id },
        data: { isActive: false },
      });
      await recordAuditLog({
        userId: req.user!.id,
        action: 'ROOM_BLOCK_RELEASED',
        entityType: 'RoomBlock',
        entityId: existing.id,
        ipAddress: req.ip,
      });
      return sendSuccess(res, updated, 'Room block released');
    } catch (err) {
      return next(err);
    }
  },
);

export default router;

