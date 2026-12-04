import type { HealthResponse } from '@yetari/shared-types';

export interface ApiClientOptions {
  baseUrl: string;
  /** Weak networks (§12): fail fast and let the caller retry. */
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
}

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export function createApiClient({
  baseUrl,
  timeoutMs = 10_000,
  fetchImpl = fetch,
}: ApiClientOptions) {
  async function get<T>(path: string): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${baseUrl.replace(/\/$/, '')}${path}`, {
        signal: controller.signal,
        headers: { accept: 'application/json' },
      });
      const body = (await res.json()) as T;
      // /health answers 503 with a body when degraded; callers still want it.
      if (!res.ok && res.status !== 503) throw new ApiError(res.status, `GET ${path} failed`);
      return body;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    getHealth: () => get<HealthResponse>('/health'),
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;
