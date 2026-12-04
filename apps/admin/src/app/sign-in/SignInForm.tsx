'use client';

import { useActionState, useState } from 'react';
import { Feedback } from '../../components/Feedback';
import { signInStep, type SignInState } from './actions';

const field = 'bg-surface-card border-border-subtle w-full rounded-md border px-3 py-2 text-body';
const primary = 'bg-brand-gold text-text-onGold w-full rounded-md px-4 py-2 font-semibold disabled:opacity-60';
const secondary = 'text-brand-navy text-bodySmall underline';

type Labels = Record<
  'channel' | 'sms' | 'whatsapp' | 'email' | 'phone' | 'emailAddress' | 'sendCode' | 'codeSent' | 'code' | 'verify' | 'resendWhatsApp' | 'resendSms' | 'mfaTitle' | 'mfaHelp' | 'mfaCode' | 'finish' | 'restart',
  string
>;

/** Code by SMS, WhatsApp or e-mail, then the authenticator app (staff two-step verification, §10.2). */
export function SignInForm({ next, notice, labels }: { next?: string; notice?: string; labels: Labels }) {
  const [channel, setChannel] = useState('SMS');
  const [state, action, busy] = useActionState<SignInState, FormData>(signInStep, { step: 'identify', next });
  const error = state.error;

  return (
    <div className="bg-surface-card shadow-card flex flex-col gap-4 rounded-lg p-6">
      {notice && state.step === 'identify' ? <Feedback kind="error">{notice}</Feedback> : null}
      {state.step === 'identify' ? (
        <form action={action} className="flex flex-col gap-4">
          <input type="hidden" name="next" value={next ?? ''} />
          <fieldset className="flex flex-col gap-2">
            <legend className="text-label mb-1 font-semibold">{labels.channel}</legend>
            {(['SMS', 'WHATSAPP', 'EMAIL'] as const).map((c) => (
              <label key={c} className="flex items-center gap-2">
                <input type="radio" name="channel" value={c} checked={channel === c} onChange={() => setChannel(c)} />
                {c === 'SMS' ? labels.sms : c === 'WHATSAPP' ? labels.whatsapp : labels.email}
              </label>
            ))}
          </fieldset>
          <label className="flex flex-col gap-1">
            <span className="text-label font-semibold">{channel === 'EMAIL' ? labels.emailAddress : labels.phone}</span>
            <input
              name="identifier"
              required
              defaultValue={state.identifier}
              type={channel === 'EMAIL' ? 'email' : 'tel'}
              autoComplete={channel === 'EMAIL' ? 'email' : 'tel'}
              inputMode={channel === 'EMAIL' ? 'email' : 'tel'}
              placeholder={channel === 'EMAIL' ? 'nom@exemple.com' : '6XX XX XX XX'}
              className={field}
            />
          </label>
          <button disabled={busy} className={primary}>
            {labels.sendCode}
          </button>
        </form>
      ) : null}

      {state.step === 'code' ? (
        <form action={action} className="flex flex-col gap-4">
          <Feedback kind="pending">{labels.codeSent.replace('{destination}', state.destination ?? '')}</Feedback>
          <label className="flex flex-col gap-1">
            <span className="text-label font-semibold">{labels.code}</span>
            <input name="code" required inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} className={field} />
          </label>
          <button disabled={busy} className={primary}>
            {labels.verify}
          </button>
          {state.channel !== 'EMAIL' ? (
            <button formNoValidate name="resend" value={state.channel === 'WHATSAPP' ? 'SMS' : 'WHATSAPP'} disabled={busy} className={secondary}>
              {state.channel === 'WHATSAPP' ? labels.resendSms : labels.resendWhatsApp}
            </button>
          ) : null}
        </form>
      ) : null}

      {state.step === 'mfa' ? (
        <form action={action} className="flex flex-col gap-4">
          <div>
            <h2 className="text-title font-bold">{labels.mfaTitle}</h2>
            <p className="text-text-secondary text-bodySmall">{labels.mfaHelp}</p>
          </div>
          <label className="flex flex-col gap-1">
            <span className="text-label font-semibold">{labels.mfaCode}</span>
            <input name="code" required inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} className={field} />
          </label>
          <button disabled={busy} className={primary}>
            {labels.finish}
          </button>
        </form>
      ) : null}

      {error ? <Feedback kind="error">{error}</Feedback> : null}
      {state.step !== 'identify' ? (
        <form action={action}>
          <button name="restart" value="1" disabled={busy} className={secondary}>
            {labels.restart}
          </button>
        </form>
      ) : null}
    </div>
  );
}
