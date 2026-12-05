import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { getTranslator } from '../app/i18n';
import { COOKIE, PARTNER_COOKIE, apiBase } from './session';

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

async function partnerToken(): Promise<string> {
  const token = (await cookies()).get(PARTNER_COOKIE.access)?.value ?? null;
  if (!token) redirect('/partner/sign-in');
  return token;
}

function partnerRedirects(r: ApiResult<unknown>) {
  if (r.status === 401) redirect('/partner/sign-in');
  if (r.status === 403 && r.code === 'LEGAL_ACCEPTANCE_REQUIRED') redirect('/partner/legal');
}

/** Calls the API as the signed-in partner (YETARI Partner web portal). The API checks each store permission. */
export async function partnerApi<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<ApiResult<T>> {
  const r = await callApi<T>(path, { ...init, token: await partnerToken() });
  partnerRedirects(r);
  return r;
}

/** Sends a file as the request body (photo upload, catalogue import). */
export async function partnerUpload<T>(path: string, file: Blob, contentType: string): Promise<ApiResult<T>> {
  const token = await partnerToken();
  let res: Response;
  try {
    res = await fetch(`${apiBase()}${path}`, {
      method: 'POST',
      headers: { accept: 'application/json', 'content-type': contentType, authorization: `Bearer ${token}` },
      body: Buffer.from(await file.arrayBuffer()),
      cache: 'no-store',
    });
  } catch {
    const { t } = await getTranslator();
    return { ok: false, status: 0, data: null as T, code: 'NETWORK', message: t('errors.network') };
  }
  const data = (await res.json().catch(() => null)) as unknown;
  const out: ApiResult<T> = res.ok
    ? { ok: true, status: res.status, data: data as T }
    : { ok: false, status: res.status, data: data as T, code: (data as { code?: string } | null)?.code, message: await translateError((data ?? {}) as { code?: string }) };
  partnerRedirects(out);
  return out;
}

/** A file download from the API (catalogue export), passed through unchanged. */
export async function partnerDownload(path: string): Promise<Response> {
  const token = (await cookies()).get(PARTNER_COOKIE.access)?.value;
  if (!token) return new Response(null, { status: 401 });
  const res = await fetch(`${apiBase()}${path}`, { headers: { authorization: `Bearer ${token}` }, cache: 'no-store' });
  const headersOut = new Headers();
  for (const h of ['content-type', 'content-disposition']) {
    const v = res.headers.get(h);
    if (v) headersOut.set(h, v);
  }
  return new Response(res.body, { status: res.status, headers: headersOut });
}
