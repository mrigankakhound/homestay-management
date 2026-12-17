import { createApp } from './app';
import { env } from './config/env';
import { logger } from './config/logger';
import { prisma } from './config/prisma';
import {
  startNotificationWorkers,
  stopNotificationWorkers,
} from './services/notifications/notificationQueue.service';

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info({ port: env.PORT, env: env.NODE_ENV }, 'Homestay Management API server listening');
  startNotificationWorkers().catch((err) => {
    logger.error({ err }, 'Failed to start notification workers');
  });
});

let shuttingDown = false;
async function shutdown(signal: string) {
  if (shuttingDown) return;
  shuttingDown = true;
  logger.info({ signal }, 'Shutting down gracefully...');
  const forceTimer = setTimeout(async () => {
    await prisma.$disconnect().catch(() => {});
    process.exit(1);
  }, 10000);
  forceTimer.unref();

  await stopNotificationWorkers();
  server.closeIdleConnections?.();
  server.close(async () => {
    clearTimeout(forceTimer);
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));

