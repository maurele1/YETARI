import type {
  AppName,
  HealthResponse,
  MaintenanceNotice,
  SwitchesSnapshot,
} from '@yetari/shared-types';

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
    /** Server-driven switches for a place (most specific of country/city/zone wins). */
    getSwitches: (scope: SwitchesScope = {}) => {
      const q = new URLSearchParams();
      for (const [k, v] of Object.entries(scope)) if (v) q.set(k, v);
      const qs = q.toString();
      return get<SwitchesSnapshot>(`/v1/config/switches${qs ? `?${qs}` : ''}`);
    },
  };
}

export type ApiClient = ReturnType<typeof createApiClient>;

export interface SwitchesScope {
  country?: string;
  city?: string;
  zone?: string;
}

/** What an app shows before its normal screens, from the switches snapshot. */
export type AppGate =
  | { kind: 'open' }
  | { kind: 'maintenance'; message: string; expectedEndAt: string | null }
  | { kind: 'unavailable' };

/**
 * Decides whether an app opens normally. `null` (switches not loaded yet or
 * the network failed) opens the app: the server still refuses new work for a
 * module that is off, so a weak network never locks people out of tracking
 * an order in progress (§12, §16.52).
 */
export function appGate(
  snapshot: SwitchesSnapshot | null,
  app: AppName,
  locale: string,
): AppGate {
  const entry = snapshot?.apps[app];
  if (!entry || entry.available) return { kind: 'open' };
  const notice: MaintenanceNotice | null = entry.notice;
  if (!notice) return { kind: 'unavailable' };
  return {
    kind: 'maintenance',
    // Notices are written in French and English; other languages fall back to French (the default).
    message: locale === 'en' ? notice.messageEn : notice.messageFr,
    expectedEndAt: notice.expectedEndAt,
  };
}

/** Whether a module accepts new work right now (hide its entry points otherwise). */
export function moduleAvailable(snapshot: SwitchesSnapshot | null, moduleId: string): boolean {
  return snapshot?.modules[moduleId]?.available ?? false;
}
export type { AppName, MaintenanceNotice, SwitchesSnapshot } from '@yetari/shared-types';
export * from './auth';
export * from './rest';
export * from './live';
