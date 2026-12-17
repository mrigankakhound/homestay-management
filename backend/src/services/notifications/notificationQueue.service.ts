import { NotificationEventType, Prisma } from '@prisma/client';
import { Queue, Worker, Job } from 'bullmq';
import IORedis from 'ioredis';
import { env } from '../../config/env';
import { logger } from '../../config/logger';
import { prisma } from '../../config/prisma';
import { processNotificationOutboxEvent } from './notificationDispatcher.service';

export const OUTBOX_QUEUE_NAME = 'homestay-notification-outbox';
export const REMINDER_QUEUE_NAME = 'homestay-stay-reminders';

let redisConnection: IORedis | null = null;
let outboxWorkerConnection: IORedis | null = null;
let reminderWorkerConnection: IORedis | null = null;
let outboxQueue: Queue | null = null;
let reminderQueue: Queue | null = null;
let outboxWorker: Worker | null = null;
let reminderWorker: Worker | null = null;
let reconciliationTimer: NodeJS.Timeout | null = null;
let startWorkersPromise: Promise<void> | null = null;

function createRedisConnection(label: string, lazyConnect = true): IORedis {
  const conn = new IORedis(env.REDIS_URL, {
    maxRetriesPerRequest: null,
    enableReadyCheck: false,
    lazyConnect,
    retryStrategy: (times) => Math.min(times * 500, 10000),
  });
  conn.on('error', (err) => {
    logger.warn({ err: err.message, connection: label }, 'Redis connection error (BullMQ will recover when Redis is available)');
  });
  conn.on('reconnecting', () => {
    logger.info({ connection: label }, 'Redis reconnecting...');
  });
  conn.on('ready', () => {
    logger.info({ connection: label }, 'Redis connection ready');
  });
  return conn;
}

export async function enqueueOutboxEventInTx(
  tx: Prisma.TransactionClient,
  params: {
    eventType: NotificationEventType;
    aggregateType: 'Booking' | 'Stay' | 'Payment' | 'System';
    aggregateId: string;
    payload?: Record<string, unknown>;
    scheduledFor?: Date;
    idempotencyKey: string;
  },
) {
  const existing = await tx.notificationEvent.findUnique({
    where: { idempotencyKey: params.idempotencyKey },
  });
  if (existing) {
    return existing;
  }

  return tx.notificationEvent.create({
    data: {
      eventType: params.eventType,
      aggregateType: params.aggregateType,
      aggregateId: params.aggregateId,
      payload: (params.payload || {}) as Prisma.InputJsonValue,
      status: 'PENDING',
      scheduledFor: params.scheduledFor || new Date(),
      idempotencyKey: params.idempotencyKey,
    },
  });
}

export async function cancelStayReminderEventsInTx(
  tx: Prisma.TransactionClient,
  stayId: string,
  reason: string,
): Promise<string[]> {
  const pendingEvents = await tx.notificationEvent.findMany({
    where: {
      aggregateType: 'Stay',
      aggregateId: stayId,
      eventType: {
        in: ['CHECKOUT_REMINDER', 'UPCOMING_CHECKOUT_ALERT', 'OVERDUE_CHECKOUT_ALERT'],
      },
      status: { in: ['PENDING', 'SCHEDULED'] },
    },
    select: { id: true, bullJobId: true },
  });

  if (pendingEvents.length > 0) {
    await tx.notificationEvent.updateMany({
      where: { id: { in: pendingEvents.map((e) => e.id) } },
      data: {
        status: 'CANCELLED',
        errorMessage: reason,
      },
    });
  }

  return pendingEvents.map((e) => e.bullJobId).filter((id): id is string => Boolean(id));
}

