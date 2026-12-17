import { Router } from 'express';
import { prisma } from '../config/prisma';
import { authenticate, requirePermission } from '../middleware/auth';
import { validateRequest } from '../middleware/validate';
import { PERMISSIONS } from '../utils/permissions';
import { sendCreated, sendSuccess } from '../utils/response';
import { AppError, NotFoundError } from '../utils/errors';
import { recordAuditLog } from '../utils/audit';
import { roomTypeSchema, uuidParam } from '../validators/schemas';

const router = Router();
router.use(authenticate);

router.get('/', requirePermission(PERMISSIONS.ROOMS_READ), async (_req, res, next) => {
  try {
    const types = await prisma.roomType.findMany({
      include: {
        _count: { select: { rooms: true, ratePlans: true } },
        ratePlans: {
          where: { isActive: true },
          orderBy: { effectiveFrom: 'desc' },
          take: 1,
        },
      },
      orderBy: { name: 'asc' },
    });
    return sendSuccess(res, types);
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/',
  requirePermission(PERMISSIONS.ROOMS_WRITE),
  validateRequest({ body: roomTypeSchema }),
  async (req, res, next) => {
    try {
      const property = await prisma.property.findFirst();
      if (!property) throw new NotFoundError('Property');

      const created = await prisma.$transaction(async (tx) => {
        const rt = await tx.roomType.create({
          data: {
            propertyId: property.id,
            name: req.body.name.trim(),
            code: req.body.code.trim().toUpperCase(),
            description: req.body.description || null,
            baseMaxGuests: req.body.baseMaxGuests,
            maxExtraGuests: req.body.maxExtraGuests,
            isActive: req.body.isActive,
          },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'ROOM_TYPE_CREATED',
            entityType: 'RoomType',
            entityId: rt.id,
            newValues: rt,
            ipAddress: req.ip,
          },
          tx,
        );
        return rt;
      });
      return sendCreated(res, created, 'Room type created');
    } catch (err) {
      return next(err);
    }
  },
);

router.put(
  '/:id',
  requirePermission(PERMISSIONS.ROOMS_WRITE),
  validateRequest({ params: uuidParam, body: roomTypeSchema }),
  async (req, res, next) => {
    try {
      const existing = await prisma.roomType.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new NotFoundError('RoomType');

      const updated = await prisma.$transaction(async (tx) => {
        const rt = await tx.roomType.update({
          where: { id: existing.id },
          data: {
            name: req.body.name.trim(),
            code: req.body.code.trim().toUpperCase(),
            description: req.body.description || null,
            baseMaxGuests: req.body.baseMaxGuests,
            maxExtraGuests: req.body.maxExtraGuests,
            isActive: req.body.isActive,
          },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'ROOM_TYPE_UPDATED',
            entityType: 'RoomType',
            entityId: rt.id,
            oldValues: existing,
            newValues: rt,
            ipAddress: req.ip,
          },
          tx,
        );
        return rt;
      });
      return sendSuccess(res, updated, 'Room type updated');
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
      const roomCount = await prisma.room.count({ where: { roomTypeId: req.params.id } });
      if (roomCount > 0) {
        throw new AppError(
          'Cannot delete room type that has rooms assigned. Reassign or remove rooms first.',
          409,
          'ROOM_TYPE_IN_USE',
        );
      }
      await prisma.roomType.delete({ where: { id: req.params.id } });
      await recordAuditLog({
        userId: req.user!.id,
        action: 'ROOM_TYPE_DELETED',
        entityType: 'RoomType',
        entityId: req.params.id,
        ipAddress: req.ip,
      });
      return sendSuccess(res, { deleted: true }, 'Room type deleted');
    } catch (err) {
      return next(err);
    }
  },
);

export default router;

