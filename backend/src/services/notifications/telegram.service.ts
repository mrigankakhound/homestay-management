import { NotificationEventType, Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';

export function escapeHtml(str: string | null | undefined): string {
  if (!str) return '';
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export interface SendTelegramAlertInput {
  eventType: NotificationEventType;
  idempotencyKey: string;
  messageText: string;
  bookingId?: string | null;
  stayId?: string | null;
  paymentId?: string | null;
  existingNotificationId?: string;
}

export interface TelegramSendResult {
  notificationId: string;
  status: 'SENT' | 'FAILED' | 'SKIPPED';
  telegramMessageId?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function isTelegramEffectivelyEnabled(): Promise<{
  enabled: boolean;
  reason?: string;
}> {
  const settings = await prisma.propertySettings.findFirst();
  const dbEnabled = settings?.telegramNotificationsEnabled ?? false;

  if (!env.TELEGRAM_ENABLED && !dbEnabled) {
    return { enabled: false, reason: 'Telegram notifications are disabled' };
  }
  if (!env.TELEGRAM_ENABLED && dbEnabled) {
    return { enabled: false, reason: 'TELEGRAM_ENABLED=false in server environment configuration' };
  }
  if (!dbEnabled && env.TELEGRAM_ENABLED) {
    return { enabled: false, reason: 'Telegram notifications are disabled in Property Notification Settings' };
  }
  if (!env.isTelegramConfigured) {
    return { enabled: false, reason: 'TELEGRAM_BOT_TOKEN or TELEGRAM_CHAT_ID is missing' };
  }
  return { enabled: true };
}

export async function sendTelegramStaffNotification(
  input: SendTelegramAlertInput,
): Promise<TelegramSendResult> {
  // 1. Idempotency check
  const existing = input.existingNotificationId
    ? await prisma.telegramNotification.findUnique({ where: { id: input.existingNotificationId } })
    : await prisma.telegramNotification.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });

  if (existing && (existing.telegramMessageId || existing.status === 'SENT')) {
    return {
      notificationId: existing.id,
      status: 'SENT',
      telegramMessageId: existing.telegramMessageId,
    };
  }

  if (existing && existing.status === 'PROCESSING' && !input.existingNotificationId) {
    return {
      notificationId: existing.id,
      status: 'SENT',
      telegramMessageId: existing.telegramMessageId,
    };
  }

  const chatIdSnapshot = env.TELEGRAM_CHAT_ID || 'UNCONFIGURED';

  // 2. Check channel enabled
  const channelState = await isTelegramEffectivelyEnabled();
  if (!channelState.enabled) {
    const data = {
      eventType: input.eventType,
      bookingId: input.bookingId ?? null,
      stayId: input.stayId ?? null,
      paymentId: input.paymentId ?? null,
      chatId: chatIdSnapshot,
      messageText: input.messageText,
      status: 'SKIPPED' as const,
      errorCode: 'TELEGRAM_DISABLED',
      errorMessage: channelState.reason || 'Telegram disabled',
    };
    const row = existing
      ? await prisma.telegramNotification.update({ where: { id: existing.id }, data })
      : await prisma.telegramNotification.create({
          data: { ...data, idempotencyKey: input.idempotencyKey },
        });
    return {
      notificationId: row.id,
      status: 'SKIPPED',
      errorCode: 'TELEGRAM_DISABLED',
      errorMessage: channelState.reason,
    };
  }

  // 3. Persist PROCESSING record (race-safe on idempotencyKey)
  let notification;
  try {
    notification = existing
      ? await prisma.telegramNotification.update({
          where: { id: existing.id },
          data: {
            status: 'PROCESSING',
            chatId: chatIdSnapshot,
            messageText: input.messageText,
            errorCode: null,
            errorMessage: null,
          },
        })
      : await prisma.telegramNotification.create({
          data: {
            eventType: input.eventType,
            bookingId: input.bookingId ?? null,
            stayId: input.stayId ?? null,
            paymentId: input.paymentId ?? null,
            chatId: chatIdSnapshot,
            messageText: input.messageText,
            status: 'PROCESSING',
            idempotencyKey: input.idempotencyKey,
          },
        });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const winner = await prisma.telegramNotification.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (winner) {
        return {
          notificationId: winner.id,
          status: winner.status === 'FAILED' ? 'FAILED' : winner.status === 'SKIPPED' ? 'SKIPPED' : 'SENT',
          telegramMessageId: winner.telegramMessageId,
          errorCode: winner.errorCode,
          errorMessage: winner.errorMessage,
        };
      }
    }
    throw err;
  }

  // 4. Call Official Telegram Bot API
  const endpoint = `https://api.telegram.org/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`;
  const maxAttempts = 3;
  let retryCount = notification.retryCount;
  let lastErrorCode = 'TELEGRAM_ERROR';
  let lastErrorMsg = 'Failed to send Telegram alert';

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), env.TELEGRAM_HTTP_TIMEOUT_MS);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          chat_id: env.TELEGRAM_CHAT_ID,
          text: input.messageText,
          parse_mode: 'HTML',
          disable_web_page_preview: true,
        }),
        signal: controller.signal,
      });
      clearTimeout(timeoutId);

      const rawText = await response.text();
      let bodyJson: Record<string, unknown> = {};
      try {
        bodyJson = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
      } catch {
        bodyJson = {};
      }

      if (response.ok && bodyJson.ok === true) {
        const result = bodyJson.result as { message_id?: number } | undefined;
        const telegramMessageId = result?.message_id ? String(result.message_id) : null;

        await prisma.telegramNotification.update({
          where: { id: notification.id },
          data: {
            status: 'SENT',
            telegramMessageId,
            sentAt: new Date(),
            retryCount,
          },
        });

        logger.info(
          { notificationId: notification.id, eventType: input.eventType, telegramMessageId },
          'Telegram staff notification accepted',
        );

        return {
          notificationId: notification.id,
          status: 'SENT',
          telegramMessageId,
        };
      }

      const errorCodeNum = typeof bodyJson.error_code === 'number' ? bodyJson.error_code : response.status;
      lastErrorCode = `TG_${errorCodeNum}`;
      lastErrorMsg =
        typeof bodyJson.description === 'string'
          ? bodyJson.description
          : `Telegram API returned HTTP ${response.status}`;

      // Do not retry permanent 4xx errors (bad bot token 401, invalid chat id 400/403/404)
      const isRateLimited = response.status === 429 || errorCodeNum === 429;
      const isServerError = response.status >= 500;
      if ((!isRateLimited && !isServerError) || attempt === maxAttempts) {
        break;
      }

      retryCount += 1;
      const paramsObj = bodyJson.parameters as { retry_after?: number } | undefined;
      const retryAfterSec = paramsObj?.retry_after;
      const waitMs = retryAfterSec ? Math.min(10000, retryAfterSec * 1000) : 500 * Math.pow(2, attempt - 1);
      await sleep(waitMs);
    } catch (err) {
      clearTimeout(timeoutId);
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastErrorCode = isAbort ? 'HTTP_TIMEOUT' : 'NETWORK_ERROR';
      lastErrorMsg = isAbort
        ? `Telegram Bot API timed out after ${env.TELEGRAM_HTTP_TIMEOUT_MS}ms`
        : err instanceof Error
          ? err.message
          : 'Network error calling Telegram Bot API';

      if (attempt === maxAttempts) {
        break;
      }
      retryCount += 1;
      await sleep(500 * Math.pow(2, attempt - 1));
    }
  }

  await prisma.telegramNotification.update({
    where: { id: notification.id },
    data: {
      status: 'FAILED',
      failedAt: new Date(),
      errorCode: lastErrorCode,
      errorMessage: lastErrorMsg.slice(0, 500),
      retryCount,
    },
  });

  logger.warn(
    { notificationId: notification.id, eventType: input.eventType, errorCode: lastErrorCode },
    'Telegram staff notification failed',
  );

  return {
    notificationId: notification.id,
    status: 'FAILED',
    errorCode: lastErrorCode,
    errorMessage: lastErrorMsg,
  };
}
