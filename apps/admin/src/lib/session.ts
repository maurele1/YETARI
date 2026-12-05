import { cookies } from 'next/headers';

/** Session cookies (httpOnly: the browser's scripts never see the tokens). */
export const COOKIE = {
  access: 'yetari_at',
  accessExpires: 'yetari_at_exp',
  refresh: 'yetari_rt',
  mfa: 'yetari_mfa',
  lang: 'yetari_lang',
} as const;

/** YETARI Partner web portal: its own session (app "partner"), separate from staff sign-in. */
export const PARTNER_COOKIE = {
  access: 'yetari_p_at',
  accessExpires: 'yetari_p_at_exp',
  refresh: 'yetari_p_rt',
} as const;

export interface Tokens {
  accessToken: string;
  accessExpiresAt: string;
  refreshToken: string;
  refreshExpiresAt: string;
}

export function cookieOptions(expires?: Date) {
  return {
    httpOnly: true,
    sameSite: 'strict' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    ...(expires ? { expires } : {}),
  };
}

export const apiBase = () => process.env.API_URL ?? 'http://localhost:4000';

/** Stores a fresh session (server actions and the proxy only). */
export async function saveSession(t: Tokens): Promise<void> {
  const jar = await cookies();
  const refreshExp = new Date(t.refreshExpiresAt);
  jar.set(COOKIE.access, t.accessToken, cookieOptions(refreshExp));
  jar.set(COOKIE.accessExpires, String(new Date(t.accessExpiresAt).getTime()), cookieOptions(refreshExp));
  jar.set(COOKIE.refresh, t.refreshToken, cookieOptions(refreshExp));
}

export async function savePartnerSession(t: Tokens): Promise<void> {
  const jar = await cookies();
  const refreshExp = new Date(t.refreshExpiresAt);
  jar.set(PARTNER_COOKIE.access, t.accessToken, cookieOptions(refreshExp));
  jar.set(PARTNER_COOKIE.accessExpires, String(new Date(t.accessExpiresAt).getTime()), cookieOptions(refreshExp));
  jar.set(PARTNER_COOKIE.refresh, t.refreshToken, cookieOptions(refreshExp));
}

export async function clearPartnerSession(): Promise<void> {
  const jar = await cookies();
  for (const name of Object.values(PARTNER_COOKIE)) jar.delete(name);
}

export async function clearSession(): Promise<void> {
  const jar = await cookies();
  for (const name of [COOKIE.access, COOKIE.accessExpires, COOKIE.refresh, COOKIE.mfa]) jar.delete(name);
}

export async function setLanguageCookie(lang: string): Promise<void> {
  (await cookies()).set(COOKIE.lang, lang, { ...cookieOptions(), httpOnly: false, maxAge: 60 * 60 * 24 * 365 });
}

/** A random id for this browser (sessions list shows one entry per device). */
export async function browserDeviceId(): Promise<string> {
  const jar = await cookies();
  const existing = jar.get('yetari_device')?.value;
  if (existing) return existing;
  const id = `web-${crypto.randomUUID()}`;
  jar.set('yetari_device', id, { ...cookieOptions(), maxAge: 60 * 60 * 24 * 365 * 2 });
  return id;
}

/** Only same-site paths are allowed after sign-in (no open redirect). */
export function safeNext(next: unknown): string {
  return typeof next === 'string' && /^\/(?![/\\])/.test(next) ? next : '/';
}

/** A short readable device name from the browser's user agent (e.g. "Chrome · Windows"). */
export function deviceNameFrom(ua: string | null): string | undefined {
  if (!ua) return undefined;
  const browser = /Edg\//.test(ua) ? 'Edge' : /OPR\//.test(ua) ? 'Opera' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : null;
  const os = /Android/.test(ua) ? 'Android' : /iPhone|iPad/.test(ua) ? 'iOS' : /Windows/.test(ua) ? 'Windows' : /Mac OS X/.test(ua) ? 'macOS' : /Linux/.test(ua) ? 'Linux' : null;
  const name = [browser, os].filter(Boolean).join(' · ');
  return name || undefined;
}
