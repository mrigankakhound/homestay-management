import crypto from 'crypto';
import { NotificationDeliveryStatus, Prisma } from '@prisma/client';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';

const STATUS_RANK: Record<NotificationDeliveryStatus, number> = {
  PENDING: 0,
  SCHEDULED: 0,
  PROCESSING: 0,
  SKIPPED: 0,
  CANCELLED: 0,
  FAILED: 1,
  SENT: 2,
  DELIVERED: 3,
  READ: 4,
};

function mapMetaStatus(raw: string): NotificationDeliveryStatus | null {
  switch (String(raw || '').toLowerCase()) {
    case 'sent':
      return 'SENT';
    case 'delivered':
      return 'DELIVERED';
    case 'read':
      return 'READ';
    case 'failed':
      return 'FAILED';
    default:
      return null;
  }
}

export function verifyMetaWebhookSubscription(params: {
  mode?: string;
  token?: string;
  challenge?: string;
}): { verified: boolean; challenge?: string } {
  if (
    params.mode !== 'subscribe' ||
    !params.token ||
    !params.challenge ||
    !env.WHATSAPP_WEBHOOK_VERIFY_TOKEN
  ) {
    return { verified: false };
  }

  const expectedBuf = Buffer.from(env.WHATSAPP_WEBHOOK_VERIFY_TOKEN, 'utf8');
  const providedBuf = Buffer.from(params.token, 'utf8');
  if (expectedBuf.length !== providedBuf.length) {
    return { verified: false };
  }

  if (!crypto.timingSafeEqual(expectedBuf, providedBuf)) {
    return { verified: false };
  }

  return { verified: true, challenge: params.challenge };
}

