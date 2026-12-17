import { Router } from 'express';
import { prisma } from '../config/prisma';
import { authenticate, requirePermission } from '../middleware/auth';
import { validateRequest } from '../middleware/validate';
import { uploadReceipt } from '../middleware/upload';
import { PERMISSIONS } from '../utils/permissions';
import { parsePagination, sendCreated, sendPaginated, sendSuccess } from '../utils/response';
import { NotFoundError } from '../utils/errors';
import { recordAuditLog } from '../utils/audit';
import { d, round2, sumMoney } from '../utils/decimal';
import { createExpenseSchema, uuidParam } from '../validators/schemas';

const router = Router();
router.use(authenticate);

router.get('/categories', requirePermission(PERMISSIONS.EXPENSES_READ), async (_req, res, next) => {
  try {
    const categories = await prisma.expenseCategory.findMany({
      where: { isActive: true },
      orderBy: { name: 'asc' },
    });
    return sendSuccess(res, categories);
  } catch (err) {
    return next(err);
  }
});

router.get('/', requirePermission(PERMISSIONS.EXPENSES_READ), async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req);
    const categoryId = req.query.categoryId ? String(req.query.categoryId) : undefined;
    const from = req.query.from ? new Date(String(req.query.from)) : undefined;
    const to = req.query.to ? new Date(String(req.query.to)) : undefined;
    const search = String(req.query.search || '').trim();

    const where = {
      ...(categoryId ? { categoryId } : {}),
      ...(from || to
        ? {
            expenseDate: {
              ...(from ? { gte: from } : {}),
              ...(to ? { lte: to } : {}),
            },
          }
        : {}),
      ...(search ? { description: { contains: search, mode: 'insensitive' as const } } : {}),
    };

    const [items, total, allFiltered] = await Promise.all([
      prisma.expense.findMany({
        where,
        skip,
        take: limit,
        orderBy: { expenseDate: 'desc' },
        include: {
          category: { select: { id: true, name: true } },
          recordedByUser: { select: { id: true, fullName: true } },
        },
      }),
      prisma.expense.count({ where }),
      prisma.expense.findMany({ where, select: { amount: true } }),
    ]);

    const totalAmount = sumMoney(allFiltered.map((e) => e.amount)).toFixed(2);

    return res.status(200).json({
      success: true,
      message: 'Success',
      data: items,
      meta: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit) || 1,
        totalAmount,
      },
    });
  } catch (err) {
    return next(err);
  }
});

router.post(
  '/',
  requirePermission(PERMISSIONS.EXPENSES_WRITE),
  uploadReceipt.single('receipt'),
  validateRequest({ body: createExpenseSchema }),
  async (req, res, next) => {
    try {
      const [property, category] = await Promise.all([
        prisma.property.findFirst(),
        prisma.expenseCategory.findUnique({ where: { id: req.body.categoryId } }),
      ]);
      if (!property) throw new NotFoundError('Property');
      if (!category) throw new NotFoundError('ExpenseCategory');

      const receiptPath = req.file ? `/uploads/receipts/${req.file.filename}` : null;

      const expense = await prisma.$transaction(async (tx) => {
        const created = await tx.expense.create({
          data: {
            propertyId: property.id,
            categoryId: category.id,
            description: req.body.description.trim(),
            amount: round2(d(req.body.amount)).toFixed(2),
            expenseDate: req.body.expenseDate,
            paymentMethod: req.body.paymentMethod,
            referenceNo: req.body.referenceNo || null,
            receiptPath,
            recordedBy: req.user!.id,
          },
          include: {
            category: { select: { id: true, name: true } },
            recordedByUser: { select: { id: true, fullName: true } },
          },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'EXPENSE_CREATED',
            entityType: 'Expense',
            entityId: created.id,
            newValues: created,
            ipAddress: req.ip,
          },
          tx,
        );
        return created;
      });

      return sendCreated(res, expense, 'Expense recorded');
    } catch (err) {
      return next(err);
    }
  },
);

router.delete(
  '/:id',
  requirePermission(PERMISSIONS.EXPENSES_WRITE),
  validateRequest({ params: uuidParam }),
  async (req, res, next) => {
    try {
      const existing = await prisma.expense.findUnique({ where: { id: req.params.id } });
      if (!existing) throw new NotFoundError('Expense');

      await prisma.$transaction(async (tx) => {
        await tx.expense.delete({ where: { id: existing.id } });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'EXPENSE_DELETED',
            entityType: 'Expense',
            entityId: existing.id,
            oldValues: existing,
            ipAddress: req.ip,
          },
          tx,
        );
      });

      return sendSuccess(res, { deleted: true }, 'Expense deleted');
    } catch (err) {
      return next(err);
    }
  },
);

export default router;

