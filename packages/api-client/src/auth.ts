import type { AppName } from '@yetari/shared-types';

/** Where an app keeps its session (secure storage on phones). */
export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export type Channel = 'SMS' | 'WHATSAPP' | 'EMAIL';
export interface LegalRef {
  kind: string;
  version: string;
}
export interface LegalDoc extends LegalRef {
  titleFr: string;
  titleEn: string;
  bodyFr: string;
  bodyEn: string;
}
export interface PublicUser {
  id: string;
  displayName: string | null;
  phone: string | null;
  email: string | null;
  preferredLanguage: string;
  countryCode: string | null;
  isNew: boolean;
}
export interface Tokens {
  sessionId: string;
  accessToken: string;
  accessExpiresAt: string;
  refreshToken: string;
  refreshExpiresAt: string;
}
export interface CodeSent {
  challengeId: string;
  channel: Channel;
  destination: string;
  expiresAt: string;
  resendAvailableAt: string;
}
export interface SessionRow {
  id: string;
  app: string;
  deviceName: string | null;
  method: string;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}
export interface Me {
  user: PublicUser & { pinSet: boolean; twoStepEnabled: boolean; marketingConsent: boolean };
  memberships: { role: string; scopeType: string; scopeId: string }[];
  legalPending: string[];
  app: string;
}

/** API refusal with its stable code (apps show `errors.<code>`). */
export class AuthError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    readonly details: Record<string, unknown> = {},
  ) {
    super(code);
  }
}

/** Extra headers (e.g. Idempotency-Key) or a raw body such as a photo (`contentType` set, body sent as is). */
export interface RequestOptions {
  headers?: Record<string, string>;
  contentType?: string;
}

const KEYS = { access: 'yetari.access', refresh: 'yetari.refresh', device: 'yetari.device', deviceSecret: 'yetari.deviceSecret', identifier: 'yetari.identifier' } as const;

export interface AuthClientOptions {
  baseUrl: string;
  app: AppName;
  store: KeyValueStore;
  timeoutMs?: number;
  fetchImpl?: typeof fetch;
  /** Called when the session ends (expired, revoked, signed out) so the app can show sign-in. */
  onSignedOut?: () => void;
  randomId?: () => string;
}

/**
 * Sign-in and account calls for the mobile apps (§10.2, §16.20, §2C.1).
 * Keeps the tokens in the app's secure store, refreshes them once on 401
 * (the server rotates the refresh token), and reports sign-out.
 */