export function verifyMetaWebhookSignature(
  rawBody: Buffer | undefined,
  signatureHeader: string | undefined,
): boolean {
  if (!env.WHATSAPP_APP_SECRET || !rawBody || !signatureHeader) {
    return false;
  }
  if (!signatureHeader.startsWith('sha256=')) {
    return false;
  }

  const expectedHex = crypto
    .createHmac('sha256', env.WHATSAPP_APP_SECRET)
    .update(rawBody)
    .digest('hex');

  const providedHex = signatureHeader.slice('sha256='.length).trim();
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  const providedBuf = Buffer.from(providedHex, 'hex');

  if (expectedBuf.length === 0 || expectedBuf.length !== providedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(expectedBuf, providedBuf);
}

interface MetaStatusItem {
  id?: string;
  status?: string;
  timestamp?: string;
  recipient_id?: string;
  errors?: Array<{ code?: number; title?: string; message?: string; error_data?: { details?: string } }>;
}

interface MetaWebhookPayload {
  object?: string;
  entry?: Array<{
    id?: string;
    changes?: Array<{
      field?: string;
      value?: {
        statuses?: MetaStatusItem[];
      };
    }>;
  }>;
}

export async function processMetaWebhookPayload(payload: MetaWebhookPayload): Promise<{
  eventsProcessed: number;
  duplicatesSkipped: number;
  unknownMessages: number;
}> {
  let eventsProcessed = 0;
  let duplicatesSkipped = 0;
  let unknownMessages = 0;

  const entries = Array.isArray(payload?.entry) ? payload.entry : [];
  for (const entry of entries) {
    const changes = Array.isArray(entry.changes) ? entry.changes : [];
    for (const change of changes) {
      const statuses = Array.isArray(change.value?.statuses) ? change.value!.statuses : [];
      for (const statusItem of statuses) {
        const wamid = statusItem.id ? String(statusItem.id) : null;
        const mappedStatus = mapMetaStatus(statusItem.status || '');
        const eventTs = statusItem.timestamp
          ? new Date(Number(statusItem.timestamp) * 1000)
          : new Date();
        const errInfo = statusItem.errors?.[0];
        const errCode = errInfo?.code ? `META_${errInfo.code}` : null;
        const errMsg = errInfo
          ? [errInfo.title, errInfo.message, errInfo.error_data?.details].filter(Boolean).join(' - ').slice(0, 500)
          : null;

        const hashInput = JSON.stringify({
          wamid,
          status: mappedStatus || statusItem.status,
          timestamp: statusItem.timestamp || '',
          errCode,
        });
        const payloadHash = crypto.createHash('sha256').update(hashInput).digest('hex');

        const existingWebhook = await prisma.notificationWebhookEvent.findUnique({
          where: { payloadHash },
        });
        if (existingWebhook) {
          duplicatesSkipped += 1;
          continue;
        }

        if (!wamid || !mappedStatus) {
          await prisma.notificationWebhookEvent.create({
            data: {
              provider: 'META_WHATSAPP',
              metaMessageId: wamid,
              eventStatus: mappedStatus,
              eventTimestamp: Number.isNaN(eventTs.getTime()) ? new Date() : eventTs,
              payloadHash,
              rawPayload: statusItem as unknown as Prisma.InputJsonValue,
              processed: false,
              errorDetail: 'Missing WAMID or unsupported status value',
            },
          });
          continue;
        }

        const notif = await prisma.whatsAppNotification.findUnique({
          where: { metaMessageId: wamid },
        });

        if (!notif) {
          unknownMessages += 1;
          await prisma.notificationWebhookEvent.create({
            data: {
              provider: 'META_WHATSAPP',
              metaMessageId: wamid,
              eventStatus: mappedStatus,
              eventTimestamp: Number.isNaN(eventTs.getTime()) ? new Date() : eventTs,
              payloadHash,
              rawPayload: statusItem as unknown as Prisma.InputJsonValue,
              processed: false,
              errorDetail: 'No matching WhatsAppNotification record for metaMessageId',
            },
          });
          continue;
        }

        await prisma.$transaction(async (tx) => {
          const currentRank = STATUS_RANK[notif.status] ?? 0;
          const incomingRank = STATUS_RANK[mappedStatus] ?? 0;

          // Prevent out-of-order downgrades (e.g. SENT or FAILED arriving after DELIVERED/READ)
          const shouldAdvanceStatus = incomingRank > currentRank;

          const updateData: Prisma.WhatsAppNotificationUpdateInput = {};
          if (shouldAdvanceStatus) {
            updateData.status = mappedStatus;
          }
          if (mappedStatus === 'SENT' && !notif.sentAt) {
            updateData.sentAt = eventTs;
          }
          if (mappedStatus === 'DELIVERED' && !notif.deliveredAt) {
            updateData.deliveredAt = eventTs;
          }
          if (mappedStatus === 'READ' && !notif.readAt) {
            updateData.readAt = eventTs;
            if (!notif.deliveredAt) {
              updateData.deliveredAt = eventTs;
            }
          }
          if (mappedStatus === 'FAILED' && shouldAdvanceStatus) {
            updateData.failedAt = eventTs;
            if (errCode) updateData.errorCode = errCode;
            if (errMsg) updateData.errorMessage = errMsg;
          }

          if (Object.keys(updateData).length > 0) {
            await tx.whatsAppNotification.update({
              where: { id: notif.id },
              data: updateData,
            });
          }

          await tx.notificationWebhookEvent.create({
            data: {
              provider: 'META_WHATSAPP',
              metaMessageId: wamid,
              eventStatus: mappedStatus,
              eventTimestamp: Number.isNaN(eventTs.getTime()) ? new Date() : eventTs,
              payloadHash,
              rawPayload: statusItem as unknown as Prisma.InputJsonValue,
              processed: true,
              errorDetail: shouldAdvanceStatus
                ? null
                : `Status ${mappedStatus} ignored because current status is ${notif.status}`,
            },
          });
        });

        eventsProcessed += 1;
      }
    }
  }

  logger.info(
    { eventsProcessed, duplicatesSkipped, unknownMessages },
    'Processed Meta WhatsApp webhook batch',
  );

  return { eventsProcessed, duplicatesSkipped, unknownMessages };
}
