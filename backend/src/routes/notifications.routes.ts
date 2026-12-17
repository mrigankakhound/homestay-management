import { Router } from 'express';
import { Prisma } from '@prisma/client';
import { z } from 'zod';
import { env } from '../config/env';
import { prisma } from '../config/prisma';
import { authenticate, requirePermission } from '../middleware/auth';
import { validateRequest } from '../middleware/validate';
import { PERMISSIONS } from '../utils/permissions';
import { parsePagination, sendPaginated, sendSuccess } from '../utils/response';
import { AppError, ConflictError, NotFoundError } from '../utils/errors';
import { recordAuditLog } from '../utils/audit';
import { uuidParam } from '../validators/schemas';
import {
  ensureDefaultWhatsAppTemplates,
  WHATSAPP_TEMPLATE_KEYS,
} from '../services/notifications/whatsappTemplate.service';
import { sendWhatsAppTemplateMessage } from '../services/notifications/whatsapp.service';
import { sendTelegramStaffNotification } from '../services/notifications/telegram.service';
import {
  getQueueStatusSnapshot,
  reconcilePendingOutboxAndReminders,
} from '../services/notifications/notificationQueue.service';

const router = Router();
router.use(authenticate);

function maskTail(val: string, showLast = 4): string {
  if (!val) return '';
  if (val.length <= showLast) return '****';
  return `${'*'.repeat(Math.min(12, val.length - showLast))}${val.slice(-showLast)}`;
}

const updateNotificationSettingsSchema = z.object({
  whatsappNotificationsEnabled: z.boolean().optional(),
  telegramNotificationsEnabled: z.boolean().optional(),
});

const updateTemplateSchema = z.object({
  metaTemplateName: z.string().min(1).max(120),
  languageCode: z.string().min(2).max(20),
  isEnabled: z.boolean(),
  isApproved: z.boolean(),
  hasHeader: z.boolean().default(false),
  headerParamCount: z.coerce.number().int().min(0).max(5).default(0),
  bodyParamCount: z.coerce.number().int().min(0).max(20),
  hasButton: z.boolean().default(false),
  buttonParamCount: z.coerce.number().int().min(0).max(3).default(0),
  paramMapping: z.object({
    header: z.array(z.string()).default([]),
    body: z.array(z.string()),
    button: z.array(z.string()).default([]),
  }),
  description: z.string().max(500).optional().nullable(),
});

router.get('/settings', requirePermission(PERMISSIONS.NOTIFICATIONS_READ), async (_req, res, next) => {
  try {
    await ensureDefaultWhatsAppTemplates();
    const [settings, templates, lastWebhook, waStats, tgStats] = await Promise.all([
      prisma.propertySettings.findFirst(),
      prisma.notificationTemplateConfig.findMany({ orderBy: { templateKey: 'asc' } }),
      prisma.notificationWebhookEvent.findFirst({ orderBy: { receivedAt: 'desc' } }),
      prisma.whatsAppNotification.groupBy({
        by: ['status'],
        _count: { status: true },
      }),
      prisma.telegramNotification.groupBy({
        by: ['status'],
        _count: { status: true },
      }),
    ]);

    const waCounts = Object.fromEntries(waStats.map((s) => [s.status, s._count.status]));
    const tgCounts = Object.fromEntries(tgStats.map((s) => [s.status, s._count.status]));

    return sendSuccess(res, {
      whatsapp: {
        envEnabled: env.WHATSAPP_ENABLED,
        propertyEnabled: settings?.whatsappNotificationsEnabled ?? false,
        effectivelyEnabled: Boolean(
          env.WHATSAPP_ENABLED &&
            settings?.whatsappNotificationsEnabled &&
            env.isWhatsAppConfigured,
        ),
        configured: env.isWhatsAppConfigured,
        phoneNumberId: env.WHATSAPP_PHONE_NUMBER_ID
          ? maskTail(env.WHATSAPP_PHONE_NUMBER_ID, 4)
          : null,
        businessAccountId: env.WHATSAPP_BUSINESS_ACCOUNT_ID
          ? maskTail(env.WHATSAPP_BUSINESS_ACCOUNT_ID, 4)
          : null,
        graphApiVersion: env.WHATSAPP_GRAPH_API_VERSION,
        accessTokenConfigured: Boolean(env.WHATSAPP_ACCESS_TOKEN),
        appSecretConfigured: Boolean(env.WHATSAPP_APP_SECRET),
        webhookVerifyTokenConfigured: Boolean(env.WHATSAPP_WEBHOOK_VERIFY_TOKEN),
        webhookUrlPath: '/api/v1/webhooks/whatsapp',
        lastWebhookReceivedAt: lastWebhook?.receivedAt ?? null,
        counts: waCounts,
      },
      telegram: {
        envEnabled: env.TELEGRAM_ENABLED,
        propertyEnabled: settings?.telegramNotificationsEnabled ?? false,
        effectivelyEnabled: Boolean(
          env.TELEGRAM_ENABLED &&
            settings?.telegramNotificationsEnabled &&
            env.isTelegramConfigured,
        ),
        configured: env.isTelegramConfigured,
        botTokenConfigured: Boolean(env.TELEGRAM_BOT_TOKEN),
        chatIdMasked: env.TELEGRAM_CHAT_ID ? maskTail(env.TELEGRAM_CHAT_ID, 4) : null,
        counts: tgCounts,
      },
      queue: getQueueStatusSnapshot(),
      templates,
    });
  } catch (err) {
    return next(err);
  }
});

