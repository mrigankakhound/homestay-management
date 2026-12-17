import { Router } from 'express';
import { prisma } from '../config/prisma';
import { authenticate, requirePermission } from '../middleware/auth';
import { validateRequest } from '../middleware/validate';
import { PERMISSIONS } from '../utils/permissions';
import { sendCreated, sendSuccess } from '../utils/response';
import { AppError, NotFoundError } from '../utils/errors';
import { recordAuditLog } from '../utils/audit';
import { taxConfigSchema, updateSettingsSchema, uuidParam } from '../validators/schemas';

const router = Router();
router.use(authenticate);

router.get('/', requirePermission(PERMISSIONS.SETTINGS_READ), async (_req, res, next) => {
  try {
    const property = await prisma.property.findFirst({
      include: {
        settings: true,
        taxConfigurations: { orderBy: [{ taxCategory: 'asc' }, { effectiveFrom: 'desc' }] },
      },
    });
    if (!property) throw new NotFoundError('Property');
    return sendSuccess(res, {
      property,
      settings: property.settings,
      taxConfigurations: property.taxConfigurations,
    });
  } catch (err) {
    return next(err);
  }
});

router.put(
  '/',
  requirePermission(PERMISSIONS.SETTINGS_WRITE),
  validateRequest({ body: updateSettingsSchema }),
  async (req, res, next) => {
    try {
      const property = await prisma.property.findFirst({ include: { settings: true } });
      if (!property || !property.settings) throw new NotFoundError('PropertySettings');

      if (req.body.isGstRegistered && (!req.body.gstin || req.body.gstin.trim().length < 15)) {
        throw new AppError(
          'A valid 15-character GSTIN is required when GST registration is enabled',
          400,
          'INVALID_GSTIN',
        );
      }

      const updated = await prisma.$transaction(async (tx) => {
        const s = await tx.propertySettings.update({
          where: { propertyId: property.id },
          data: {
            ...req.body,
            gstin: req.body.isGstRegistered ? req.body.gstin?.trim().toUpperCase() || null : null,
          },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'SETTINGS_UPDATED',
            entityType: 'PropertySettings',
            entityId: s.id,
            oldValues: property.settings,
            newValues: s,
            ipAddress: req.ip,
          },
          tx,
        );
        return s;
      });
      return sendSuccess(res, updated, 'Property settings updated');
    } catch (err) {
      return next(err);
    }
  },
);

router.get('/taxes', requirePermission(PERMISSIONS.SETTINGS_READ), async (_req, res, next) => {
  try {
    const property = await prisma.property.findFirst();
    if (!property) throw new NotFoundError('Property');
    const taxes = await prisma.taxConfiguration.findMany({
      where: { propertyId: property.id },
      orderBy: [{ taxCategory: 'asc' }, { effectiveFrom: 'desc' }],
    });
    return sendSuccess(res, taxes);
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/taxes',
  requirePermission(PERMISSIONS.GST_WRITE),
  validateRequest({ body: taxConfigSchema }),
  async (req, res, next) => {
    try {
      const property = await prisma.property.findFirst();
      if (!property) throw new NotFoundError('Property');

      const pct = Number(req.body.taxPercentage);
      const half = Number((pct / 2).toFixed(2));
      const otherHalf = Number((pct - half).toFixed(2));

      const created = await prisma.$transaction(async (tx) => {
        const tax = await tx.taxConfiguration.create({
          data: {
            propertyId: property.id,
            name: req.body.name,
            taxCategory: req.body.taxCategory,
            taxPercentage: pct.toFixed(2),
            cgstPercent: half.toFixed(2),
            sgstPercent: otherHalf.toFixed(2),
            sacCode: req.body.sacCode || null,
            minTariff: req.body.minTariff !== null && req.body.minTariff !== undefined ? String(req.body.minTariff) : null,
            maxTariff: req.body.maxTariff !== null && req.body.maxTariff !== undefined ? String(req.body.maxTariff) : null,
            effectiveFrom: req.body.effectiveFrom,
            effectiveTo: req.body.effectiveTo || null,
            isActive: req.body.isActive,
          },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'TAX_CONFIG_CREATED',
            entityType: 'TaxConfiguration',
            entityId: tax.id,
            newValues: tax,
            ipAddress: req.ip,
          },
          tx,
        );
        return tax;
      });
      return sendCreated(res, created, 'GST tax rule created');
    } catch (err) {
      return next(err);
    }
  },
);

router.put(
  '/taxes/:id',
  requirePermission(PERMISSIONS.GST_WRITE),
  validateRequest({ params: uuidParam, body: taxConfigSchema }),
  async (req, res, next) => {
    try {
      const existing = await prisma.taxConfiguration.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new NotFoundError('TaxConfiguration');

      const pct = Number(req.body.taxPercentage);
      const half = Number((pct / 2).toFixed(2));
      const otherHalf = Number((pct - half).toFixed(2));

      const updated = await prisma.$transaction(async (tx) => {
        const tax = await tx.taxConfiguration.update({
          where: { id: existing.id },
          data: {
            name: req.body.name,
            taxCategory: req.body.taxCategory,
            taxPercentage: pct.toFixed(2),
            cgstPercent: half.toFixed(2),
            sgstPercent: otherHalf.toFixed(2),
            sacCode: req.body.sacCode || null,
            minTariff: req.body.minTariff !== null && req.body.minTariff !== undefined ? String(req.body.minTariff) : null,
            maxTariff: req.body.maxTariff !== null && req.body.maxTariff !== undefined ? String(req.body.maxTariff) : null,
            effectiveFrom: req.body.effectiveFrom,
            effectiveTo: req.body.effectiveTo || null,
            isActive: req.body.isActive,
          },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'TAX_CONFIG_UPDATED',
            entityType: 'TaxConfiguration',
            entityId: tax.id,
            oldValues: existing,
            newValues: tax,
            ipAddress: req.ip,
          },
          tx,
        );
        return tax;
      });
      return sendSuccess(res, updated, 'GST tax rule updated');
    } catch (err) {
      return next(err);
    }
  },
);

export default router;

