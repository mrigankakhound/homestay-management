import { NextFunction, Request, Response } from 'express';
import { Prisma } from '@prisma/client';
import { ZodError } from 'zod';
import multer from 'multer';
import { AppError } from '../utils/errors';
import { env } from '../config/env';
import { logger } from '../config/logger';

export function notFoundHandler(req: Request, res: Response) {
  res.status(404).json({
    success: false,
    error: {
      code: 'ROUTE_NOT_FOUND',
      message: `Route ${req.method} ${req.originalUrl} not found`,
    },
  });
}

export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof AppError) {
    return res.status(err.statusCode).json({
      success: false,
      error: {
        code: err.code,
        message: err.message,
        ...(err.details ? { details: err.details } : {}),
      },
    });
  }

  if (err instanceof ZodError) {
    return res.status(422).json({
      success: false,
      error: {
        code: 'VALIDATION_ERROR',
        message: 'Invalid request data',
        details: err.flatten(),
      },
    });
  }

  if (err instanceof multer.MulterError) {
    return res.status(400).json({
      success: false,
      error: {
        code: 'FILE_UPLOAD_ERROR',
        message: err.message,
      },
    });
  }

  if (err instanceof Prisma.PrismaClientKnownRequestError) {
    if (err.code === 'P2002') {
      return res.status(409).json({
        success: false,
        error: {
          code: 'DUPLICATE_RECORD',
          message: 'A record with this unique value already exists',
        },
      });
    }
    if (err.code === 'P2025') {
      return res.status(404).json({
        success: false,
        error: {
          code: 'NOT_FOUND',
          message: 'Requested record was not found',
        },
      });
    }
    if (err.code === 'P2003') {
      return res.status(409).json({
        success: false,
        error: {
          code: 'REFERENCE_CONSTRAINT',
          message: 'Record cannot be modified or deleted because it is referenced by other records',
        },
      });
    }
    if (err.code === 'P2004' || err.code === 'P2010') {
      const msg = String(err.message || '');
      if (msg.includes('23P01') || msg.includes('exclusion') || msg.includes('no_overlap')) {
        return res.status(409).json({
          success: false,
          error: {
            code: 'ROOM_CONFLICT',
            message: 'The selected room is already booked or blocked for the requested time range',
          },
        });
      }
    }
  }

  // Handle raw PostgreSQL exclusion violation surfaced via driver/Prisma
  const anyErr = err as { code?: string; message?: string };
  if (
    anyErr?.code === '23P01' ||
    (typeof anyErr?.message === 'string' &&
      (anyErr.message.includes('booking_rooms_no_overlap') ||
        anyErr.message.includes('stays_one_active_per_room') ||
        anyErr.message.includes('room_blocks_no_overlap') ||
        anyErr.message.includes('23P01')))
  ) {
    return res.status(409).json({
      success: false,
      error: {
        code: 'ROOM_CONFLICT',
        message: 'Room is unavailable due to an overlapping reservation, active stay, or maintenance block',
      },
    });
  }

  logger.error(
    {
      err: err instanceof Error ? { message: err.message, stack: err.stack } : err,
      method: req.method,
      url: req.originalUrl,
    },
    'Unhandled server error',
  );

  return res.status(500).json({
    success: false,
    error: {
      code: 'INTERNAL_SERVER_ERROR',
      message:
        env.NODE_ENV === 'production'
          ? 'An unexpected error occurred. Please try again later.'
          : err instanceof Error
            ? err.message
            : 'Internal server error',
    },
  });
}

