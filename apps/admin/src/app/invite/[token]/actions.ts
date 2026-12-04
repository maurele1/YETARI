'use server';

import { cookies, headers } from 'next/headers';
import { redirect } from 'next/navigation';
import QRCode from 'qrcode';
import { colors } from '@yetari/ui';
import { callApi } from '../../../lib/api';
import { getTranslator } from '../../i18n';
import { browserDeviceId, cookieOptions, deviceNameFrom, saveSession, setLanguageCookie, type Tokens } from '../../../lib/session';

const ENROLL_COOKIE = 'yetari_enroll';
const ENROLL_SECONDS = 900;

export interface InviteState {
  step: 'start' | 'code' | 'enroll';
  destination?: string;
  challengeId?: string;
  qrSvg?: string;
  secret?: string;
  alreadyEnrolled?: boolean;
  error?: string;
}

const path = (token: string) => `/v1/team-invites/${encodeURIComponent(token)}`;

/**
 * Invitation (§16.25): a code to the invited phone or e-mail, then the
 * authenticator app is set up (mandatory), then the staff terms are accepted.
 */
export async function inviteStep(prev: InviteState, form: FormData): Promise<InviteState> {
  const token = String(form.get('token') ?? '');
  if (prev.step === 'start') {
    const r = await callApi<{ challengeId: string; destination: string }>(`${path(token)}/start`, { method: 'POST' });
    return r.ok ? { step: 'code', challengeId: r.data.challengeId, destination: r.data.destination } : { ...prev, error: r.message };
  }
  if (prev.step === 'code') {
    const r = await callApi<{ enrollmentToken: string; alreadyEnrolled: boolean; totpSecret?: string; otpauthUri?: string }>(`${path(token)}/verify`, {
      method: 'POST',
      body: { challengeId: prev.challengeId, code: String(form.get('code') ?? '').trim() },
    });
    if (!r.ok) return { ...prev, error: r.message };
    (await cookies()).set(ENROLL_COOKIE, r.data.enrollmentToken, { ...cookieOptions(), maxAge: ENROLL_SECONDS });
    const qrSvg = r.data.otpauthUri ? await QRCode.toString(r.data.otpauthUri, { type: 'svg', margin: 2, width: 200, errorCorrectionLevel: 'M', color: { dark: colors.text.primary, light: colors.surface.card } }) : undefined;
    return { step: 'enroll', qrSvg, secret: r.data.totpSecret, alreadyEnrolled: r.data.alreadyEnrolled };
  }
  const enrollmentToken = (await cookies()).get(ENROLL_COOKIE)?.value;
  if (!enrollmentToken) return { step: 'start' };
  if (form.get('accept') !== 'on') return { ...prev, error: (await getTranslator()).t('errors.TERMS_ACCEPTANCE_REQUIRED') };
  const acceptedLegal = form.getAll('legal').map((v) => {
    const [kind, ...rest] = String(v).split('@');
    return { kind, version: rest.join('@') };
  });
  const r = await callApi<Tokens & { status: string }>(`${path(token)}/activate`, {
    method: 'POST',
    body: { enrollmentToken, totpCode: String(form.get('code') ?? '').trim(), acceptedLegal, deviceId: await browserDeviceId(), deviceName: deviceNameFrom((await headers()).get('user-agent')) },
  });
  if (!r.ok) return { ...prev, error: r.message };
  (await cookies()).delete(ENROLL_COOKIE);
  await saveSession(r.data);
  await setLanguageCookie(String(form.get('language') ?? 'fr'));
  redirect('/');
}
