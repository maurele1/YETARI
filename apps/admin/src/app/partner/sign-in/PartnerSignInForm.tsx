'use client';

import { useActionState, useState } from 'react';
import { Feedback } from '../../../components/Feedback';
import { partnerSignInStep, type PartnerSignInState } from './actions';

const field = 'bg-surface-card border-border-subtle w-full rounded-md border px-3 py-2 text-body';
const primary = 'bg-brand-gold text-text-onGold w-full rounded-md px-4 py-2 font-semibold disabled:opacity-60';
const secondary = 'text-brand-navy text-bodySmall underline';

type Labels = Record<'channel' | 'sms' | 'whatsapp' | 'phone' | 'sendCode' | 'codeSent' | 'code' | 'verify' | 'resendWhatsApp' | 'resendSms' | 'restart', string>;

export function PartnerSignInForm({ next, labels }: { next?: string; labels: Labels }) {
  const [channel, setChannel] = useState('SMS');
  const [state, action, busy] = useActionState<PartnerSignInState, FormData>(partnerSignInStep, { step: 'identify', next });
  return (
    <div className="bg-surface-card shadow-card flex flex-col gap-4 rounded-lg p-6">
      {state.step === 'identify' ? (
        <form action={action} className="flex flex-col gap-4">
          <input type="hidden" name="next" value={next ?? ''} />
          <fieldset className="flex flex-col gap-2">
            <legend className="text-label mb-1 font-semibold">{labels.channel}</legend>
            {(['SMS', 'WHATSAPP'] as const).map((c) => (
              <label key={c} className="flex items-center gap-2">
                <input type="radio" name="channel" value={c} checked={channel === c} onChange={() => setChannel(c)} />
                {c === 'SMS' ? labels.sms : labels.whatsapp}
              </label>
            ))}
          </fieldset>
          <label className="flex flex-col gap-1">
            <span className="text-label font-semibold">{labels.phone}</span>
            <input name="identifier" type="tel" required autoComplete="tel" inputMode="tel" defaultValue={state.identifier} className={field} />
          </label>
          <button disabled={busy} className={primary}>
            {labels.sendCode}
          </button>
        </form>
      ) : (
        <form action={action} className="flex flex-col gap-4">
          <Feedback kind="pending">{labels.codeSent.replace('{destination}', state.destination ?? '')}</Feedback>
          <label className="flex flex-col gap-1">
            <span className="text-label font-semibold">{labels.code}</span>
            <input name="code" required inputMode="numeric" autoComplete="one-time-code" maxLength={8} className={field} />
          </label>
          <button disabled={busy} className={primary}>
            {labels.verify}
          </button>
          <div className="flex flex-wrap gap-4">
            <button name="resend" value={state.channel === 'WHATSAPP' ? 'SMS' : 'WHATSAPP'} formNoValidate className={secondary}>
              {state.channel === 'WHATSAPP' ? labels.resendSms : labels.resendWhatsApp}
            </button>
            <button name="restart" value="1" formNoValidate className={secondary}>
              {labels.restart}
            </button>
          </div>
        </form>
      )}
      {state.error ? <Feedback kind="error">{state.error}</Feedback> : null}
    </div>
  );
}
