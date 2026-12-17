import { beforeAll, afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import request from 'supertest';
import { execSync } from 'child_process';
import path from 'path';

import { env } from '../../src/config/env';
import { createApp } from '../../src/app';
import { prisma } from '../../src/config/prisma';
import { processNotificationOutboxEvent } from '../../src/services/notifications/notificationDispatcher.service';
import { reconcilePendingOutboxAndReminders } from '../../src/services/notifications/notificationQueue.service';
import { ensureDefaultWhatsAppTemplates } from '../../src/services/notifications/whatsappTemplate.service';

const app = createApp();

let adminToken = '';
let receptionistToken = '';
let roomId = '';
let room2Id = '';
let guestId = '';

describe('Notifications Business Triggers, Outbox Recovery & Admin API E2E', () => {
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

    const adminRes = await request(app).post('/api/v1/auth/login').send({
      email: 'admin@homestay.local',
      password: 'Admin@12345',
    });
    adminToken = adminRes.body.data.accessToken;

    const recRes = await request(app).post('/api/v1/auth/login').send({
      email: 'reception@homestay.local',
      password: 'Staff@12345',
    });
    receptionistToken = recRes.body.data.accessToken;

    const roomsRes = await request(app)
      .get('/api/v1/rooms')
      .set('Authorization', `Bearer ${adminToken}`);
    roomId = roomsRes.body.data[0].id;
    room2Id = roomsRes.body.data[1].id;

    const guestRes = await request(app)
      .post('/api/v1/guests')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({
        fullName: 'Meera Kapoor',
        mobile: '9811122233',
        defaultCountryCode: 'IN',
        whatsappOptIn: true,
      });
    guestId = guestRes.body.data.id;
  });

  afterAll(async () => {
    vi.restoreAllMocks();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    vi.restoreAllMocks();
    env.WHATSAPP_ENABLED = true;
    env.WHATSAPP_PHONE_NUMBER_ID = '100200300400500';
    env.WHATSAPP_ACCESS_TOKEN = 'test_meta_access_token_xyz';
    env.WHATSAPP_APP_SECRET = 'test_meta_app_secret_123456';
    env.isWhatsAppConfigured = true;

    env.TELEGRAM_ENABLED = true;
    env.TELEGRAM_BOT_TOKEN = '123456:TEST_TELEGRAM_BOT_TOKEN';
    env.TELEGRAM_CHAT_ID = '-1001234567890';
    env.isTelegramConfigured = true;

    await prisma.propertySettings.updateMany({
      data: { whatsappNotificationsEnabled: true, telegramNotificationsEnabled: true },
    });
    await prisma.notificationTemplateConfig.updateMany({
      data: { isEnabled: true, isApproved: true },
    });
  });

  it('enforces RBAC and masks secrets in notification settings API', async () => {
    const recDenied = await request(app)
      .patch('/api/v1/notifications/settings')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ whatsappNotificationsEnabled: false });
    expect(recDenied.status).toBe(403);

    const settingsRes = await request(app)
      .get('/api/v1/notifications/settings')
      .set('Authorization', `Bearer ${adminToken}`);
    expect(settingsRes.status).toBe(200);
    const jsonStr = JSON.stringify(settingsRes.body);
    expect(jsonStr).not.toContain('test_meta_access_token_xyz');
    expect(jsonStr).not.toContain('test_meta_app_secret_123456');
    expect(jsonStr).not.toContain('TEST_TELEGRAM_BOT_TOKEN');
    expect(settingsRes.body.data.templates.length).toBe(5);
  });

  it('triggers booking confirmation on commit, skips on failed booking, and handles cancellation', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      const u = String(url);
      if (u.includes('graph.facebook.com')) {
        return new Response(JSON.stringify({ messages: [{ id: `wamid.${Math.random()}` }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: Math.floor(Math.random() * 10000) } }), { status: 200 });
    });

    const checkIn = new Date('2027-01-10T13:00:00Z');
    const checkOut = new Date('2027-01-12T11:00:00Z');

    const bRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({
        guestId,
        roomId,
        bookingType: 'NIGHTLY',
        source: 'PHONE',
        status: 'CONFIRMED',
        expectedCheckIn: checkIn.toISOString(),
        expectedCheckOut: checkOut.toISOString(),
      });
    expect(bRes.status).toBe(201);
    const bookingId = bRes.body.data.id;

    // Wait briefly for async immediate outbox dispatch or process directly if still pending
    const ev = await prisma.notificationEvent.findUnique({
      where: { idempotencyKey: `booking-confirmed:${bookingId}` },
    });
    expect(ev).toBeTruthy();
    await processNotificationOutboxEvent(ev!.id);

    const waCount = await prisma.whatsAppNotification.count({
      where: { bookingId, templateName: 'booking_confirmation', status: 'SENT' },
    });
    expect(waCount).toBe(1);

    const tgCount = await prisma.telegramNotification.count({
      where: { bookingId, eventType: 'BOOKING_CONFIRMED', status: 'SENT' },
    });
    expect(tgCount).toBe(1);

    // Failed overlapping booking must create 0 outbox events
    const beforeOutbox = await prisma.notificationEvent.count();
    const conflictRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({
        guestId,
        roomId,
        bookingType: 'NIGHTLY',
        expectedCheckIn: checkIn.toISOString(),
        expectedCheckOut: checkOut.toISOString(),
      });
    expect(conflictRes.status).toBe(409);
    const afterOutbox = await prisma.notificationEvent.count();
    expect(afterOutbox).toBe(beforeOutbox);

    // Cancel booking
    await request(app)
      .post(`/api/v1/bookings/${bookingId}/cancel`)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ status: 'CANCELLED', reason: 'Cancelled by guest' });

    // Cancelled booking cannot be checked in & creates 0 check-in notifications
    const ciFail = await request(app)
      .post('/api/v1/check-in')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ bookingId });
    expect(ciFail.status).toBe(409);
  });

  it('triggers payment receipt ONLY on SUCCESS payments (never PENDING or FAILED)', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('graph.facebook.com')) {
        return new Response(JSON.stringify({ messages: [{ id: `wamid.pay.${Math.random()}` }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: 99 } }), { status: 200 });
    });

    const bRes = await request(app)
      .post('/api/v1/bookings')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({
        guestId,
        roomId: room2Id,
        bookingType: 'NIGHTLY',
        status: 'CONFIRMED',
        expectedCheckIn: '2027-02-01T13:00:00Z',
        expectedCheckOut: '2027-02-03T11:00:00Z',
      });
    const bookingId = bRes.body.data.id;

    // Pending & Failed payments
    const pPend = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ bookingId, paymentType: 'PARTIAL', paymentMethod: 'UPI', status: 'PENDING', amount: 500 });
    const pFail = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ bookingId, paymentType: 'PARTIAL', paymentMethod: 'CARD', status: 'FAILED', amount: 500 });

    const pendEv = await prisma.notificationEvent.findUnique({
      where: { idempotencyKey: `payment-success:${pPend.body.data.id}` },
    });
    const failEv = await prisma.notificationEvent.findUnique({
      where: { idempotencyKey: `payment-success:${pFail.body.data.id}` },
    });
    expect(pendEv).toBeNull();
    expect(failEv).toBeNull();

    // Success payment -> exactly 1 receipt outbox + WhatsApp receipt
    const pOk = await request(app)
      .post('/api/v1/payments')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ bookingId, paymentType: 'PARTIAL', paymentMethod: 'UPI', status: 'SUCCESS', amount: 1000 });
    const okEv = await prisma.notificationEvent.findUnique({
      where: { idempotencyKey: `payment-success:${pOk.body.data.id}` },
    });
    expect(okEv).toBeTruthy();
    await processNotificationOutboxEvent(okEv!.id);

    const receiptRows = await prisma.whatsAppNotification.findMany({
      where: { paymentId: pOk.body.data.id, templateName: 'payment_receipt' },
    });
    expect(receiptRows.length).toBe(1);
    expect(receiptRows[0].status).toBe('SENT');
  });

  it('schedules 1h checkout reminder, reschedules on extension, cancels on early checkout, sends thank-you, and recovers via reconciliation', async () => {
    vi.spyOn(globalThis, 'fetch').mockImplementation(async (url) => {
      if (String(url).includes('graph.facebook.com')) {
        return new Response(JSON.stringify({ messages: [{ id: `wamid.stay.${Math.random()}` }] }), { status: 200 });
      }
      return new Response(JSON.stringify({ ok: true, result: { message_id: Math.floor(Math.random() * 10000) } }), { status: 200 });
    });

    const checkInTime = new Date(Date.now() - 10 * 60 * 1000);
    const initialCheckOut = new Date(Date.now() + 5 * 60 * 60 * 1000); // 5h from now

    const walkIn = await request(app)
      .post('/api/v1/check-in/walk-in')
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({
        guestId,
        roomId,
        bookingType: 'HOURLY',
        actualCheckInAt: checkInTime.toISOString(),
        expectedCheckOutAt: initialCheckOut.toISOString(),
      });
    expect(walkIn.status).toBe(201);
    const stayId = walkIn.body.data.id;

    // 1. Reminder scheduled exactly 1h before initialCheckOut
    const rem1 = await prisma.notificationEvent.findUnique({
      where: { idempotencyKey: `checkout-reminder:${stayId}:${initialCheckOut.getTime()}` },
    });
    expect(rem1).toBeTruthy();
    expect(rem1!.scheduledFor.getTime()).toBe(initialCheckOut.getTime() - 60 * 60 * 1000);

    // 2. Extend stay -> old reminder CANCELLED, new reminder scheduled 1h before extendedCheckOut
    const extendedCheckOut = new Date(Date.now() + 8 * 60 * 60 * 1000);
    const extRes = await request(app)
      .post(`/api/v1/stays/${stayId}/extend`)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ newExpectedCheckOutAt: extendedCheckOut.toISOString() });
    expect(extRes.status).toBe(200);

    const rem1After = await prisma.notificationEvent.findUnique({ where: { id: rem1!.id } });
    expect(rem1After?.status).toBe('CANCELLED');

    const rem2 = await prisma.notificationEvent.findUnique({
      where: { idempotencyKey: `checkout-reminder:${stayId}:${extendedCheckOut.getTime()}` },
    });
    expect(rem2).toBeTruthy();
    expect(rem2!.scheduledFor.getTime()).toBe(extendedCheckOut.getTime() - 60 * 60 * 1000);

    // 3. Recovery test: delete rem2 from PG to simulate missing scheduled job, run reconciliation -> recovered!
    await prisma.notificationEvent.delete({ where: { id: rem2!.id } });
    const recSummary = await reconcilePendingOutboxAndReminders();
    expect(recSummary.missingStayRemindersRecovered).toBeGreaterThanOrEqual(1);
    const remRecovered = await prisma.notificationEvent.findUnique({
      where: { idempotencyKey: `checkout-reminder:${stayId}:${extendedCheckOut.getTime()}` },
    });
    expect(remRecovered).toBeTruthy();

    // 4. Early checkout -> cancels scheduled reminder & creates CHECKED_OUT thank-you event
    const coRes = await request(app)
      .post(`/api/v1/checkout/${stayId}`)
      .set('Authorization', `Bearer ${receptionistToken}`)
      .send({ actualCheckOutAt: new Date().toISOString() });
    expect(coRes.status).toBe(201);

    const remCancelled = await prisma.notificationEvent.findUnique({
      where: { id: remRecovered!.id },
    });
    expect(remCancelled?.status).toBe('CANCELLED');

    // Concurrent processing of CHECKED_OUT event must only send 1 WhatsApp thank-you
    const coEv = await prisma.notificationEvent.findUnique({
      where: { idempotencyKey: `checked-out:${stayId}` },
    });
    expect(coEv).toBeTruthy();
    await Promise.all([
      processNotificationOutboxEvent(coEv!.id),
      processNotificationOutboxEvent(coEv!.id),
    ]);

    const tyCount = await prisma.whatsAppNotification.count({
      where: { stayId, templateName: 'checkout_thankyou', status: 'SENT' },
    });
    expect(tyCount).toBe(1);
  });
});
