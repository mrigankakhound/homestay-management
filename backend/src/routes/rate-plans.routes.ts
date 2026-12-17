import { Router } from 'express';
import { prisma } from '../config/prisma';
import { authenticate, requirePermission } from '../middleware/auth';
import { validateRequest } from '../middleware/validate';
import { PERMISSIONS } from '../utils/permissions';
import { sendCreated, sendSuccess } from '../utils/response';
import { NotFoundError } from '../utils/errors';
import { recordAuditLog } from '../utils/audit';
import { ratePlanSchema, uuidParam } from '../validators/schemas';

const router = Router();
router.use(authenticate);

router.get('/', requirePermission(PERMISSIONS.PRICING_READ), async (req, res, next) => {
  try {
    const roomTypeId = req.query.roomTypeId ? String(req.query.roomTypeId) : undefined;
    const plans = await prisma.ratePlan.findMany({
      where: roomTypeId ? { roomTypeId } : {},
      include: {
        roomType: { select: { id: true, name: true, code: true } },
      },
      orderBy: [{ roomType: { name: 'asc' } }, { effectiveFrom: 'desc' }],
    });
    return sendSuccess(res, plans);
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/',
  requirePermission(PERMISSIONS.PRICING_WRITE),
  validateRequest({ body: ratePlanSchema }),
  async (req, res, next) => {
    try {
      const roomType = await prisma.roomType.findUnique({ where: { id: req.body.roomTypeId } });
      if (!roomType) throw new NotFoundError('RoomType');

      const created = await prisma.$transaction(async (tx) => {
        const plan = await tx.ratePlan.create({
          data: {
            roomTypeId: req.body.roomTypeId,
            name: req.body.name.trim(),
            hourlyRate: req.body.hourlyRate.toFixed(2),
            nightlyRate: req.body.nightlyRate.toFixed(2),
            minHourlyDuration: req.body.minHourlyDuration,
            hourlyGraceMinutes: req.body.hourlyGraceMinutes,
            additionalHourRate: req.body.additionalHourRate.toFixed(2),
            hourlyRoundingPolicy: req.body.hourlyRoundingPolicy,
            nightlyPolicy: req.body.nightlyPolicy,
            standardCheckInTime: req.body.standardCheckInTime,
            standardCheckOutTime: req.body.standardCheckOutTime,
            maxGuests: req.body.maxGuests,
            extraGuestCharge: req.body.extraGuestCharge.toFixed(2),
            earlyCheckInGraceMinutes: req.body.earlyCheckInGraceMinutes,
            earlyCheckInFeeType: req.body.earlyCheckInFeeType,
            earlyCheckInFee: req.body.earlyCheckInFee.toFixed(2),
            lateCheckOutGraceMinutes: req.body.lateCheckOutGraceMinutes,
            lateCheckOutFeeType: req.body.lateCheckOutFeeType,
            lateCheckOutFee: req.body.lateCheckOutFee.toFixed(2),
            effectiveFrom: req.body.effectiveFrom,
            effectiveTo: req.body.effectiveTo || null,
            isActive: req.body.isActive,
          },
          include: { roomType: { select: { id: true, name: true, code: true } } },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'RATE_PLAN_CREATED',
            entityType: 'RatePlan',
            entityId: plan.id,
            newValues: plan,
            ipAddress: req.ip,
          },
          tx,
        );
        return plan;
      });
      return sendCreated(res, created, 'Rate plan created (existing bookings retain their original snapshot)');
    } catch (err) {
      return next(err);
    }
  },
);

router.put(
  '/:id',
  requirePermission(PERMISSIONS.PRICING_WRITE),
  validateRequest({ params: uuidParam, body: ratePlanSchema }),
  async (req, res, next) => {
    try {
      const existing = await prisma.ratePlan.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new NotFoundError('RatePlan');

      const updated = await prisma.$transaction(async (tx) => {
        const plan = await tx.ratePlan.update({
          where: { id: existing.id },
          data: {
            roomTypeId: req.body.roomTypeId,
            name: req.body.name.trim(),
            hourlyRate: req.body.hourlyRate.toFixed(2),
            nightlyRate: req.body.nightlyRate.toFixed(2),
            minHourlyDuration: req.body.minHourlyDuration,
            hourlyGraceMinutes: req.body.hourlyGraceMinutes,
            additionalHourRate: req.body.additionalHourRate.toFixed(2),
            hourlyRoundingPolicy: req.body.hourlyRoundingPolicy,
            nightlyPolicy: req.body.nightlyPolicy,
            standardCheckInTime: req.body.standardCheckInTime,
            standardCheckOutTime: req.body.standardCheckOutTime,
            maxGuests: req.body.maxGuests,
            extraGuestCharge: req.body.extraGuestCharge.toFixed(2),
            earlyCheckInGraceMinutes: req.body.earlyCheckInGraceMinutes,
            earlyCheckInFeeType: req.body.earlyCheckInFeeType,
            earlyCheckInFee: req.body.earlyCheckInFee.toFixed(2),
            lateCheckOutGraceMinutes: req.body.lateCheckOutGraceMinutes,
            lateCheckOutFeeType: req.body.lateCheckOutFeeType,
            lateCheckOutFee: req.body.lateCheckOutFee.toFixed(2),
            effectiveFrom: req.body.effectiveFrom,
            effectiveTo: req.body.effectiveTo || null,
            isActive: req.body.isActive,
          },
          include: { roomType: { select: { id: true, name: true, code: true } } },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'RATE_PLAN_UPDATED',
            entityType: 'RatePlan',
            entityId: plan.id,
            oldValues: existing,
            newValues: plan,
            ipAddress: req.ip,
          },
          tx,
        );
        return plan;
      });
      return sendSuccess(res, updated, 'Rate plan updated');
    } catch (err) {
      return next(err);
    }
  },
);

export default router;

