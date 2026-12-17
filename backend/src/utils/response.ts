import { Response, Request } from 'express';

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export function sendSuccess<T>(res: Response, data: T, message = 'Success', statusCode = 200) {
  return res.status(statusCode).json({
    success: true,
    message,
    data,
  });
}

export function sendCreated<T>(res: Response, data: T, message = 'Created successfully') {
  return sendSuccess(res, data, message, 201);
}

export function sendPaginated<T>(
  res: Response,
  items: T[],
  pagination: PaginationMeta,
  message = 'Success',
) {
  return res.status(200).json({
    success: true,
    message,
    data: items,
    meta: pagination,
  });
}

export function parsePagination(req: Request, defaultLimit = 20, maxLimit = 100) {
  const page = Math.max(1, Number.parseInt(String(req.query.page || '1'), 10) || 1);
  const rawLimit = Number.parseInt(String(req.query.limit || String(defaultLimit)), 10) || defaultLimit;
  const limit = Math.min(maxLimit, Math.max(1, rawLimit));
  const skip = (page - 1) * limit;
  return { page, limit, skip };
}

