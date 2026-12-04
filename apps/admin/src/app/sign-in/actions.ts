'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { callApi } from '../../lib/api';
import { COOKIE, browserDeviceId, cookieOptions, deviceNameFrom, safeNext, saveSession, setLanguageCookie, type Tokens } from '../../lib/session';
import { getTranslator } from '../i18n';

export interface SignInState {
  step: 'identify' | 'code' | 'mfa';
  channel?: string;
  identifier?: string;
  challengeId?: string;
  destination?: string;
  error?: string;
  next?: string;
}

const MFA_COOKIE_SECONDS = 300;

async function sendCode(channel: string, identifier: string, next: string): Promise<SignInState> {
  const { locale } = await getTranslator();
  const r = await callApi<{ challengeId: string; destination: string }>('/v1/auth/otp/request', {
    method: 'POST',
    body: { channel, identifier, country: 'CM', app: 'admin', language: locale },
  });
  if (!r.ok) return { step: 'identify', channel, identifier, next, error: r.message };
  return { step: 'code', channel, identifier, next, challengeId: r.data.challengeId, destination: r.data.destination };
}

/** Step 1: a code to the staff member's phone (SMS or WhatsApp) or e-mail. */
export async function requestCode(_prev: SignInState, form: FormData): Promise<SignInState> {
  const channel = String(form.get('channel') ?? 'SMS');
  const identifier = String(form.get('identifier') ?? '').trim();
  return sendCode(channel, identifier, safeNext(form.get('next')));
}

/** Step 2: the code; staff always continue to the authenticator app (two-step verification). */
export async function verifyCode(prev: SignInState, form: FormData): Promise<SignInState> {
  if (form.get('resend') === 'WHATSAPP' || form.get('resend') === 'SMS') {
    return sendCode(String(form.get('resend')), prev.identifier ?? '', prev.next ?? '/');
  }
  const r = await callApi<{ status: string; mfaToken?: string }>('/v1/auth/otp/verify', {
    method: 'POST',
    body: { challengeId: prev.challengeId, code: String(form.get('code') ?? '').trim(), app: 'admin', deviceId: await browserDeviceId(), deviceName: deviceNameFrom((await headers()).get('user-agent')) },
  });
  if (!r.ok) return { ...prev, error: r.message };
  if (r.data.status !== 'MFA_REQUIRED' || !r.data.mfaToken) return { ...prev, error: (await getTranslator()).t('errors.generic') };
  (await cookies()).set(COOKIE.mfa, r.data.mfaToken, { ...cookieOptions(), maxAge: MFA_COOKIE_SECONDS });
  return { step: 'mfa', next: prev.next };
}

/** Step 3: the authenticator code opens the session. */
export async function verifyMfa(prev: SignInState, form: FormData): Promise<SignInState> {
  const mfaToken = (await cookies()).get(COOKIE.mfa)?.value;
  if (!mfaToken) return { step: 'identify', error: (await getTranslator()).t('errors.SESSION_EXPIRED') };
  const r = await callApi<Tokens & { user: { preferredLanguage: string } }>('/v1/auth/mfa/verify', {
    method: 'POST',
    body: { mfaToken, code: String(form.get('code') ?? '').trim() },
  });
  if (!r.ok) {
    if (r.code === 'SESSION_EXPIRED') return { step: 'identify', error: r.message };
    return { ...prev, error: r.message };
  }
  await saveSession(r.data);
  await setLanguageCookie(r.data.user.preferredLanguage);
  (await cookies()).delete(COOKIE.mfa);
  redirect(safeNext(prev.next));
}

/** One entry point for the form: each step's answer decides the next step. */
export async function signInStep(prev: SignInState, form: FormData): Promise<SignInState> {
  if (form.get('restart') === '1') return { step: 'identify', next: prev.next };
  if (prev.step === 'code') return verifyCode(prev, form);
  if (prev.step === 'mfa') return verifyMfa(prev, form);
  return requestCode(prev, form);
}
