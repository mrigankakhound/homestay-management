import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { prisma } from '../config/prisma';
import { authenticate, requirePermission } from '../middleware/auth';
import { validateRequest } from '../middleware/validate';
import { PERMISSIONS } from '../utils/permissions';
import { sendCreated, sendPaginated, sendSuccess, parsePagination } from '../utils/response';
import { AppError, NotFoundError } from '../utils/errors';
import { recordAuditLog } from '../utils/audit';
import {
  adminResetPasswordSchema,
  createUserSchema,
  updateUserSchema,
  uuidParam,
} from '../validators/schemas';

const router = Router();
router.use(authenticate);

router.get('/roles', requirePermission(PERMISSIONS.USERS_READ), async (_req, res, next) => {
  try {
    const roles = await prisma.role.findMany({
      orderBy: { code: 'asc' },
      select: { id: true, code: true, name: true, description: true },
    });
    return sendSuccess(res, roles);
  } catch (err) {
    return next(err);
  }
});

router.get('/', requirePermission(PERMISSIONS.USERS_READ), async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req);
    const search = String(req.query.search || '').trim();
    const where = search
      ? {
          OR: [
            { fullName: { contains: search, mode: 'insensitive' as const } },
            { email: { contains: search, mode: 'insensitive' as const } },
          ],
        }
      : {};

    const [items, total] = await Promise.all([
      prisma.user.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        select: {
          id: true,
          fullName: true,
          email: true,
          mobile: true,
          isActive: true,
          lastLoginAt: true,
          createdAt: true,
          role: { select: { id: true, code: true, name: true } },
        },
      }),
      prisma.user.count({ where }),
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

router.post(
  '/',
  requirePermission(PERMISSIONS.USERS_WRITE),
  validateRequest({ body: createUserSchema }),
  async (req, res, next) => {
    try {
      const email = req.body.email.trim().toLowerCase();
      const role = await prisma.role.findUnique({ where: { code: req.body.roleCode } });
      if (!role) {
        throw new AppError('Invalid role selected', 400, 'INVALID_ROLE');
      }

      const passwordHash = await bcrypt.hash(req.body.password, 12);
      const user = await prisma.$transaction(async (tx) => {
        const created = await tx.user.create({
          data: {
            fullName: req.body.fullName.trim(),
            email,
            mobile: req.body.mobile || null,
            passwordHash,
            roleId: role.id,
          },
          select: {
            id: true,
            fullName: true,
            email: true,
            mobile: true,
            isActive: true,
            createdAt: true,
            role: { select: { id: true, code: true, name: true } },
          },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'USER_CREATED',
            entityType: 'User',
            entityId: created.id,
            newValues: { fullName: created.fullName, email: created.email, roleCode: role.code },
            ipAddress: req.ip,
          },
          tx,
        );
        return created;
      });

      return sendCreated(res, user, 'Staff account created');
    } catch (err) {
      return next(err);
    }
  },
);

router.patch(
  '/:id',
  requirePermission(PERMISSIONS.USERS_WRITE),
  validateRequest({ params: uuidParam, body: updateUserSchema }),
  async (req, res, next) => {
    try {
      const existing = await prisma.user.findUnique({
        where: { id: req.params.id },
        include: { role: true },
      });
      if (!existing) throw new NotFoundError('User');

      if (existing.id === req.user!.id && req.body.isActive === false) {
        throw new AppError('You cannot deactivate your own account', 400, 'SELF_DEACTIVATE');
      }

      let roleId = existing.roleId;
      if (req.body.roleCode) {
        const role = await prisma.role.findUnique({ where: { code: req.body.roleCode } });
        if (!role) throw new AppError('Invalid role selected', 400, 'INVALID_ROLE');
        roleId = role.id;
      }

      const updated = await prisma.$transaction(async (tx) => {
        const user = await tx.user.update({
          where: { id: existing.id },
          data: {
            ...(req.body.fullName !== undefined ? { fullName: req.body.fullName.trim() } : {}),
            ...(req.body.mobile !== undefined ? { mobile: req.body.mobile } : {}),
            ...(req.body.isActive !== undefined ? { isActive: req.body.isActive } : {}),
            roleId,
          },
          select: {
            id: true,
            fullName: true,
            email: true,
            mobile: true,
            isActive: true,
            role: { select: { id: true, code: true, name: true } },
          },
        });

        if (req.body.isActive === false) {
          await tx.refreshToken.updateMany({
            where: { userId: existing.id, revokedAt: null },
            data: { revokedAt: new Date() },
          });
        }

        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'USER_UPDATED',
            entityType: 'User',
            entityId: existing.id,
            oldValues: {
              fullName: existing.fullName,
              roleCode: existing.role.code,
              isActive: existing.isActive,
            },
            newValues: {
              fullName: user.fullName,
              roleCode: user.role.code,
              isActive: user.isActive,
            },
            ipAddress: req.ip,
          },
          tx,
        );
        return user;
      });

      return sendSuccess(res, updated, 'Staff account updated');
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  '/:id/reset-password',
  requirePermission(PERMISSIONS.USERS_WRITE),
  validateRequest({ params: uuidParam, body: adminResetPasswordSchema }),
  async (req, res, next) => {
    try {
      const existing = await prisma.user.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new NotFoundError('User');

      const passwordHash = await bcrypt.hash(req.body.newPassword, 12);
      await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: existing.id },
          data: { passwordHash },
        });
        await tx.refreshToken.updateMany({
          where: { userId: existing.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'USER_PASSWORD_ADMIN_RESET',
            entityType: 'User',
            entityId: existing.id,
            ipAddress: req.ip,
          },
          tx,
        );
      });

      return sendSuccess(res, { reset: true }, 'Staff password reset');
    } catch (err) {
      return next(err);
    }
  },
);

export default router;

