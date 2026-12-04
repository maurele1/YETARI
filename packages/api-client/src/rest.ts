import createClient, { type Middleware } from 'openapi-fetch';
import type { components, operations, paths } from './schema.gen';

/**
 * Typed REST client generated from the OpenAPI document (§16.51): paths,
 * request bodies and responses are checked at compile time. Regenerate with
 * `pnpm gen:api` after changing an API contract.
 */
export type Schemas = components['schemas'];
export type { components, operations, paths };

export interface RestClientOptions {
  baseUrl: string;
  /** Current access token, if signed in. */
  getAccessToken?: () => Promise<string | null> | string | null;
  /** Weak networks (§12): fail fast and let the caller retry. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export function createRestClient({ baseUrl, getAccessToken, timeoutMs = 15_000, fetchImpl }: RestClientOptions) {
  const client = createClient<paths>({ baseUrl: baseUrl.replace(/\/$/, ''), ...(fetchImpl ? { fetch: fetchImpl } : {}) });
  const auth: Middleware = {
    async onRequest({ request }) {
      const token = getAccessToken ? await getAccessToken() : null;
      if (token) request.headers.set('authorization', `Bearer ${token}`);
      return request;
    },
  };
  client.use(auth);
  const timed = <T>(run: (signal: AbortSignal) => Promise<T>) => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    return run(controller.signal).finally(() => clearTimeout(timer));
  };
  return { ...client, timed };
}

export type RestClient = ReturnType<typeof createRestClient>;

/** A fresh Idempotency-Key for one order attempt; reuse it for every retry of that attempt (§6). */
export function newIdempotencyKey(): string {
  return `ord-${globalThis.crypto.randomUUID()}`;
}
