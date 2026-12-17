import path from 'path';
import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import pinoHttp from 'pino-http';
import { env } from './config/env';
import { logger } from './config/logger';
import { prisma } from './config/prisma';
import { authenticate, requirePermission } from './middleware/auth';
import { errorHandler, notFoundHandler } from './middleware/errorHandler';
import { PERMISSIONS } from './utils/permissions';

import authRoutes from './routes/auth.routes';
import usersRoutes from './routes/users.routes';
import propertiesRoutes from './routes/properties.routes';
import settingsRoutes from './routes/settings.routes';
import roomTypesRoutes from './routes/room-types.routes';
import roomsRoutes from './routes/rooms.routes';
import ratePlansRoutes from './routes/rate-plans.routes';
import guestsRoutes from './routes/guests.routes';
import availabilityRoutes from './routes/availability.routes';
import bookingsRoutes from './routes/bookings.routes';
import { checkInRouter, checkoutRouter, chargesRouter, staysRouter } from './routes/stays.routes';
import { paymentsRouter, refundsRouter } from './routes/payments.routes';
import invoicesRoutes from './routes/invoices.routes';
import expensesRoutes from './routes/expenses.routes';
import { dashboardRouter, reportsRouter } from './routes/reports.routes';
import auditRoutes from './routes/audit.routes';
import webhooksRoutes from './routes/webhooks.routes';
import notificationsRoutes from './routes/notifications.routes';

export function createApp() {
  const app = express();

  app.set('trust proxy', 1);

  app.use(
    helmet({
      crossOriginResourcePolicy: { policy: 'cross-origin' },
    }),
  );

  app.use(
    cors({
      origin: (origin, callback) => {
        if (!origin || env.corsOriginList.includes(origin)) {
          callback(null, true);
        } else {
          callback(new Error('Not allowed by CORS'));
        }
      },
      credentials: true,
    }),
  );

  app.use(cookieParser());
  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    }),
  );
  app.use(express.urlencoded({ extended: true, limit: '2mb' }));

  if (env.NODE_ENV !== 'test') {
    app.use(pinoHttp({ logger }));
  }

  const apiLimiter = rateLimit({
    windowMs: env.RATE_LIMIT_WINDOW_MS,
    max: env.RATE_LIMIT_MAX,
    standardHeaders: true,
    legacyHeaders: false,
    skip: () => env.NODE_ENV === 'test',
    message: {
      success: false,
      error: { code: 'RATE_LIMITED', message: 'Too many requests, please slow down.' },
    },
  });

  app.use('/api/v1', apiLimiter);

  // Public health check (verifies API + PostgreSQL readiness)
  app.get('/api/v1/health', async (_req, res) => {
    try {
      await prisma.$queryRaw`SELECT 1`;
      return res.json({
        success: true,
        status: 'ok',
        database: 'connected',
        timestamp: new Date().toISOString(),
      });
    } catch {
      return res.status(503).json({
        success: false,
        status: 'degraded',
        database: 'disconnected',
        timestamp: new Date().toISOString(),
      });
    }
  });

  // Static uploads: logos public, receipts authenticated
  const uploadRoot = path.resolve(process.cwd(), env.UPLOAD_DIR);
  app.use('/uploads/logos', express.static(path.join(uploadRoot, 'logos')));
  app.use(
    '/uploads/receipts',
    authenticate,
    requirePermission(PERMISSIONS.EXPENSES_READ),
    express.static(path.join(uploadRoot, 'receipts')),
  );

  // API v1 Modules
  app.use('/api/v1/auth', authRoutes);
  app.use('/api/v1/users', usersRoutes);
  app.use('/api/v1/dashboard', dashboardRouter);
  app.use('/api/v1/properties', propertiesRoutes);
  app.use('/api/v1/room-types', roomTypesRoutes);
  app.use('/api/v1/rooms', roomsRoutes);
  app.use('/api/v1/rate-plans', ratePlansRoutes);
  app.use('/api/v1/guests', guestsRoutes);
  app.use('/api/v1/availability', availabilityRoutes);
  app.use('/api/v1/bookings', bookingsRoutes);
  app.use('/api/v1/check-in', checkInRouter);
  app.use('/api/v1/stays', staysRouter);
  app.use('/api/v1/charges', chargesRouter);
  app.use('/api/v1/checkout', checkoutRouter);
  app.use('/api/v1/payments', paymentsRouter);
  app.use('/api/v1/refunds', refundsRouter);
  app.use('/api/v1/invoices', invoicesRoutes);
  app.use('/api/v1/expenses', expensesRoutes);
  app.use('/api/v1/reports', reportsRouter);
  app.use('/api/v1/settings', settingsRoutes);
  app.use('/api/v1/audit-logs', auditRoutes);
  app.use('/api/v1/webhooks', webhooksRoutes);
  app.use('/api/v1/notifications', notificationsRoutes);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