router.patch(
  '/settings',
  requirePermission(PERMISSIONS.NOTIFICATIONS_WRITE),
  validateRequest({ body: updateNotificationSettingsSchema }),
  async (req, res, next) => {
    try {
      const settings = await prisma.propertySettings.findFirst();
      if (!settings) throw new NotFoundError('PropertySettings');

      if (req.body.whatsappNotificationsEnabled === true) {
        if (!env.WHATSAPP_ENABLED || !env.isWhatsAppConfigured) {
          throw new AppError(
            'Cannot enable WhatsApp: server environment variables WHATSAPP_ENABLED=true, WHATSAPP_PHONE_NUMBER_ID, and WHATSAPP_ACCESS_TOKEN must be configured first.',
            400,
            'WHATSAPP_NOT_CONFIGURED',
          );
        }
      }

      if (req.body.telegramNotificationsEnabled === true) {
        if (!env.TELEGRAM_ENABLED || !env.isTelegramConfigured) {
          throw new AppError(
            'Cannot enable Telegram: server environment variables TELEGRAM_ENABLED=true, TELEGRAM_BOT_TOKEN, and TELEGRAM_CHAT_ID must be configured first.',
            400,
            'TELEGRAM_NOT_CONFIGURED',
          );
        }
      }

      const updated = await prisma.$transaction(async (tx) => {
        const s = await tx.propertySettings.update({
          where: { id: settings.id },
          data: {
            ...(req.body.whatsappNotificationsEnabled !== undefined
              ? { whatsappNotificationsEnabled: req.body.whatsappNotificationsEnabled }
              : {}),
            ...(req.body.telegramNotificationsEnabled !== undefined
              ? { telegramNotificationsEnabled: req.body.telegramNotificationsEnabled }
              : {}),
          },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'NOTIFICATION_SETTINGS_UPDATED',
            entityType: 'PropertySettings',
            entityId: s.id,
            oldValues: {
              whatsappNotificationsEnabled: settings.whatsappNotificationsEnabled,
              telegramNotificationsEnabled: settings.telegramNotificationsEnabled,
            },
            newValues: {
              whatsappNotificationsEnabled: s.whatsappNotificationsEnabled,
              telegramNotificationsEnabled: s.telegramNotificationsEnabled,
            },
            ipAddress: req.ip,
          },
          tx,
        );
        return s;
      });

      return sendSuccess(res, updated, 'Notification settings updated');
    } catch (err) {
      return next(err);
    }
  },
);

router.get('/templates', requirePermission(PERMISSIONS.NOTIFICATIONS_READ), async (_req, res, next) => {
  try {
    await ensureDefaultWhatsAppTemplates();
    const templates = await prisma.notificationTemplateConfig.findMany({
      orderBy: { templateKey: 'asc' },
    });
    return sendSuccess(res, templates);
  } catch (err) {
    return next(err);
  }
});

