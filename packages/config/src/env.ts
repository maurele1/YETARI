import { z } from 'zod';

/**
 * Server environment schema (§16.12). Each environment (development,
 * staging, production) has its own .env file with separate databases,
 * secrets and payment sandbox/production accounts. Only placeholders are
 * committed (config/env/*.example, .env.example).
 */
export const serverEnvSchema = z.object({
  APP_ENV: z.enum(['development', 'staging', 'production']).default('development'),
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  API_PORT: z.coerce.number().int().positive().default(4000),
  DATABASE_URL: z.string().url(),
  REDIS_URL: z.string().url(),
  CORS_ORIGINS: z
    .string()
    .default('')
    .transform((s) =>
      s
        .split(',')
        .map((o) => o.trim())
        .filter(Boolean),
    ),
  SENTRY_DSN: z.string().optional().default(''),
  /**
   * INTERIM (until staff sign-in in step 1.3): shared secret for the admin API in
   * local development only. Ignored outside APP_ENV=development.
   */
  ADMIN_DEV_TOKEN: z
    .string()
    .min(24, 'ADMIN_DEV_TOKEN must be at least 24 characters')
    .optional()
    .or(z.literal('').transform(() => undefined)),
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
});

export type ServerEnv = z.infer<typeof serverEnvSchema>;

export function loadServerEnv(source: Record<string, string | undefined> = process.env): ServerEnv {
  const parsed = serverEnvSchema.safeParse(source);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ');
    throw new Error(`Invalid server environment: ${issues}`);
  }
  if (parsed.data.APP_ENV === 'production' && parsed.data.NODE_ENV !== 'production') {
    throw new Error('APP_ENV=production requires NODE_ENV=production');
  }
  return parsed.data;
}
