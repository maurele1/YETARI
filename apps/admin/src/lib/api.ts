import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslator } from '../app/i18n';
import { COOKIE, apiBase } from './session';

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data: T;
  /** Stable API error code (e.g. OUT_OF_SCOPE), translated as `errors.<code>`. */
  code?: string;
  /** Translated, user-facing message for errors. */
  message?: string;
}

/** Raw call to the API with an optional bearer token. Never throws. */
export async function callApi<T>(
  path: string,
  init: { method?: string; body?: unknown; token?: string | null } = {},
): Promise<ApiResult<T>> {
  // Pass on the visitor's address chain so per-address limits apply to them, not to this server
  // (the API trusts TRUST_PROXY_HOPS hops, counting this server).
  const forwarded = (await headers()).get('x-forwarded-for');
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        ...(init.token ? { authorization: `Bearer ${init.token}` } : {}),
        ...(forwarded ? { 'x-forwarded-for': forwarded } : {}),
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: 'no-store',
    });
  } catch {
    const { t } = await getTranslator();
    return { ok: false, status: 0, data: null as T, code: 'NETWORK', message: t('errors.network') };
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (res.ok) return { ok: true, status: res.status, data: data as T };
  const body = (data ?? {}) as { code?: string; fields?: string[]; message?: unknown };
  return { ok: false, status: res.status, data: data as T, code: body.code, message: await translateError(body) };
}

export async function translateError(body: { code?: string; fields?: string[]; retryAfterSeconds?: number; attemptsLeft?: number }): Promise<string> {
  const { t, has } = await getTranslator();
  const key = `errors.${body.code ?? 'generic'}`;
  const text = has(key) ? t(key as Parameters<typeof t>[0], { seconds: body.retryAfterSeconds ?? '', attempts: body.attemptsLeft ?? '' }) : t('errors.generic');
  return body.code === 'VALIDATION' && body.fields?.length ? `${text} (${body.fields.join(', ')})` : text;
}

/**
 * Calls the admin API as the signed-in staff member. A missing or ended
 * session goes to the sign-in page; new legal versions go to the acceptance page.
 */
export async function adminApi<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<ApiResult<T>> {
  const token = (await cookies()).get(COOKIE.access)?.value ?? null;
  if (!token) redirect('/sign-in');
  const r = await callApi<T>(path, { ...init, token });
  if (r.status === 401) redirect('/sign-in');
  if (r.status === 403 && r.code === 'LEGAL_ACCEPTANCE_REQUIRED') redirect('/legal');
  if (r.status === 403 && r.code === 'NOT_STAFF') redirect('/sign-in?reason=NOT_STAFF');
  return r;
}
