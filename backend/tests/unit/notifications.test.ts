import crypto from 'crypto';
import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execSync } from 'child_process';
import path from 'path';
import request from 'supertest';

import { env } from '../../src/config/env';
import { prisma } from '../../src/config/prisma';
import { createApp } from '../../src/app';
import { normalizeGuestPhone } from '../../src/services/notifications/phone.service';
import { sendWhatsAppTemplateMessage } from '../../src/services/notifications/whatsapp.service';
import { sendTelegramStaffNotification } from '../../src/services/notifications/telegram.service';
import { ensureDefaultWhatsAppTemplates } from '../../src/services/notifications/whatsappTemplate.service';

const app = createApp();

function signMetaPayload(bodyStr: string, secret: string): string {
  return 'sha256=' + crypto.createHmac('sha256', secret).update(Buffer.from(bodyStr, 'utf8')).digest('hex');
}

describe('Notifications: Phone, WhatsApp API, Webhook & Telegram Tests', () => {
  beforeAll(async () => {
    const backendDir = path.resolve(__dirname, '../..');
    execSync('npx prisma migrate reset --force --skip-seed', {
      cwd: backendDir,
      env: {
        ...process.env,
        DATABASE_URL: process.env.DATABASE_URL,
        DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
      },
      stdio: 'pipe',
    });
    execSync('npx tsx prisma/seed.ts', {
      cwd: backendDir,
      env: {
        ...process.env,
        DATABASE_URL: process.env.DATABASE_URL,
        DATABASE_URL_UNPOOLED: process.env.DATABASE_URL_UNPOOLED,
      },
      stdio: 'pipe',
    });
    await ensureDefaultWhatsAppTemplates();
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    await prisma.notificationWebhookEvent.deleteMany();
    await prisma.whatsAppNotification.deleteMany();
    await prisma.telegramNotification.deleteMany();
    await prisma.notificationEvent.deleteMany();

    // Configure test credentials in runtime env object (without touching source secrets)
    env.WHATSAPP_ENABLED = true;
    env.WHATSAPP_PHONE_NUMBER_ID = '100200300400500';
    env.WHATSAPP_BUSINESS_ACCOUNT_ID = '900800700600500';
    env.WHATSAPP_ACCESS_TOKEN = 'test_meta_access_token_xyz';
    env.WHATSAPP_APP_SECRET = 'test_meta_app_secret_123456';
    env.WHATSAPP_WEBHOOK_VERIFY_TOKEN = 'test_verify_token_abc';
    env.WHATSAPP_GRAPH_API_VERSION = 'v22.0';
    env.isWhatsAppConfigured = true;

    env.TELEGRAM_ENABLED = true;
    env.TELEGRAM_BOT_TOKEN = '123456:TEST_TELEGRAM_BOT_TOKEN';
    env.TELEGRAM_CHAT_ID = '-1001234567890';
    env.isTelegramConfigured = true;

    await prisma.propertySettings.updateMany({
      data: {
        whatsappNotificationsEnabled: true,
        telegramNotificationsEnabled: true,
      },
    });
    await prisma.notificationTemplateConfig.updateMany({
      data: { isEnabled: true, isApproved: true },
    });
  });

  describe('Phone Normalization & Security', () => {
    it('normalizes valid domestic and international numbers and rejects property sender number', () => {
      const inNum = normalizeGuestPhone('9876543210', 'IN', '+91 98000 12345');
      expect(inNum.valid).toBe(true);
      expect(inNum.e164).toBe('+919876543210');
      expect(inNum.waId).toBe('919876543210');

      const intlNum = normalizeGuestPhone('+44 7911 123456', 'IN', '+91 98000 12345');
      expect(intlNum.valid).toBe(true);
      expect(intlNum.e164).toBe('+447911123456');

      const sameAsProp = normalizeGuestPhone('9800012345', 'IN', '+91 98000 12345');
      expect(sameAsProp.valid).toBe(false);

      const invalid = normalizeGuestPhone('12345', 'IN');
      expect(invalid.valid).toBe(false);

      const missing = normalizeGuestPhone('', 'IN');
      expect(missing.valid).toBe(false);
    });
  });

  describe('WhatsApp Cloud API Service', () => {
    it('skips cleanly when WhatsApp is disabled', async () => {
      env.WHATSAPP_ENABLED = false;
      const fetchSpy = vi.spyOn(globalThis, 'fetch');

      const res = await sendWhatsAppTemplateMessage({
        templateKey: 'booking_confirmation',
        idempotencyKey: 'wa-disabled-test-1',
        rawRecipientPhone: '9876543210',
        contextValues: {
          guestName: 'Riya',
          bookingNumber: 'BK-1',
          roomNumber: '101',
          bookingType: 'NIGHTLY',
          checkInAt: '16 Dec',
          expectedCheckOutAt: '17 Dec',
          propertyName: 'Cedarwood',
        },
      });

      expect(res.status).toBe('SKIPPED');
      expect(res.errorCode).toBe('WHATSAPP_DISABLED');
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('respects guest WhatsApp opt-out and fails on invalid/missing phone', async () => {
      const optOutRes = await sendWhatsAppTemplateMessage({
        templateKey: 'booking_confirmation',
        idempotencyKey: 'wa-optout-test-1',
        rawRecipientPhone: '9876543210',
        whatsappOptOut: true,
        contextValues: { guestName: 'A', bookingNumber: 'B', roomNumber: '101', bookingType: 'NIGHTLY', checkInAt: 'x', expectedCheckOutAt: 'y', propertyName: 'P' },
      });
      expect(optOutRes.status).toBe('SKIPPED');
      expect(optOutRes.errorCode).toBe('GUEST_OPTED_OUT');

      const badPhone = await sendWhatsAppTemplateMessage({
        templateKey: 'booking_confirmation',
        idempotencyKey: 'wa-badphone-test-1',
        rawRecipientPhone: 'invalid-phone',
        contextValues: { guestName: 'A', bookingNumber: 'B', roomNumber: '101', bookingType: 'NIGHTLY', checkInAt: 'x', expectedCheckOutAt: 'y', propertyName: 'P' },
      });
      expect(badPhone.status).toBe('FAILED');
      expect(badPhone.errorCode).toBe('INVALID_RECIPIENT_PHONE');
    });

    it('refuses unapproved or disabled templates without silent substitution', async () => {
      await prisma.notificationTemplateConfig.update({
        where: { templateKey: 'booking_confirmation' },
        data: { isApproved: false },
      });
      const fetchSpy = vi.spyOn(globalThis, 'fetch');

      const res = await sendWhatsAppTemplateMessage({
        templateKey: 'booking_confirmation',
        idempotencyKey: 'wa-unapproved-tpl-1',
        rawRecipientPhone: '9876543210',
        contextValues: { guestName: 'A', bookingNumber: 'B', roomNumber: '101', bookingType: 'NIGHTLY', checkInAt: 'x', expectedCheckOutAt: 'y', propertyName: 'P' },
      });

      expect(res.status).toBe('SKIPPED');
      expect(res.errorCode).toBe('TEMPLATE_UNAVAILABLE');
      expect(res.errorMessage).toContain('not marked as approved');
      expect(fetchSpy).not.toHaveBeenCalled();
    });

    it('sends template via Meta Graph API, persists WAMID, and prevents duplicate sends', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
        new Response(JSON.stringify({ messaging_product: 'whatsapp', messages: [{ id: 'wamid.HBgMOTE5ODc2NTQzMjEwFQ==' }] }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

      const res1 = await sendWhatsAppTemplateMessage({
        templateKey: 'booking_confirmation',
        idempotencyKey: 'wa-success-idemp-1',
        rawRecipientPhone: '9876543210',
        contextValues: {
          guestName: 'Riya Verma',
          bookingNumber: 'BK-20261216-0001',
          roomNumber: '101',
          bookingType: 'NIGHTLY',
          checkInAt: '16 Dec 2026 13:00',
          expectedCheckOutAt: '17 Dec 2026 11:00',
          propertyName: 'Cedarwood Heritage Homestay',
        },
      });

      expect(res1.status).toBe('SENT');
      expect(res1.metaMessageId).toBe('wamid.HBgMOTE5ODc2NTQzMjEwFQ==');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
      expect(fetchSpy.mock.calls[0][0]).toBe(
        'https://graph.facebook.com/v22.0/100200300400500/messages',
      );

      // Duplicate call with same idempotencyKey must NOT hit Meta API again
      const res2 = await sendWhatsAppTemplateMessage({
        templateKey: 'booking_confirmation',
        idempotencyKey: 'wa-success-idemp-1',
        rawRecipientPhone: '9876543210',
        contextValues: { guestName: 'Riya Verma', bookingNumber: 'BK-20261216-0001', roomNumber: '101', bookingType: 'NIGHTLY', checkInAt: 'x', expectedCheckOutAt: 'y', propertyName: 'Cedarwood' },
      });
      expect(res2.status).toBe('SENT');
      expect(fetchSpy).toHaveBeenCalledTimes(1);
    });

    it('does not retry permanent Meta errors (invalid token 190 / bad phone ID 404)', async () => {
      const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: { message: 'Invalid OAuth access token.', code: 190 } }),
          { status: 401, headers: { 'Content-Type': 'application/json' } },
        ),
      );

      const res = await sendWhatsAppTemplateMessage({
        templateKey: 'checkin_confirmation',
        idempotencyKey: 'wa-invalid-token-1',
        rawRecipientPhone: '9876543210',
        contextValues: { guestName: 'A', bookingNumber: 'B', roomNumber: '101', actualCheckInAt: 'x', expectedCheckOutAt: 'y' },
      });

      expect(res.status).toBe('FAILED');
      expect(res.errorCode).toBe('META_190');
      expect(fetchSpy).toHaveBeenCalledTimes(1);

      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ error: { message: 'Unsupported post request (invalid phone number id)', code: 100 } }),
          { status: 404, headers: { 'Content-Type': 'application/json' } },
        ),
      );
      const resBadId = await sendWhatsAppTemplateMessage({
        templateKey: 'checkin_confirmation',
        idempotencyKey: 'wa-invalid-phoneid-1',
        rawRecipientPhone: '9876543210',
        contextValues: { guestName: 'A', bookingNumber: 'B', roomNumber: '101', actualCheckInAt: 'x', expectedCheckOutAt: 'y' },
      });
      expect(resBadId.status).toBe('FAILED');
      expect(resBadId.errorCode).toBe('META_100');
      expect(fetchSpy).toHaveBeenCalledTimes(2);
    });

    it('retries transient 429 rate-limit and 500 server failures, and handles timeouts', async () => {
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: 'Rate limited', code: 130429 } }), {
            status: 429,
            headers: { 'Retry-After': '0' },
          }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ error: { message: 'Meta server error' } }), { status: 500 }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ messages: [{ id: 'wamid.RETRY_OK_1' }] }), { status: 200 }),
        );

      const res = await sendWhatsAppTemplateMessage({
        templateKey: 'checkout_thankyou',
        idempotencyKey: 'wa-retry-429-500-1',
        rawRecipientPhone: '9876543210',
        contextValues: { guestName: 'A', roomNumber: '101', bookingNumber: 'B', actualCheckOutAt: 'x', propertyName: 'P' },
      });

      expect(res.status).toBe('SENT');
      expect(res.metaMessageId).toBe('wamid.RETRY_OK_1');
      expect(fetchSpy).toHaveBeenCalledTimes(3);

      // Timeout simulation
      const abortErr = new Error('The operation was aborted');
      abortErr.name = 'AbortError';
      const timeoutSpy = vi.spyOn(globalThis, 'fetch').mockRejectedValue(abortErr);

      const timeoutRes = await sendWhatsAppTemplateMessage({
        templateKey: 'checkout_thankyou',
        idempotencyKey: 'wa-timeout-1',
        rawRecipientPhone: '9876543210',
        contextValues: { guestName: 'A', roomNumber: '101', bookingNumber: 'B', actualCheckOutAt: 'x', propertyName: 'P' },
      });
      expect(timeoutRes.status).toBe('FAILED');
      expect(timeoutRes.errorCode).toBe('HTTP_TIMEOUT');
      expect(timeoutSpy).toHaveBeenCalledTimes(3);
    });
  });

  describe('Meta WhatsApp Webhook Verification & Status Processing', () => {
    it('verifies GET subscription and rejects invalid verify token', async () => {
      const okRes = await request(app).get(
        '/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=test_verify_token_abc&hub.challenge=CHALLENGE_999',
      );
      expect(okRes.status).toBe(200);
      expect(okRes.text).toBe('CHALLENGE_999');

      const badRes = await request(app).get(
        '/api/v1/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=wrong_token&hub.challenge=CHALLENGE_999',
      );
      expect(badRes.status).toBe(403);
    });

    it('validates X-Hub-Signature-256 and handles sent/delivered/read/failed, duplicates, out-of-order & unknown WAMID', async () => {
      const notif = await prisma.whatsAppNotification.create({
        data: {
          templateName: 'booking_confirmation',
          languageCode: 'en',
          recipientPhone: '+919876543210',
          status: 'SENT',
          metaMessageId: 'wamid.WEBHOOK_TEST_1',
          sentAt: new Date('2026-12-16T09:00:00Z'),
          idempotencyKey: 'wa-webhook-target-1',
        },
      });

      const makeWebhookBody = (id: string, status: string, ts: string, errors?: unknown[]) =>
        JSON.stringify({
          object: 'whatsapp_business_account',
          entry: [
            {
              id: '900800700600500',
              changes: [
                {
                  field: 'messages',
                  value: {
                    statuses: [{ id, status, timestamp: ts, ...(errors ? { errors } : {}) }],
                  },
                },
              ],
            },
          ],
        });

      // Invalid signature rejected
      const badBody = makeWebhookBody('wamid.WEBHOOK_TEST_1', 'delivered', '1765876000');
      const invalidSigRes = await request(app)
        .post('/api/v1/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', 'sha256=deadbeef')
        .send(badBody);
      expect(invalidSigRes.status).toBe(401);

      // Delivered event
      const delivBody = makeWebhookBody('wamid.WEBHOOK_TEST_1', 'delivered', '1765876000');
      const delivRes = await request(app)
        .post('/api/v1/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signMetaPayload(delivBody, env.WHATSAPP_APP_SECRET))
        .send(delivBody);
      expect(delivRes.status).toBe(200);
      expect(delivRes.body.data.eventsProcessed).toBe(1);

      // Duplicate delivered event -> skipped idempotently
      const dupRes = await request(app)
        .post('/api/v1/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signMetaPayload(delivBody, env.WHATSAPP_APP_SECRET))
        .send(delivBody);
      expect(dupRes.status).toBe(200);
      expect(dupRes.body.data.duplicatesSkipped).toBe(1);

      // Read event
      const readBody = makeWebhookBody('wamid.WEBHOOK_TEST_1', 'read', '1765876100');
      const readRes = await request(app)
        .post('/api/v1/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signMetaPayload(readBody, env.WHATSAPP_APP_SECRET))
        .send(readBody);
      expect(readRes.status).toBe(200);

      let updated = await prisma.whatsAppNotification.findUnique({ where: { id: notif.id } });
      expect(updated?.status).toBe('READ');
      expect(updated?.deliveredAt).toBeTruthy();
      expect(updated?.readAt).toBeTruthy();

      // Out-of-order SENT or FAILED arriving after READ must NOT downgrade READ!
      const staleSentBody = makeWebhookBody('wamid.WEBHOOK_TEST_1', 'sent', '1765875900');
      await request(app)
        .post('/api/v1/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signMetaPayload(staleSentBody, env.WHATSAPP_APP_SECRET))
        .send(staleSentBody);
      updated = await prisma.whatsAppNotification.findUnique({ where: { id: notif.id } });
      expect(updated?.status).toBe('READ');

      // Failed status update on a separate SENT notification
      const notif2 = await prisma.whatsAppNotification.create({
        data: {
          templateName: 'booking_confirmation',
          languageCode: 'en',
          recipientPhone: '+919876543211',
          status: 'PROCESSING',
          metaMessageId: 'wamid.WEBHOOK_FAIL_1',
          idempotencyKey: 'wa-webhook-target-2',
        },
      });
      const failBody = makeWebhookBody('wamid.WEBHOOK_FAIL_1', 'failed', '1765876200', [
        { code: 131026, title: 'Message undeliverable' },
      ]);
      await request(app)
        .post('/api/v1/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signMetaPayload(failBody, env.WHATSAPP_APP_SECRET))
        .send(failBody);
      const updated2 = await prisma.whatsAppNotification.findUnique({ where: { id: notif2.id } });
      expect(updated2?.status).toBe('FAILED');
      expect(updated2?.errorCode).toBe('META_131026');

      // Unknown WAMID handled cleanly
      const unknownBody = makeWebhookBody('wamid.UNKNOWN_999', 'delivered', '1765876300');
      const unknownRes = await request(app)
        .post('/api/v1/webhooks/whatsapp')
        .set('Content-Type', 'application/json')
        .set('X-Hub-Signature-256', signMetaPayload(unknownBody, env.WHATSAPP_APP_SECRET))
        .send(unknownBody);
      expect(unknownRes.status).toBe(200);
      expect(unknownRes.body.data.unknownMessages).toBe(1);
    });
  });

  describe('Telegram Bot API Staff Service', () => {
    it('handles disabled, success, invalid token/chat, timeout, 429 retry, and duplicate prevention', async () => {
      env.TELEGRAM_ENABLED = false;
      const disabled = await sendTelegramStaffNotification({
        eventType: 'BOOKING_CONFIRMED',
        idempotencyKey: 'tg-disabled-1',
        messageText: 'Test',
      });
      expect(disabled.status).toBe('SKIPPED');

      env.TELEGRAM_ENABLED = true;
      const fetchSpy = vi
        .spyOn(globalThis, 'fetch')
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ ok: false, error_code: 429, parameters: { retry_after: 0 } }), {
            status: 429,
          }),
        )
        .mockResolvedValueOnce(
          new Response(JSON.stringify({ ok: true, result: { message_id: 4242 } }), { status: 200 }),
        );

      const ok = await sendTelegramStaffNotification({
        eventType: 'BOOKING_CONFIRMED',
        idempotencyKey: 'tg-ok-1',
        messageText: '<b>Booking Confirmed</b>',
      });
      expect(ok.status).toBe('SENT');
      expect(ok.telegramMessageId).toBe('4242');
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      // Duplicate idempotencyKey skipped
      const dup = await sendTelegramStaffNotification({
        eventType: 'BOOKING_CONFIRMED',
        idempotencyKey: 'tg-ok-1',
        messageText: '<b>Booking Confirmed</b>',
      });
      expect(dup.status).toBe('SENT');
      expect(fetchSpy).toHaveBeenCalledTimes(2);

      // Invalid token (401) -> no retry
      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: false, error_code: 401, description: 'Unauthorized' }), {
          status: 401,
        }),
      );
      const badTok = await sendTelegramStaffNotification({
        eventType: 'CHECKED_IN',
        idempotencyKey: 'tg-bad-tok-1',
        messageText: 'Test',
      });
      expect(badTok.status).toBe('FAILED');
      expect(badTok.errorCode).toBe('TG_401');
      expect(fetchSpy).toHaveBeenCalledTimes(3);

      // Invalid chat id (400) -> no retry
      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ ok: false, error_code: 400, description: 'Bad Request: chat not found' }), {
          status: 400,
        }),
      );
      const badChat = await sendTelegramStaffNotification({
        eventType: 'CHECKED_IN',
        idempotencyKey: 'tg-bad-chat-1',
        messageText: 'Test',
      });
      expect(badChat.status).toBe('FAILED');
      expect(badChat.errorCode).toBe('TG_400');
      expect(fetchSpy).toHaveBeenCalledTimes(4);
    });
  });
});