export function createAuthClient(o: AuthClientOptions) {
  const base = o.baseUrl.replace(/\/$/, '');
  const fetchImpl = o.fetchImpl ?? fetch;
  let refreshing: Promise<boolean> | null = null;

  async function raw<T>(method: string, path: string, body?: unknown, token?: string | null, opts: RequestOptions = {}): Promise<T> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), o.timeoutMs ?? 15_000);
    let res: Response;
    try {
      res = await fetchImpl(`${base}${path}`, {
        method,
        signal: controller.signal,
        headers: {
          accept: 'application/json',
          'content-type': opts.contentType ?? 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
          ...(opts.headers ?? {}),
        },
        body: body === undefined ? undefined : opts.contentType ? (body as BodyInit) : JSON.stringify(body),
      });
    } catch {
      throw new AuthError(0, 'network');
    } finally {
      clearTimeout(timer);
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    if (!res.ok) {
      const d = (data ?? {}) as Record<string, unknown>;
      throw new AuthError(res.status, typeof d.code === 'string' ? d.code : 'generic', d);
    }
    return data as T;
  }

  async function save(t: Tokens) {
    await o.store.set(KEYS.access, t.accessToken);
    await o.store.set(KEYS.refresh, t.refreshToken);
  }

  async function clear() {
    await o.store.remove(KEYS.access);
    await o.store.remove(KEYS.refresh);
  }

  async function refresh(): Promise<boolean> {
    refreshing ??= (async () => {
      const rt = await o.store.get(KEYS.refresh);
      if (!rt) return false;
      try {
        await save(await raw<Tokens>('POST', '/v1/auth/refresh', { refreshToken: rt }));
        return true;
      } catch (e) {
        if (e instanceof AuthError && e.status === 401) await clear();
        return false;
      }
    })().finally(() => {
      refreshing = null;
    });
    return refreshing;
  }

  /** Authenticated call: one refresh-and-retry on 401, then sign-out. */
  async function authed<T>(method: string, path: string, body?: unknown, opts?: RequestOptions): Promise<T> {
    const token = await o.store.get(KEYS.access);
    try {
      return await raw<T>(method, path, body, token, opts);
    } catch (e) {
      if (!(e instanceof AuthError) || e.status !== 401) throw e;
      if (e.code !== 'ACCOUNT_SUSPENDED' && (await refresh())) {
        try {
          return await raw<T>(method, path, body, await o.store.get(KEYS.access), opts);
        } catch (e2) {
          if (!(e2 instanceof AuthError) || e2.status !== 401) throw e2;
        }
      }
      await clear();
      o.onSignedOut?.();
      throw e;
    }
  }

  async function deviceId(): Promise<string> {
    const existing = await o.store.get(KEYS.device);
    if (existing) return existing;
    const id = `device-${(o.randomId ?? (() => globalThis.crypto.randomUUID()))()}`;
    await o.store.set(KEYS.device, id);
    return id;
  }

  async function finish(r: { status: string; deviceSecret?: string } & Partial<Tokens>, identifier?: string) {
    if (r.status !== 'SIGNED_IN' || !r.accessToken) throw new AuthError(400, 'generic');
    await save(r as Tokens);
    if (r.deviceSecret) await o.store.set(KEYS.deviceSecret, r.deviceSecret);
    if (identifier) await o.store.set(KEYS.identifier, identifier);
    return r as unknown as Tokens & { user: PublicUser };
  }

  return {
    isSignedIn: async () => Boolean(await o.store.get(KEYS.refresh)),
    methods: (country: string) => raw<{ country: string; callingCode: string; methods: string[]; languages: { code: string; name: string }[]; defaultLanguage: string }>('GET', `/v1/auth/methods?country=${encodeURIComponent(country)}`),
    currentLegal: () => raw<LegalDoc[]>('GET', '/v1/legal/current'),
    requestCode: (input: { channel: Channel; identifier: string; country: string; language: string }) =>
      raw<CodeSent>('POST', '/v1/auth/otp/request', { ...input, app: o.app }),
    /** Signs in (or up: `acceptedLegal` is required for a new account, the API answers TERMS_ACCEPTANCE_REQUIRED). */
    verifyCode: async (input: { challengeId: string; code: string; identifier: string; language: string; acceptedLegal?: LegalRef[]; trustDevice?: boolean; deviceName?: string; displayName?: string }) => {
      const { identifier, ...rest } = input;
      const r = await raw<{ status: string; deviceSecret?: string } & Tokens>('POST', '/v1/auth/otp/verify', { ...rest, app: o.app, deviceId: await deviceId() });
      return finish(r, identifier);
    },
    /** PIN sign-in is offered only on a device trusted earlier (it holds a device secret). */
    pinAvailable: async () => Boolean((await o.store.get(KEYS.deviceSecret)) && (await o.store.get(KEYS.identifier))),
    pinSignIn: async (input: { pin: string; country: string }) => {
      const identifier = (await o.store.get(KEYS.identifier)) ?? '';
      const r = await raw<{ status: string } & Tokens>('POST', '/v1/auth/pin/sign-in', {
        identifierType: identifier.includes('@') ? 'EMAIL' : 'PHONE',
        identifier,
        country: input.country,
        pin: input.pin,
        app: o.app,
        deviceSecret: (await o.store.get(KEYS.deviceSecret)) ?? '',
        deviceId: await deviceId(),
      });
      return finish(r);
    },
    /** Any signed-in JSON call (refreshes once on 401, like the calls above). */
    request: <T>(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown, opts?: RequestOptions) => authed<T>(method, path, body, opts),
    /** Current access token (live updates, authenticated images); refreshed first when asked. */
    accessToken: async (fresh = false) => {
      if (fresh) await refresh();
      return o.store.get(KEYS.access);
    },
    baseUrl: base,
    me: () => authed<Me>('GET', '/v1/me'),
    updateMe: (patch: { preferredLanguage?: string; displayName?: string; marketingConsent?: boolean }) => authed<PublicUser>('PATCH', '/v1/me', patch),
    legalStatus: () => authed<{ pending: string[]; current: LegalDoc[]; accepted: (LegalRef & { acceptedAt: string })[] }>('GET', '/v1/me/legal'),
    acceptLegal: (accepted: LegalRef[]) => authed<{ pending: string[] }>('POST', '/v1/me/legal/accept', { accepted }),
    sessions: () => authed<SessionRow[]>('GET', '/v1/me/sessions'),
    endSession: (id: string) => authed<{ ok: true }>('DELETE', `/v1/me/sessions/${encodeURIComponent(id)}`),
    stepUpRequest: (channel?: Channel) => authed<CodeSent>('POST', '/v1/me/step-up/request', channel ? { channel } : {}),
    stepUpVerify: (challengeId: string, code: string) => authed<{ ok: true }>('POST', '/v1/me/step-up/verify', { challengeId, code }),
    setPin: async (pin: string) => {
      const r = await authed<{ ok: true; deviceSecret: string }>('PUT', '/v1/me/pin', { pin, deviceId: await deviceId() });
      await o.store.set(KEYS.deviceSecret, r.deviceSecret);
    },
    signOut: async () => {
      try {
        await authed('POST', '/v1/auth/logout');
      } catch {
        // Signed out locally even when offline; the session expires on the server.
      }
      await clear();
      o.onSignedOut?.();
    },
    signOutEverywhere: async () => {
      await authed('POST', '/v1/auth/logout-all');
      await clear();
      o.onSignedOut?.();
    },
  };
}

export type AuthClient = ReturnType<typeof createAuthClient>;