export async function scheduleStayReminderEventsInTx(
  tx: Prisma.TransactionClient,
  stayId: string,
  expectedCheckOutAt: Date,
): Promise<{ createdEvents: Array<{ id: string; scheduledFor: Date; idempotencyKey: string }>; cancelledBullJobIds: string[] }> {
  const cancelledBullJobIds = await cancelStayReminderEventsInTx(
    tx,
    stayId,
    'Rescheduled due to new checkout time',
  );

  const now = new Date();
  const createdEvents: Array<{ id: string; scheduledFor: Date; idempotencyKey: string }> = [];
  const checkoutTs = expectedCheckOutAt.getTime();

  // 1. Guest WhatsApp Checkout Reminder: exactly 1 hour before expected checkout
  const guestReminderAt = new Date(checkoutTs - 60 * 60 * 1000);
  if (guestReminderAt > now) {
    const ev = await enqueueOutboxEventInTx(tx, {
      eventType: 'CHECKOUT_REMINDER',
      aggregateType: 'Stay',
      aggregateId: stayId,
      scheduledFor: guestReminderAt,
      payload: { expectedCheckOutAt: expectedCheckOutAt.toISOString() },
      idempotencyKey: `checkout-reminder:${stayId}:${checkoutTs}`,
    });
    createdEvents.push(ev);
  }

  // 2. Staff Telegram Upcoming Checkout Alert: 30 min before expected checkout
  const staffUpcomingAt = new Date(checkoutTs - 30 * 60 * 1000);
  if (staffUpcomingAt > now) {
    const ev = await enqueueOutboxEventInTx(tx, {
      eventType: 'UPCOMING_CHECKOUT_ALERT',
      aggregateType: 'Stay',
      aggregateId: stayId,
      scheduledFor: staffUpcomingAt,
      payload: { expectedCheckOutAt: expectedCheckOutAt.toISOString() },
      idempotencyKey: `upcoming-checkout-alert:${stayId}:${checkoutTs}`,
    });
    createdEvents.push(ev);
  }

  // 3. Staff Telegram Overdue Checkout Alert: 15 min after expected checkout
  const staffOverdueAt = new Date(checkoutTs + 15 * 60 * 1000);
  if (staffOverdueAt > now) {
    const ev = await enqueueOutboxEventInTx(tx, {
      eventType: 'OVERDUE_CHECKOUT_ALERT',
      aggregateType: 'Stay',
      aggregateId: stayId,
      scheduledFor: staffOverdueAt,
      payload: { expectedCheckOutAt: expectedCheckOutAt.toISOString() },
      idempotencyKey: `overdue-checkout-alert:${stayId}:${checkoutTs}`,
    });
    createdEvents.push(ev);
  }

  return { createdEvents, cancelledBullJobIds };
}

export async function removeScheduledBullJobs(jobIds: string[]): Promise<void> {
  if (!reminderQueue || jobIds.length === 0) return;
  for (const jobId of jobIds) {
    try {
      const job = await reminderQueue.getJob(jobId);
      if (job) {
        await job.remove();
      }
    } catch (err) {
      logger.warn({ err, jobId }, 'Failed to remove cancelled BullMQ reminder job');
    }
  }
}

export async function scheduleOrDispatchEvent(eventId: string): Promise<void> {
  const event = await prisma.notificationEvent.findUnique({ where: { id: eventId } });
  if (!event || event.status === 'PROCESSED' || event.status === 'CANCELLED') {
    return;
  }

  const delayMs = Math.max(0, event.scheduledFor.getTime() - Date.now());
  const isDelayedReminder =
    event.eventType === 'CHECKOUT_REMINDER' ||
    event.eventType === 'UPCOMING_CHECKOUT_ALERT' ||
    event.eventType === 'OVERDUE_CHECKOUT_ALERT';

  if (env.REDIS_ENABLED && outboxQueue && reminderQueue) {
    try {
      const targetQueue = isDelayedReminder ? reminderQueue : outboxQueue;
      const stableJobId = event.idempotencyKey.replace(/:/g, '_');

      const existingJob = await targetQueue.getJob(stableJobId);
      if (!existingJob) {
        await targetQueue.add(
          event.eventType,
          { outboxEventId: event.id },
          {
            jobId: stableJobId,
            delay: delayMs,
            attempts: 3,
            backoff: { type: 'exponential', delay: 2000 },
            removeOnComplete: 500,
            removeOnFail: 500,
          },
        );
      }

      await prisma.notificationEvent.update({
        where: { id: event.id },
        data: { status: 'SCHEDULED', bullJobId: stableJobId },
      });
      return;
    } catch (err) {
      logger.warn({ err, eventId: event.id }, 'BullMQ enqueue failed; falling back to PostgreSQL outbox');
    }
  }

  // When Redis is disabled/unavailable and event is due immediately (not delayed future reminder), dispatch asynchronously
  if (!isDelayedReminder && delayMs === 0) {
    setImmediate(() => {
      processNotificationOutboxEvent(event.id).catch((err) => {
        logger.error({ err, eventId: event.id }, 'Async outbox dispatch failed');
      });
    });
  }
}