router.put(
  '/templates/:templateKey',
  requirePermission(PERMISSIONS.NOTIFICATIONS_WRITE),
  validateRequest({ body: updateTemplateSchema }),
  async (req, res, next) => {
    try {
      await ensureDefaultWhatsAppTemplates();
      const { templateKey } = req.params;
      const validKeys = Object.values(WHATSAPP_TEMPLATE_KEYS) as string[];
      if (!validKeys.includes(templateKey)) {
        throw new AppError(`Unknown template key '${templateKey}'`, 400, 'INVALID_TEMPLATE_KEY');
      }

      const existing = await prisma.notificationTemplateConfig.findUnique({
        where: { templateKey },
      });
      if (!existing) throw new NotFoundError('NotificationTemplateConfig');

      if (req.body.paramMapping.body.length !== req.body.bodyParamCount) {
        throw new AppError(
          'Body parameter mapping length must match bodyParamCount',
          400,
          'TEMPLATE_PARAM_MISMATCH',
        );
      }

      const updated = await prisma.$transaction(async (tx) => {
        const tpl = await tx.notificationTemplateConfig.update({
          where: { templateKey },
          data: {
            metaTemplateName: req.body.metaTemplateName.trim(),
            languageCode: req.body.languageCode.trim(),
            isEnabled: req.body.isEnabled,
            isApproved: req.body.isApproved,
            hasHeader: req.body.hasHeader,
            headerParamCount: req.body.headerParamCount,
            bodyParamCount: req.body.bodyParamCount,
            hasButton: req.body.hasButton,
            buttonParamCount: req.body.buttonParamCount,
            paramMapping: req.body.paramMapping as Prisma.InputJsonValue,
            ...(req.body.description !== undefined ? { description: req.body.description } : {}),
          },
        });
        await recordAuditLog(
          {
            userId: req.user!.id,
            action: 'WHATSAPP_TEMPLATE_UPDATED',
            entityType: 'NotificationTemplateConfig',
            entityId: tpl.id,
            oldValues: existing,
            newValues: tpl,
            ipAddress: req.ip,
          },
          tx,
        );
        return tpl;
      });

      return sendSuccess(res, updated, 'WhatsApp template configuration updated');
    } catch (err) {
      return next(err);
    }
  },
);

router.post(
  '/telegram/test',
  requirePermission(PERMISSIONS.NOTIFICATIONS_WRITE),
  async (req, res, next) => {
    try {
      const property = await prisma.property.findFirst();
      const result = await sendTelegramStaffNotification({
        eventType: 'SYSTEM_FAILURE',
        idempotencyKey: `tg:test:${Date.now()}`,
        messageText: [
          `<b>Test Notification</b>`,
          `<b>Property:</b> ${property?.name || 'Homestay'}`,
          `<b>Triggered By:</b> ${req.user!.fullName} (${req.user!.roleCode})`,
          `<b>Timestamp:</b> ${new Date().toISOString()}`,
        ].join('\n'),
      });

      await recordAuditLog({
        userId: req.user!.id,
        action: 'TELEGRAM_TEST_TRIGGERED',
        entityType: 'TelegramNotification',
        entityId: result.notificationId,
        newValues: { status: result.status, errorCode: result.errorCode },
        ipAddress: req.ip,
      });

      if (result.status !== 'SENT') {
        throw new AppError(
          result.errorMessage || 'Telegram test message failed',
          400,
          result.errorCode || 'TELEGRAM_TEST_FAILED',
        );
      }

      return sendSuccess(res, result, 'Telegram test alert sent successfully');
    } catch (err) {
      return next(err);
    }
  },
);

