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
  LOG_LEVEL: z.enum(['debug', 'info', 'warn', 'error']).default('info'),
  /** HMAC key for one-time codes, tokens and rate-limit keys (§10.2). Rotate per environment. */
  AUTH_SECRET: z.string().min(32, 'AUTH_SECRET must be at least 32 characters'),
  /** 32-byte key, base64, for sensitive fields such as authenticator secrets (§10.4, locked protection). */
  DATA_ENCRYPTION_KEY: z
    .string()
    .refine((v) => Buffer.from(v, 'base64').length === 32, 'DATA_ENCRYPTION_KEY must be 32 bytes in base64'),
  /** Where invitation links point (the admin dashboard). */
  ADMIN_PUBLIC_URL: z.string().url().default('http://localhost:3000'),
  /** Message providers. `mock` keeps messages in memory and is refused in production. */
  SMS_PROVIDER: z.enum(['mock']).default('mock'),
  WHATSAPP_PROVIDER: z.enum(['mock']).default('mock'),
  EMAIL_PROVIDER: z.enum(['mock']).default('mock'),
  /**
   * Road routing (§12.2). `mock` = deterministic test routes (refused in production);
   * `osrm` = a self-hosted OSRM server at MAPS_OSRM_URL; `none` = always the flagged
   * straight-line fallback.
   */
  MAPS_PROVIDER: z.enum(['mock', 'osrm', 'none']).default('mock'),
  MAPS_OSRM_URL: z.string().url().optional(),
  /** Vehicle modes the OSRM server has profiles for, e.g. "CAR,MOTO". Others fall back to CAR. */
  MAPS_OSRM_MODES: z.string().default('CAR'),
  /**
   * Public photos (§16.15). `local` writes files under MEDIA_LOCAL_DIR and serves them from the API
   * (development only, refused in production); `s3` uploads to an S3-compatible public bucket.
   */
  MEDIA_STORAGE: z.enum(['local', 's3']).default('local'),
  MEDIA_LOCAL_DIR: z.string().default('.media'),
  /** Base URL customers load photos from (CDN or bucket URL). Local default: the API itself. */
  MEDIA_PUBLIC_URL: z.string().url().optional(),
  S3_ENDPOINT: z.string().url().optional(),
  S3_REGION: z.string().default('us-east-1'),
  S3_PUBLIC_BUCKET: z.string().optional(),
  /** Private files (proof-of-delivery photos, §10.4): never public; read only through the API. */
  S3_PRIVATE_BUCKET: z.string().optional(),
  PRIVATE_FILES_LOCAL_DIR: z.string().default('.private-files'),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  /**
   * Calls between customers, riders and stores (§16.6). `direct` = plain dialling, numbers given only during an
   * active order (no number-masking provider is contracted in Cameroon yet).
   */
  CALL_PROVIDER: z.enum(['direct']).default('direct'),
  /** Background jobs (§11: Redis + BullMQ): offer expiry and dispatch rounds. Key prefix keeps environments apart. */
  QUEUE_PREFIX: z.string().default('yetari'),
  /** Whether this API process also runs the job workers. */
  JOBS_WORKER: z.enum(['on', 'off']).default('on'),
  /** Safety-net sweep for lost dispatch jobs, in seconds; 0 turns it off (tests). */
  DISPATCH_SWEEP_SECONDS: z.coerce.number().int().min(0).default(30),
  /** Exception timers and watchdogs (§16.27): unpaid, stuck and offline orders, overdue issues; seconds, 0 = off (tests). */
  EXCEPTIONS_SWEEP_SECONDS: z.coerce.number().int().min(0).default(30),
  /** Number of reverse proxies in front of the API, so the client IP used for limits is correct. */
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).default(0),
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
  if (
    parsed.data.APP_ENV === 'production' &&
    [parsed.data.SMS_PROVIDER, parsed.data.WHATSAPP_PROVIDER, parsed.data.EMAIL_PROVIDER].includes('mock')
  ) {
    throw new Error('Mock message providers cannot run in production');
  }
  if (parsed.data.APP_ENV === 'production' && parsed.data.MAPS_PROVIDER === 'mock') {
    throw new Error('The mock maps provider cannot run in production');
  }
  if (parsed.data.APP_ENV === 'production' && parsed.data.MEDIA_STORAGE === 'local') {
    throw new Error('Local photo storage cannot run in production (set MEDIA_STORAGE=s3)');
  }
  if (
    parsed.data.MEDIA_STORAGE === 's3' &&
    !(parsed.data.S3_ENDPOINT && parsed.data.S3_PUBLIC_BUCKET && parsed.data.S3_ACCESS_KEY_ID && parsed.data.S3_SECRET_ACCESS_KEY && parsed.data.MEDIA_PUBLIC_URL)
  ) {
    throw new Error('MEDIA_STORAGE=s3 requires S3_ENDPOINT, S3_PUBLIC_BUCKET, S3_ACCESS_KEY_ID, S3_SECRET_ACCESS_KEY and MEDIA_PUBLIC_URL');
  }
  if (parsed.data.MEDIA_STORAGE === 's3' && !parsed.data.S3_PRIVATE_BUCKET) {
    throw new Error('MEDIA_STORAGE=s3 requires S3_PRIVATE_BUCKET for private files');
  }
  if (parsed.data.MAPS_PROVIDER === 'osrm' && !parsed.data.MAPS_OSRM_URL) {
    throw new Error('MAPS_PROVIDER=osrm requires MAPS_OSRM_URL');
  }
  return parsed.data;
}
