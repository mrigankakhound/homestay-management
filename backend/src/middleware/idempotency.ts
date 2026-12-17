import { NextFunction, Request, Response } from 'express';
import { prisma } from '../config/prisma';

/**
 * Idempotency-Key protection for sensitive financial and checkout POST operations.
 * If an Idempotency-Key header is sent and was already completed for this user & route,
 * returns the cached response instead of re-executing.
 */
export function idempotencyGuard(ttlHours = 24) {
  return async (req: Request, res: Response, next: NextFunction) => {
    const rawKey = req.header('Idempotency-Key') || req.header('idempotency-key');
    if (!rawKey || !req.user) {
      return next();
    }

    const key = `${req.user.id}:${req.baseUrl}${req.path}:${rawKey.trim()}`;
    try {
      const existing = await prisma.idempotencyKey.findUnique({
        where: { key },
      });

      if (existing && existing.expiresAt > new Date()) {
        return res.status(existing.statusCode).json(existing.responseBody);
      }

      const originalJson = res.json.bind(res);
      res.json = ((body: unknown) => {
        if (res.statusCode >= 200 && res.statusCode < 300 && req.user) {
          const expiresAt = new Date(Date.now() + ttlHours * 60 * 60 * 1000);
          prisma.idempotencyKey
            .upsert({
              where: { key },
              update: {
                statusCode: res.statusCode,
                responseBody: body as object,
                expiresAt,
              },
              create: {
                key,
                route: `${req.method} ${req.baseUrl}${req.path}`,
                userId: req.user.id,
                statusCode: res.statusCode,
                responseBody: body as object,
                expiresAt,
              },
            })
            .catch(() => {
              // Non-fatal if cache write fails
            });
        }
        return originalJson(body);
      }) as Response['json'];

      return next();
    } catch (err) {
      return next(err);
    }
  };
}