export async function dispatchEventsAfterCommit(eventIds: string[]): Promise<void> {
  for (const id of eventIds) {
    await scheduleOrDispatchEvent(id);
  }
}

/**
 * Reconciles PostgreSQL outbox and active stays with BullMQ/Redis.
 * Recovers missed delayed jobs after Redis/server restarts and ensures due outbox events execute.
 */
export async function reconcilePendingOutboxAndReminders(): Promise<{
  requeued: number;
  executedDirectly: number;
  missingStayRemindersRecovered: number;
}> {
  let requeued = 0;
  let executedDirectly = 0;
  let missingStayRemindersRecovered = 0;
  const now = new Date();

  // 1. Recover any active stays that lack a future CHECKOUT_REMINDER in PostgreSQL
  const activeStays = await prisma.stay.findMany({
    where: {
      status: 'ACTIVE',
      expectedCheckOutAt: { gt: new Date(now.getTime() + 60 * 60 * 1000) },
    },
    select: { id: true, expectedCheckOutAt: true },
  });

  for (const stay of activeStays) {
    const key = `checkout-reminder:${stay.id}:${stay.expectedCheckOutAt.getTime()}`;
    const existingReminder = await prisma.notificationEvent.findUnique({
      where: { idempotencyKey: key },
    });
    if (!existingReminder) {
      await prisma.$transaction(async (tx) => {
        await scheduleStayReminderEventsInTx(tx, stay.id, stay.expectedCheckOutAt);
      });
      missingStayRemindersRecovered += 1;
    }
  }

  // 2. Re-enqueue PENDING or SCHEDULED events missing from Redis, or execute overdue immediate events
  const openEvents = await prisma.notificationEvent.findMany({
    where: {
      status: { in: ['PENDING', 'SCHEDULED'] },
    },
    orderBy: { scheduledFor: 'asc' },
    take: 200,
  });

  for (const ev of openEvents) {
    if (env.REDIS_ENABLED && outboxQueue && reminderQueue) {
      const isDelayed =
        ev.eventType === 'CHECKOUT_REMINDER' ||
        ev.eventType === 'UPCOMING_CHECKOUT_ALERT' ||
        ev.eventType === 'OVERDUE_CHECKOUT_ALERT';
      const targetQueue = isDelayed ? reminderQueue : outboxQueue;
      const stableJobId = ev.bullJobId || ev.idempotencyKey.replace(/:/g, '_');

      try {
        const job = await targetQueue.getJob(stableJobId);
        if (!job) {
          await scheduleOrDispatchEvent(ev.id);
          requeued += 1;
        }
      } catch {
        // Redis temporarily unavailable; execute due events directly from PG
        if (ev.scheduledFor <= now) {
          await processNotificationOutboxEvent(ev.id).catch(() => {});
          executedDirectly += 1;
        }
      }
    } else if (ev.scheduledFor <= now) {
      await processNotificationOutboxEvent(ev.id).catch(() => {});
      executedDirectly += 1;
    }
  }

  return { requeued, executedDirectly, missingStayRemindersRecovered };
}

