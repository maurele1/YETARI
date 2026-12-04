import { cookies } from 'next/headers';

export const ACTOR_COOKIE = 'yetari_actor';

export interface ApiResult<T> {
  ok: boolean;
  status: number;
  data: T;
  message?: string;
}

/**
 * Server-side calls to the admin API. INTERIM (until staff sign-in in step
 * 1.3): uses ADMIN_DEV_TOKEN from the server environment and the actor id the
 * staff member entered; the token never reaches the browser.
 */
export async function adminApi<T>(
  path: string,
  init: { method?: string; body?: unknown } = {},
): Promise<ApiResult<T>> {
  const base = process.env.API_URL ?? 'http://localhost:4000';
  const token = process.env.ADMIN_DEV_TOKEN ?? '';
  const actor = (await cookies()).get(ACTOR_COOKIE)?.value ?? '';
  try {
    const res = await fetch(`${base}${path}`, {
      method: init.method ?? 'GET',
      headers: {
        accept: 'application/json',
        'content-type': 'application/json',
        authorization: `Bearer ${token}`,
        'x-actor-id': actor || 'anonymous',
      },
      body: init.body === undefined ? undefined : JSON.stringify(init.body),
      cache: 'no-store',
    });
    const text = await res.text();
    const data = text ? JSON.parse(text) : null;
    const message = res.ok
      ? undefined
      : Array.isArray(data?.message)
        ? data.message.join(', ')
        : data?.message;
    return { ok: res.ok, status: res.status, data, message };
  } catch {
    return { ok: false, status: 0, data: null as T, message: undefined };
  }
}

export async function currentActor(): Promise<string> {
  return (await cookies()).get(ACTOR_COOKIE)?.value ?? '';
}
