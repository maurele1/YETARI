'use server';

import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { adminApi } from '../../lib/api';
import { clearSession, setLanguageCookie } from '../../lib/session';

export interface FormState {
  ok: boolean | null;
  message?: string;
}

/** Language (§12.8): saved on the server (messages, every device) and applied at once here. */
export async function changeLanguage(_prev: FormState, form: FormData): Promise<FormState> {
  const lang = String(form.get('language') ?? '');
  const r = await adminApi('/v1/me', { method: 'PATCH', body: { preferredLanguage: lang } });
  if (!r.ok) return { ok: false, message: r.message };
  await setLanguageCookie(lang);
  revalidatePath('/', 'layout');
  return { ok: true };
}

export async function endSession(form: FormData): Promise<void> {
  await adminApi(`/v1/me/sessions/${encodeURIComponent(String(form.get('id')))}`, { method: 'DELETE' });
  revalidatePath('/settings');
}

/** "Se déconnecter partout": every session of this account on every device, this one included. */
export async function logoutEverywhere(): Promise<void> {
  await adminApi('/v1/auth/logout-all', { method: 'POST' });
  await clearSession();
  redirect('/sign-in');
}

export async function acceptLegal(form: FormData): Promise<void> {
  const accepted = form.getAll('doc').map((v) => {
    const [kind, ...rest] = String(v).split('@');
    return { kind, version: rest.join('@') };
  });
  await adminApi('/v1/me/legal/accept', { method: 'POST', body: { accepted } });
  redirect('/');
}