export async function startNotificationWorkers(): Promise<void> {
  if (outboxQueue || reminderQueue || outboxWorker || reminderWorker) {
    return;
  }
  if (startWorkersPromise) {
    return startWorkersPromise;
  }

  startWorkersPromise = (async () => {
    if (env.REDIS_ENABLED) {
      try {
        redisConnection = createRedisConnection('queue-main', true);
        await redisConnection.connect();

        outboxQueue = new Queue(OUTBOX_QUEUE_NAME, { connection: redisConnection });
        reminderQueue = new Queue(REMINDER_QUEUE_NAME, { connection: redisConnection });
        outboxQueue.on('error', (err) => {
          logger.warn({ err: err.message, queue: OUTBOX_QUEUE_NAME }, 'BullMQ queue error');
        });
        reminderQueue.on('error', (err) => {
          logger.warn({ err: err.message, queue: REMINDER_QUEUE_NAME }, 'BullMQ queue error');
        });

        if (env.NOTIFICATION_WORKER_ENABLED) {
          const handleJob = async (job: Job<{ outboxEventId: string }>) => {
            if (job.data?.outboxEventId) {
              await processNotificationOutboxEvent(job.data.outboxEventId);
            }
          };

          outboxWorkerConnection = createRedisConnection('worker-outbox', false);
          reminderWorkerConnection = createRedisConnection('worker-reminder', false);

          outboxWorker = new Worker(OUTBOX_QUEUE_NAME, handleJob, {
            connection: outboxWorkerConnection,
            concurrency: 5,
          });

          reminderWorker = new Worker(REMINDER_QUEUE_NAME, handleJob, {
            connection: reminderWorkerConnection,
            concurrency: 5,
          });

          outboxWorker.on('failed', (job, err) => {
            logger.error({ jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message }, 'Outbox worker job failed');
          });
          outboxWorker.on('error', (err) => {
            logger.warn({ err: err.message, worker: OUTBOX_QUEUE_NAME }, 'Outbox worker error');
          });

          reminderWorker.on('failed', (job, err) => {
            logger.error({ jobId: job?.id, attemptsMade: job?.attemptsMade, err: err.message }, 'Reminder worker job failed');
          });
          reminderWorker.on('error', (err) => {
            logger.warn({ err: err.message, worker: REMINDER_QUEUE_NAME }, 'Reminder worker error');
          });
        }

        logger.info(
          { workerEnabled: env.NOTIFICATION_WORKER_ENABLED },
          'BullMQ notification queues and workers initialized',
        );
      } catch (err) {
        logger.warn({ err }, 'Could not connect to Redis; running with PostgreSQL outbox reconciliation');
        await stopNotificationWorkers();
      }
    }

    if (env.NOTIFICATION_WORKER_ENABLED && env.NODE_ENV !== 'test') {
      await reconcilePendingOutboxAndReminders().catch((err) => {
        logger.warn({ err }, 'Initial outbox reconciliation failed');
      });

      if (!reconciliationTimer) {
        reconciliationTimer = setInterval(() => {
          reconcilePendingOutboxAndReminders().catch((err) => {
            logger.warn({ err }, 'Periodic outbox reconciliation failed');
          });
        }, env.OUTBOX_RECONCILE_INTERVAL_MS);
      }
    }
  })().finally(() => {
    startWorkersPromise = null;
  });

  return startWorkersPromise;
}

export async function stopNotificationWorkers(): Promise<void> {
  if (reconciliationTimer) {
    clearInterval(reconciliationTimer);
    reconciliationTimer = null;
  }
  await Promise.allSettled([
    outboxWorker?.close(),
    reminderWorker?.close(),
  ]);
  await Promise.allSettled([
    outboxQueue?.close(),
    reminderQueue?.close(),
  ]);
  await Promise.allSettled([
    outboxWorkerConnection?.quit(),
    reminderWorkerConnection?.quit(),
    redisConnection?.quit(),
  ]);
  outboxWorker = null;
  reminderWorker = null;
  outboxQueue = null;
  reminderQueue = null;
  outboxWorkerConnection = null;
  reminderWorkerConnection = null;
  redisConnection = null;
}

export function getQueueStatusSnapshot() {
  return {
    redisEnabled: env.REDIS_ENABLED,
    redisConnected: redisConnection?.status === 'ready',
    workerRunning: Boolean(
      (outboxWorker?.isRunning() ?? false) && (reminderWorker?.isRunning() ?? false),
    ),
  };
}
