import { Router } from 'express';
import { prisma } from '../config/prisma';
import { authenticate, requirePermission } from '../middleware/auth';
import { PERMISSIONS } from '../utils/permissions';
import { parsePagination, sendPaginated } from '../utils/response';

const router = Router();
router.use(authenticate);

router.get('/', requirePermission(PERMISSIONS.AUDIT_READ), async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req, 30);
    const entityType = req.query.entityType ? String(req.query.entityType) : undefined;
    const action = req.query.action ? String(req.query.action) : undefined;

    const where = {
      ...(entityType ? { entityType } : {}),
      ...(action ? { action: { contains: action, mode: 'insensitive' as const } } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.auditLog.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          user: { select: { id: true, fullName: true, email: true } },
        },
      }),
      prisma.auditLog.count({ where }),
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

export default router;

