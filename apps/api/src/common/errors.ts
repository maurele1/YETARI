import { HttpException } from '@nestjs/common';
import { z } from 'zod';

/**
 * API errors carry a stable `code` (§12.5): apps translate `errors.<code>`;
 * `message` is English for logs only. Never put secrets or codes in details.
 */
export class AppError extends HttpException {
  constructor(
    status: number,
    readonly code: string,
    details: Record<string, unknown> = {},
  ) {
    super({ statusCode: status, code, message: code, ...details }, status);
  }
}

const HTTP = { badRequest: 400, unauthorized: 401, forbidden: 403, notFound: 404, conflict: 409, tooMany: 429 } as const; // not-a-rule: HTTP status codes

export const badRequest = (code: string, details?: Record<string, unknown>) => new AppError(HTTP.badRequest, code, details);
export const unauthorized = (code = 'UNAUTHENTICATED', details?: Record<string, unknown>) => new AppError(HTTP.unauthorized, code, details);
export const forbidden = (code = 'FORBIDDEN', details?: Record<string, unknown>) => new AppError(HTTP.forbidden, code, details);
export const notFound = (code = 'NOT_FOUND') => new AppError(HTTP.notFound, code);
export const conflict = (code: string, details?: Record<string, unknown>) => new AppError(HTTP.conflict, code, details);
export const tooMany = (code: string, details?: Record<string, unknown>) => new AppError(HTTP.tooMany, code, details);

/** Parses a request body with zod; 400 VALIDATION with field paths (never values) on failure. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const r = schema.safeParse(input ?? {});
  if (!r.success) throw badRequest('VALIDATION', { fields: r.error.issues.map((i) => i.path.join('.') || '(body)') });
  return r.data;
}