router.get('/whatsapp', requirePermission(PERMISSIONS.NOTIFICATIONS_READ), async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req);
    const status = req.query.status ? String(req.query.status) : undefined;
    const templateName = req.query.templateName ? String(req.query.templateName) : undefined;

    const where: Prisma.WhatsAppNotificationWhereInput = {
      ...(status ? { status: status as never } : {}),
      ...(templateName ? { templateName } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.whatsAppNotification.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          guest: { select: { id: true, fullName: true } },
          booking: { select: { id: true, bookingNumber: true } },
        },
      }),
      prisma.whatsAppNotification.count({ where }),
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
  '/whatsapp/:id/retry',
  requirePermission(PERMISSIONS.NOTIFICATIONS_RETRY),
  validateRequest({ params: uuidParam }),
  async (req, res, next) => {
    try {
      const existing = await prisma.whatsAppNotification.findUnique({
        where: { id: req.params.id },
        include: { guest: true },
      });
      if (!existing) throw new NotFoundError('WhatsAppNotification');

      if (existing.metaMessageId || ['SENT', 'DELIVERED', 'READ'].includes(existing.status)) {
        throw new ConflictError(
          `Notification already accepted by Meta (status: ${existing.status}) and cannot be retried`,
        );
      }

      const result = await sendWhatsAppTemplateMessage({
        existingNotificationId: existing.id,
        templateKey: existing.templateName,
        idempotencyKey: existing.idempotencyKey,
        guestId: existing.guestId,
        bookingId: existing.bookingId,
        stayId: existing.stayId,
        paymentId: existing.paymentId,
        rawRecipientPhone: existing.guest?.mobile || existing.recipientPhone,
        defaultCountryCode: existing.guest?.defaultCountryCode || 'IN',
        whatsappOptIn: existing.guest?.whatsappOptIn ?? true,
        whatsappOptOut: existing.guest?.whatsappOptOut ?? false,
        contextValues: (existing.templateParams as Record<string, string>) || {},
      });

      await recordAuditLog({
        userId: req.user!.id,
        action: 'WHATSAPP_NOTIFICATION_RETRIED',
        entityType: 'WhatsAppNotification',
        entityId: existing.id,
        newValues: { status: result.status, errorCode: result.errorCode },
        ipAddress: req.ip,
      });

      return sendSuccess(res, result, `WhatsApp retry outcome: ${result.status}`);
    } catch (err) {
      return next(err);
    }
  },
);

router.get('/telegram', requirePermission(PERMISSIONS.NOTIFICATIONS_READ), async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req);
    const status = req.query.status ? String(req.query.status) : undefined;

    const where: Prisma.TelegramNotificationWhereInput = {
      ...(status ? { status: status as never } : {}),
    };

    const [items, total] = await Promise.all([
      prisma.telegramNotification.findMany({
        where,
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
        include: {
          booking: { select: { id: true, bookingNumber: true } },
        },
      }),
      prisma.telegramNotification.count({ where }),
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
  '/telegram/:id/retry',
  requirePermission(PERMISSIONS.NOTIFICATIONS_RETRY),
  validateRequest({ params: uuidParam }),
  async (req, res, next) => {
    try {
      const existing = await prisma.telegramNotification.findUnique({
        where: { id: req.params.id },
      });
      if (!existing) throw new NotFoundError('TelegramNotification');

      if (existing.telegramMessageId || existing.status === 'SENT') {
        throw new ConflictError('Telegram notification was already sent');
      }

      const result = await sendTelegramStaffNotification({
        existingNotificationId: existing.id,
        eventType: existing.eventType,
        idempotencyKey: existing.idempotencyKey,
        messageText: existing.messageText,
        bookingId: existing.bookingId,
        stayId: existing.stayId,
        paymentId: existing.paymentId,
      });

      await recordAuditLog({
        userId: req.user!.id,
        action: 'TELEGRAM_NOTIFICATION_RETRIED',
        entityType: 'TelegramNotification',
        entityId: existing.id,
        newValues: { status: result.status, errorCode: result.errorCode },
        ipAddress: req.ip,
      });

      return sendSuccess(res, result, `Telegram retry outcome: ${result.status}`);
    } catch (err) {
      return next(err);
    }
  },
);

router.get('/outbox', requirePermission(PERMISSIONS.NOTIFICATIONS_READ), async (req, res, next) => {
  try {
    const { page, limit, skip } = parsePagination(req);
    const [items, total] = await Promise.all([
      prisma.notificationEvent.findMany({
        skip,
        take: limit,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.notificationEvent.count(),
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

router.post('/outbox/reconcile', requirePermission(PERMISSIONS.NOTIFICATIONS_WRITE), async (req, res, next) => {
  try {
    const result = await reconcilePendingOutboxAndReminders();
    await recordAuditLog({
      userId: req.user!.id,
      action: 'NOTIFICATION_OUTBOX_RECONCILED',
      entityType: 'NotificationEvent',
      entityId: req.user!.id,
      newValues: result,
      ipAddress: req.ip,
    });
    return sendSuccess(res, result, 'Outbox and scheduled reminders reconciled');
  } catch (err) {
    return next(err);
  }
});

export default router;
