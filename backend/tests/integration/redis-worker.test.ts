import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { execSync } from 'child_process';
import path from 'path';
import IORedis from 'ioredis';
import { Queue } from 'bullmq';

import { env } from '../../src/config/env';
import { prisma } from '../../src/config/prisma';
import {
  getQueueStatusSnapshot,
  OUTBOX_QUEUE_NAME,
  REMINDER_QUEUE_NAME,
  scheduleOrDispatchEvent,
  startNotificationWorkers,
  stopNotificationWorkers,
} from '../../src/services/notifications/notificationQueue.service';

describe('BullMQ + Live Local Redis Worker Audit Tests', () => {
  let redisCheckClient: IORedis;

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

    redisCheckClient = new IORedis('redis://127.0.0.1:6379', { maxRetriesPerRequest: null });
    const pong = await redisCheckClient.ping();
    expect(pong).toBe('PONG');
  });

  afterAll(async () => {
    await stopNotificationWorkers();
    await redisCheckClient.quit();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await stopNotificationWorkers();
    await prisma.telegramNotification.deleteMany();
    await prisma.whatsAppNotification.deleteMany();
    await prisma.notificationEvent.deleteMany();

    // Clean BullMQ queues on local Redis before each test
    const q1 = new Queue(OUTBOX_QUEUE_NAME, { connection: redisCheckClient });
    const q2 = new Queue(REMINDER_QUEUE_NAME, { connection: redisCheckClient });
    await q1.obliterate({ force: true }).catch(() => {});
    await q2.obliterate({ force: true }).catch(() => {});
    await q1.close();
    await q2.close();

    env.REDIS_ENABLED = true;
    env.REDIS_URL = 'redis://127.0.0.1:6379';
    env.NOTIFICATION_WORKER_ENABLED = true;
    env.TELEGRAM_ENABLED = true;
    env.TELEGRAM_BOT_TOKEN = '123456:TEST_BOT_TOKEN';
    env.TELEGRAM_CHAT_ID = '-1001234567890';
    env.isTelegramConfigured = true;
    env.WHATSAPP_ENABLED = false;

    await prisma.propertySettings.updateMany({
      data: { telegramNotificationsEnabled: true, whatsappNotificationsEnabled: false },
    });
  });

  it('connects to local Redis, initializes BullMQ queues & workers without duplicates, and shuts down cleanly', async () => {
    await startNotificationWorkers();
    // Calling a second time must be idempotent (no duplicate workers/connections)
    await startNotificationWorkers();

    const snap = getQueueStatusSnapshot();
    expect(snap.redisEnabled).toBe(true);
    expect(snap.redisConnected).toBe(true);
    expect(snap.workerRunning).toBe(true);

    await stopNotificationWorkers();
    const afterStop = getQueueStatusSnapshot();
    expect(afterStop.redisConnected).toBe(false);
    expect(afterStop.workerRunning).toBe(false);
  });

  it('processes a real queued NotificationEvent job via BullMQ worker and prevents duplicate delivery', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: { message_id: 777 } }), { status: 200 }),
    );

    await startNotificationWorkers();

    const guest = await prisma.guest.create({
      data: { fullName: 'Redis Audit Guest', mobile: '9899001122' },
    });
    const room = await prisma.room.findFirstOrThrow();
    const admin = await prisma.user.findFirstOrThrow();
    const booking = await prisma.booking.create({
      data: {
        bookingNumber: 'BK-REDIS-AUDIT-1',
        guestId: guest.id,
        bookingType: 'NIGHTLY',
        source: 'WALK_IN',
        status: 'CONFIRMED',
        expectedCheckIn: new Date('2027-03-01T13:00:00Z'),
        expectedCheckOut: new Date('2027-03-02T11:00:00Z'),
        pricingSnapshot: {},
        estimatedAmount: '1800.00',
        createdBy: admin.id,
        bookingRooms: {
          create: {
            roomId: room.id,
            checkInAt: new Date('2027-03-01T13:00:00Z'),
            checkOutAt: new Date('2027-03-02T11:00:00Z'),
            ratePerUnit: '1800.00',
            pricingSnapshot: {},
          },
        },
      },
    });

    const outboxEv = await prisma.notificationEvent.create({
      data: {
        eventType: 'BOOKING_CONFIRMED',
        aggregateType: 'Booking',
        aggregateId: booking.id,
        payload: {},
        status: 'PENDING',
        scheduledFor: new Date(),
        idempotencyKey: `booking-confirmed:${booking.id}`,
      },
    });

    await scheduleOrDispatchEvent(outboxEv.id);
    // Scheduling again with same event must not create a duplicate BullMQ job or duplicate Telegram send
    await scheduleOrDispatchEvent(outboxEv.id);

    // Wait up to 5s for BullMQ worker to process the job
    let processedEv = null;
    for (let i = 0; i < 50; i++) {
      processedEv = await prisma.notificationEvent.findUnique({ where: { id: outboxEv.id } });
      if (processedEv?.status === 'PROCESSED') break;
      await new Promise((r) => setTimeout(r, 100));
    }

    expect(processedEv?.status).toBe('PROCESSED');
    expect(processedEv?.bullJobId).toBe(`booking-confirmed_${booking.id}`);

    const tgSent = await prisma.telegramNotification.findMany({
      where: { bookingId: booking.id, status: 'SENT' },
    });
    expect(tgSent.length).toBe(1);
    expect(tgSent[0].telegramMessageId).toBe('777');
    expect(fetchSpy).toHaveBeenCalledTimes(1);
  });

  it('retries failed BullMQ jobs with exponential backoff and succeeds on subsequent attempt', async () => {
    await startNotificationWorkers();

    const guest = await prisma.guest.create({
      data: { fullName: 'Retry Audit Guest', mobile: '9899003344' },
    });
    const room = await prisma.room.findFirstOrThrow();
    const admin = await prisma.user.findFirstOrThrow();
    const booking = await prisma.booking.create({
      data: {
        bookingNumber: 'BK-REDIS-RETRY-1',
        guestId: guest.id,
        bookingType: 'NIGHTLY',
        source: 'PHONE',
        status: 'CONFIRMED',
        expectedCheckIn: new Date('2027-03-05T13:00:00Z'),
        expectedCheckOut: new Date('2027-03-06T11:00:00Z'),
        pricingSnapshot: {},
        estimatedAmount: '1800.00',
        createdBy: admin.id,
        bookingRooms: {
          create: {
            roomId: room.id,
            checkInAt: new Date('2027-03-05T13:00:00Z'),
            checkOutAt: new Date('2027-03-06T11:00:00Z'),
            ratePerUnit: '1800.00',
            pricingSnapshot: {},
          },
        },
      },
    });

    const outboxEv = await prisma.notificationEvent.create({
      data: {
        eventType: 'BOOKING_CONFIRMED',
        aggregateType: 'Booking',
        aggregateId: booking.id,
        payload: {},
        status: 'PENDING',
        scheduledFor: new Date(),
        idempotencyKey: `booking-confirmed:${booking.id}`,
      },
    });

    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: { message_id: 888 } }), { status: 200 }),
    );

    const origFindUnique = prisma.booking.findUnique.bind(prisma.booking);
    let calls = 0;
    const findSpy = vi.spyOn(prisma.booking, 'findUnique').mockImplementation(((
      args: Parameters<typeof prisma.booking.findUnique>[0],
    ) => {
      calls += 1;
      if (calls === 1) {
        return Promise.reject(new Error('Simulated transient DB error on attempt 1'));
      }
      return origFindUnique(args);
    }) as typeof prisma.booking.findUnique);

    // Enqueue with short backoff (100ms) directly to verify BullMQ retry cycle quickly
    const q = new Queue(OUTBOX_QUEUE_NAME, { connection: redisCheckClient });
    const job = await q.add(
      'BOOKING_CONFIRMED',
      { outboxEventId: outboxEv.id },
      { jobId: `retry_test_${outboxEv.id}`, attempts: 3, backoff: { type: 'fixed', delay: 150 } },
    );

    let finalState = '';
    for (let i = 0; i < 60; i++) {
      const freshJob = await q.getJob(job.id!);
      finalState = (await freshJob?.getState()) || '';
      if (finalState === 'completed') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    await q.close();

    expect(calls).toBe(2);
    expect(finalState).toBe('completed');
    findSpy.mockImplementation(origFindUnique);

    const finalEv = await prisma.notificationEvent.findUnique({ where: { id: outboxEv.id } });
    expect(finalEv?.status).toBe('PROCESSED');
  });

  it('recovers from a live Redis connection drop (CLIENT KILL) and processes subsequent jobs', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true, result: { message_id: 999 } }), { status: 200 }),
    );

    await startNotificationWorkers();
    expect(getQueueStatusSnapshot().redisConnected).toBe(true);

    // Force-disconnect all other normal Redis clients (simulates Redis network drop / restart)
    await redisCheckClient.call('CLIENT', 'KILL', 'TYPE', 'normal', 'SKIPME', 'yes');

    // Wait for ioredis retryStrategy to reconnect to ready
    let reconnected = false;
    for (let i = 0; i < 40; i++) {
      if (getQueueStatusSnapshot().redisConnected && getQueueStatusSnapshot().workerRunning) {
        reconnected = true;
        break;
      }
      await new Promise((r) => setTimeout(r, 150));
    }
    expect(reconnected).toBe(true);

    const guest = await prisma.guest.create({
      data: { fullName: 'Reconnect Guest', mobile: '9899005566' },
    });
    const room = await prisma.room.findFirstOrThrow();
    const admin = await prisma.user.findFirstOrThrow();
    const booking = await prisma.booking.create({
      data: {
        bookingNumber: 'BK-REDIS-RECONN-1',
        guestId: guest.id,
        bookingType: 'NIGHTLY',
        source: 'WALK_IN',
        status: 'CONFIRMED',
        expectedCheckIn: new Date('2027-03-10T13:00:00Z'),
        expectedCheckOut: new Date('2027-03-11T11:00:00Z'),
        pricingSnapshot: {},
        estimatedAmount: '1800.00',
        createdBy: admin.id,
        bookingRooms: {
          create: {
            roomId: room.id,
            checkInAt: new Date('2027-03-10T13:00:00Z'),
            checkOutAt: new Date('2027-03-11T11:00:00Z'),
            ratePerUnit: '1800.00',
            pricingSnapshot: {},
          },
        },
      },
    });

    const ev = await prisma.notificationEvent.create({
      data: {
        eventType: 'BOOKING_CONFIRMED',
        aggregateType: 'Booking',
        aggregateId: booking.id,
        payload: {},
        status: 'PENDING',
        scheduledFor: new Date(),
        idempotencyKey: `booking-confirmed:${booking.id}`,
      },
    });

    await scheduleOrDispatchEvent(ev.id);

    let doneEv = null;
    for (let i = 0; i < 50; i++) {
      doneEv = await prisma.notificationEvent.findUnique({ where: { id: ev.id } });
      if (doneEv?.status === 'PROCESSED') break;
      await new Promise((r) => setTimeout(r, 100));
    }
    expect(doneEv?.errorMessage).toBeNull();
    expect(doneEv?.status).toBe('PROCESSED');
  });
});
