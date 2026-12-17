import { Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';
import { maskPhoneNumber, normalizeGuestPhone } from './phone.service';
import { BuiltTemplateComponent, validateAndBuildTemplatePayload } from './whatsappTemplate.service';

export interface SendWhatsAppTemplateInput {
  templateKey: string;
  idempotencyKey: string;
  guestId?: string | null;
  bookingId?: string | null;
  stayId?: string | null;
  paymentId?: string | null;
  rawRecipientPhone?: string | null;
  defaultCountryCode?: string;
  whatsappOptIn?: boolean;
  whatsappOptOut?: boolean;
  isPromotional?: boolean;
  promotionalOptIn?: boolean;
  contextValues: Record<string, string>;
  scheduledAt?: Date | null;
  existingNotificationId?: string;
}

export interface WhatsAppSendResult {
  notificationId: string;
  status: 'SENT' | 'FAILED' | 'SKIPPED';
  metaMessageId?: string | null;
  errorCode?: string | null;
  errorMessage?: string | null;
}

// Meta Cloud API error codes that are permanent (do NOT retry)
const PERMANENT_META_ERROR_CODES = new Set([
  100, // Invalid parameter
  131000, // Generic user error
  131026, // Message undeliverable / phone not on WhatsApp
  131030, // Recipient phone number not in allowed list (sandbox)
  131047, // Re-engagement message window
  131051, // Unsupported message type
  132000, // Template parameter count mismatch
  132001, // Template does not exist / not approved in specified language
  132005, // Template hydrated text too long
  132012, // Template parameter format mismatch
  132015, // Template paused
  132016, // Template disabled
  133010, // Account not registered
  190, // Invalid OAuth access token
]);

function isTransientHttpOrMetaError(httpStatus: number, metaErrorCode?: number): boolean {
  if (metaErrorCode && PERMANENT_META_ERROR_CODES.has(metaErrorCode)) {
    return false;
  }
  if (httpStatus === 429 || httpStatus >= 500) {
    return true;
  }
  // Transient Meta error codes (rate limits / temporary unavailability)
  if (metaErrorCode && [4, 17, 130429, 131016, 131048, 131056].includes(metaErrorCode)) {
    return true;
  }
  return false;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function isWhatsAppEffectivelyEnabled(): Promise<{
  enabled: boolean;
  reason?: string;
}> {
  const settings = await prisma.propertySettings.findFirst();
  const dbEnabled = settings?.whatsappNotificationsEnabled ?? false;

  if (!env.WHATSAPP_ENABLED && !dbEnabled) {
    return { enabled: false, reason: 'WhatsApp notifications are disabled' };
  }
  if (!env.WHATSAPP_ENABLED && dbEnabled) {
    return {
      enabled: false,
      reason: 'WHATSAPP_ENABLED=false in server environment configuration',
    };
  }
  if (!dbEnabled && env.WHATSAPP_ENABLED) {
    return {
      enabled: false,
      reason: 'WhatsApp notifications are disabled in Property Notification Settings',
    };
  }
  if (!env.isWhatsAppConfigured) {
    return {
      enabled: false,
      reason: 'WHATSAPP_PHONE_NUMBER_ID or WHATSAPP_ACCESS_TOKEN is missing',
    };
  }
  return { enabled: true };
}

export async function sendWhatsAppTemplateMessage(
  input: SendWhatsAppTemplateInput,
): Promise<WhatsAppSendResult> {
  // 1. Idempotency check (never re-send if already SENT / DELIVERED / READ or has metaMessageId)
  const existing = input.existingNotificationId
    ? await prisma.whatsAppNotification.findUnique({ where: { id: input.existingNotificationId } })
    : await prisma.whatsAppNotification.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });

  if (existing && (existing.metaMessageId || ['SENT', 'DELIVERED', 'READ'].includes(existing.status))) {
    return {
      notificationId: existing.id,
      status: 'SENT',
      metaMessageId: existing.metaMessageId,
    };
  }

  if (existing && existing.status === 'PROCESSING' && !input.existingNotificationId) {
    return {
      notificationId: existing.id,
      status: 'SENT',
      metaMessageId: existing.metaMessageId,
    };
  }

  const property = await prisma.property.findFirst();
  const phoneCheck = normalizeGuestPhone(
    input.rawRecipientPhone,
    input.defaultCountryCode || 'IN',
    property?.phone,
  );
  const recipientSnapshot = phoneCheck.e164 || input.rawRecipientPhone || 'MISSING';

  const recordSkippedOrFailed = async (
    status: 'SKIPPED' | 'FAILED',
    errorCode: string,
    errorMessage: string,
    languageCode = 'en',
  ): Promise<WhatsAppSendResult> => {
    const data = {
      guestId: input.guestId ?? null,
      bookingId: input.bookingId ?? null,
      stayId: input.stayId ?? null,
      paymentId: input.paymentId ?? null,
      templateName: input.templateKey,
      languageCode,
      recipientPhone: recipientSnapshot,
      templateParams: input.contextValues as Prisma.InputJsonValue,
      status,
      scheduledAt: input.scheduledAt ?? null,
      failedAt: status === 'FAILED' ? new Date() : null,
      errorCode,
      errorMessage,
    };

    const row = existing
      ? await prisma.whatsAppNotification.update({
          where: { id: existing.id },
          data,
        })
      : await prisma.whatsAppNotification.create({
          data: {
            ...data,
            idempotencyKey: input.idempotencyKey,
          },
        });

    return {
      notificationId: row.id,
      status,
      errorCode,
      errorMessage,
    };
  };

  // 2. Check channel enabled & configured
  const channelState = await isWhatsAppEffectivelyEnabled();
  if (!channelState.enabled) {
    return recordSkippedOrFailed('SKIPPED', 'WHATSAPP_DISABLED', channelState.reason || 'WhatsApp disabled');
  }

  // 3. Check guest consent / opt-out
  if (input.whatsappOptOut === true || input.whatsappOptIn === false) {
    return recordSkippedOrFailed(
      'SKIPPED',
      'GUEST_OPTED_OUT',
      'Guest has opted out or has not consented to WhatsApp notifications',
    );
  }
  if (input.isPromotional && !input.promotionalOptIn) {
    return recordSkippedOrFailed(
      'SKIPPED',
      'PROMOTIONAL_CONSENT_MISSING',
      'Guest has not opted in to promotional WhatsApp messaging',
    );
  }

  // 4. Validate phone number
  if (!phoneCheck.valid || !phoneCheck.waId) {
    return recordSkippedOrFailed(
      'FAILED',
      'INVALID_RECIPIENT_PHONE',
      phoneCheck.reason || 'Invalid recipient phone number',
    );
  }

  // 5. Validate template config & approval
  const tpl = await validateAndBuildTemplatePayload(input.templateKey, input.contextValues);
  if (!tpl.valid || !tpl.metaTemplateName || !tpl.languageCode || !tpl.components) {
    return recordSkippedOrFailed(
      'SKIPPED',
      'TEMPLATE_UNAVAILABLE',
      tpl.reason || 'Template unavailable or unapproved',
    );
  }

  // 6. Persist PROCESSING record before calling Meta API (race-safe on idempotencyKey)
  let notification;
  try {
    notification = existing
      ? await prisma.whatsAppNotification.update({
          where: { id: existing.id },
          data: {
            status: 'PROCESSING',
            recipientPhone: recipientSnapshot,
            languageCode: tpl.languageCode,
            templateParams: (tpl.resolvedParams || input.contextValues) as Prisma.InputJsonValue,
            errorCode: null,
            errorMessage: null,
          },
        })
      : await prisma.whatsAppNotification.create({
          data: {
            guestId: input.guestId ?? null,
            bookingId: input.bookingId ?? null,
            stayId: input.stayId ?? null,
            paymentId: input.paymentId ?? null,
            templateName: tpl.metaTemplateName,
            languageCode: tpl.languageCode,
            recipientPhone: recipientSnapshot,
            templateParams: (tpl.resolvedParams || input.contextValues) as Prisma.InputJsonValue,
            status: 'PROCESSING',
            scheduledAt: input.scheduledAt ?? null,
            idempotencyKey: input.idempotencyKey,
          },
        });
  } catch (err) {
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      const winner = await prisma.whatsAppNotification.findUnique({
        where: { idempotencyKey: input.idempotencyKey },
      });
      if (winner) {
        return {
          notificationId: winner.id,
          status: winner.status === 'FAILED' ? 'FAILED' : winner.status === 'SKIPPED' ? 'SKIPPED' : 'SENT',
          metaMessageId: winner.metaMessageId,
          errorCode: winner.errorCode,
          errorMessage: winner.errorMessage,
        };
      }
    }
    throw err;
  }

  // 7. Call Official Meta Graph API: POST /{PHONE_NUMBER_ID}/messages
  const endpoint = `https://graph.facebook.com/${env.WHATSAPP_GRAPH_API_VERSION}/${env.WHATSAPP_PHONE_NUMBER_ID}/messages`;
  const payload = {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: phoneCheck.waId,
    type: 'template',
    template: {
      name: tpl.metaTemplateName,
      language: { code: tpl.languageCode },
      components: tpl.components,
    },
  };

  const maxAttempts = 3;
  let lastErrorCode = 'META_REQUEST_FAILED';
  let lastErrorMsg = 'Failed to deliver message to Meta WhatsApp Cloud API';
  let retryCount = notification.retryCount;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), env.WHATSAPP_HTTP_TIMEOUT_MS);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.WHATSAPP_ACCESS_TOKEN}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
        signal: controller.signal,
      });

      clearTimeout(timeoutId);
      const rawText = await response.text();
      let bodyJson: Record<string, unknown> = {};
      try {
        bodyJson = rawText ? (JSON.parse(rawText) as Record<string, unknown>) : {};
      } catch {
        bodyJson = { rawText: rawText.slice(0, 500) };
      }

      if (response.ok) {
        const messages = bodyJson.messages as Array<{ id?: string }> | undefined;
        const metaMessageId = messages?.[0]?.id || null;

        await prisma.whatsAppNotification.update({
          where: { id: notification.id },
          data: {
            status: 'SENT',
            metaMessageId,
            sentAt: new Date(),
            retryCount,
            providerResponse: { accepted: true, messageId: metaMessageId } as Prisma.InputJsonValue,
          },
        });

        logger.info(
          {
            notificationId: notification.id,
            template: tpl.metaTemplateName,
            recipient: maskPhoneNumber(recipientSnapshot),
            metaMessageId,
          },
          'WhatsApp template accepted by Meta Cloud API',
        );

        return {
          notificationId: notification.id,
          status: 'SENT',
          metaMessageId,
        };
      }

      const metaErr = bodyJson.error as
        | { code?: number; message?: string; error_subcode?: number; fbtrace_id?: string }
        | undefined;
      const numericErrCode = metaErr?.code;
      lastErrorCode = numericErrCode ? `META_${numericErrCode}` : `HTTP_${response.status}`;
      lastErrorMsg = metaErr?.message || `Meta API returned HTTP ${response.status}`;

      const transient = isTransientHttpOrMetaError(response.status, numericErrCode);
      if (!transient || attempt === maxAttempts) {
        break;
      }

      retryCount += 1;
      const retryAfterHeader = response.headers.get('retry-after');
      const retryAfterMs = retryAfterHeader ? Math.min(10000, Number(retryAfterHeader) * 1000) : 0;
      const backoffMs = retryAfterMs > 0 ? retryAfterMs : Math.min(4000, 500 * Math.pow(2, attempt - 1));
      await sleep(backoffMs);
    } catch (err) {
      clearTimeout(timeoutId);
      const isAbort = err instanceof Error && err.name === 'AbortError';
      lastErrorCode = isAbort ? 'HTTP_TIMEOUT' : 'NETWORK_ERROR';
      lastErrorMsg = isAbort
        ? `Meta WhatsApp API timed out after ${env.WHATSAPP_HTTP_TIMEOUT_MS}ms`
        : err instanceof Error
          ? err.message
          : 'Network error calling Meta API';

      if (attempt === maxAttempts) {
        break;
      }
      retryCount += 1;
      await sleep(500 * Math.pow(2, attempt - 1));
    }
  }

  await prisma.whatsAppNotification.update({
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
    {
      notificationId: notification.id,
      template: tpl.metaTemplateName,
      recipient: maskPhoneNumber(recipientSnapshot),
      errorCode: lastErrorCode,
    },
    'WhatsApp template send failed',
  );

  return {
    notificationId: notification.id,
    status: 'FAILED',
    errorCode: lastErrorCode,
    errorMessage: lastErrorMsg,
  };
}
