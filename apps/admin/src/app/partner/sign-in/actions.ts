'use server';

import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { callApi } from '../../../lib/api';
import { browserDeviceId, deviceNameFrom, safeNext, savePartnerSession, setLanguageCookie, type Tokens } from '../../../lib/session';
import { getTranslator } from '../../i18n';

export interface PartnerSignInState {
  step: 'identify' | 'code';
  channel?: string;
  identifier?: string;
  challengeId?: string;
  destination?: string;
  error?: string;
  next?: string;
}

async function sendCode(channel: string, identifier: string, next: string): Promise<PartnerSignInState> {
  const { locale } = await getTranslator();
  const r = await callApi<{ challengeId: string; destination: string }>('/v1/auth/otp/request', {
    method: 'POST',
    body: { channel, identifier, country: 'CM', app: 'partner', language: locale },
  });
  if (!r.ok) return { step: 'identify', channel, identifier, next, error: r.message };
  return { step: 'code', channel, identifier, next, challengeId: r.data.challengeId, destination: r.data.destination };
}

/** Partner sign-in (§10.2): a one-time code by SMS or WhatsApp; the API decides what each store allows. */
export async function partnerSignInStep(prev: PartnerSignInState, form: FormData): Promise<PartnerSignInState> {
  if (form.get('restart') === '1') return { step: 'identify', next: prev.next };
  if (prev.step === 'identify') {
    return sendCode(String(form.get('channel') ?? 'SMS'), String(form.get('identifier') ?? '').trim(), safeNext(form.get('next')));
  }
  if (form.get('resend') === 'WHATSAPP' || form.get('resend') === 'SMS') return sendCode(String(form.get('resend')), prev.identifier ?? '', prev.next ?? '/partner');
  const r = await callApi<Tokens & { status: string; user: { preferredLanguage: string } }>('/v1/auth/otp/verify', {
    method: 'POST',
    body: {
      challengeId: prev.challengeId,
      code: String(form.get('code') ?? '').trim(),
      app: 'partner',
      deviceId: await browserDeviceId(),
      deviceName: deviceNameFrom((await headers()).get('user-agent')),
    },
  });
  if (!r.ok) return { ...prev, error: r.message };
  if (r.data.status !== 'SIGNED_IN') return { ...prev, error: (await getTranslator()).t('errors.generic') };
  await savePartnerSession(r.data);
  await setLanguageCookie(r.data.user.preferredLanguage);
  const next = prev.next && prev.next.startsWith('/partner') ? prev.next : '/partner';
  redirect(next);
}
