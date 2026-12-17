import { Router } from 'express';
import { prisma } from '../config/prisma';
import { authenticate, requirePermission } from '../middleware/auth';
import { validateRequest } from '../middleware/validate';
import { uploadLogo } from '../middleware/upload';
import { PERMISSIONS } from '../utils/permissions';
import { sendSuccess } from '../utils/response';
import { AppError, NotFoundError } from '../utils/errors';
import { recordAuditLog } from '../utils/audit';
import { updatePropertySchema } from '../validators/schemas';

const router = Router();
router.use(authenticate);

router.get('/', requirePermission(PERMISSIONS.SETTINGS_READ), async (_req, res, next) => {
  try {
    const property = await prisma.property.findFirst({
      include: { settings: true },
    });
    if (!property) throw new NotFoundError('Property');
    return sendSuccess(res, property);
  } catch (err) {
    return next(err);
  }
});

router.put(
  '/',
  requirePermission(PERMISSIONS.SETTINGS_WRITE),
  validateRequest({ body: updatePropertySchema }),
  async (req, res, next) => {
    try {
      const existing = await prisma.property.findFirst();
      if (!existing) throw new NotFoundError('Property');

      const updated = await prisma.$transaction(async (tx) => {
        const prop = await tx.property.update({
          where: { id: existing.id },
          data: req.body,
          include: { settings: true },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'PROPERTY_UPDATED',
            entityType: 'Property',
            entityId: prop.id,
            oldValues: existing,
            newValues: prop,
            ipAddress: req.ip,
          },
          tx,
        );
        return prop;
      });
      return sendSuccess(res, updated, 'Property profile updated');
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  '/logo',
  requirePermission(PERMISSIONS.SETTINGS_WRITE),
  uploadLogo.single('logo'),
  async (req, res, next) => {
    try {
      if (!req.file) {
        throw new AppError('Logo image file is required', 400, 'FILE_REQUIRED');
      }
      const existing = await prisma.property.findFirst();
      if (!existing) throw new NotFoundError('Property');

      const logoUrl = `/uploads/logos/${req.file.filename}`;
      const updated = await prisma.property.update({
        where: { id: existing.id },
        data: { logoUrl },
      });
      await recordAuditLog({
        userId: req.user!.id,
        action: 'PROPERTY_LOGO_UPDATED',
        entityType: 'Property',
        entityId: existing.id,
        newValues: { logoUrl },
        ipAddress: req.ip,
      });
      return sendSuccess(res, updated, 'Property logo uploaded');
    } catch (err) {
      return next(err);
    }
  },
);

export default router;

