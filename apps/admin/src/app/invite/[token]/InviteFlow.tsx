'use client';

import { useActionState } from 'react';
import { Feedback } from '../../../components/Feedback';
import { inviteStep, type InviteState } from './actions';

const field = 'bg-surface-card border-border-subtle w-full rounded-md border px-3 py-2 text-body';
const primary = 'bg-brand-gold text-text-onGold w-full rounded-md px-4 py-2 font-semibold disabled:opacity-60';

type Labels = Record<
  'start' | 'codeSent' | 'code' | 'verify' | 'enrollTitle' | 'enrollHelp' | 'alreadyEnrolled' | 'secret' | 'mfaCode' | 'legalTitle' | 'accept' | 'activate',
  string
>;

export function InviteFlow({
  token,
  language,
  legal,
  labels,
}: {
  token: string;
  language: string;
  legal: { id: string; title: string; body: string }[];
  labels: Labels;
}) {
  const [state, action, busy] = useActionState<InviteState, FormData>(inviteStep, { step: 'start' });
  return (
    <form action={action} className="bg-surface-card shadow-card flex flex-col gap-4 rounded-lg p-6">
      <input type="hidden" name="token" value={token} />
      <input type="hidden" name="language" value={language} />
      {state.step === 'start' ? (
        <button disabled={busy} className={primary}>
          {labels.start}
        </button>
      ) : null}
      {state.step === 'code' ? (
        <>
          <Feedback kind="pending">{labels.codeSent.replace('{destination}', state.destination ?? '')}</Feedback>
          <label className="flex flex-col gap-1">
            <span className="text-label font-semibold">{labels.code}</span>
            <input name="code" required inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} className={field} />
          </label>
          <button disabled={busy} className={primary}>
            {labels.verify}
          </button>
        </>
      ) : null}
      {state.step === 'enroll' ? (
        <>
          <div>
            <h2 className="text-title font-bold">{labels.enrollTitle}</h2>
            <p className="text-text-secondary text-bodySmall">{state.alreadyEnrolled ? labels.alreadyEnrolled : labels.enrollHelp}</p>
          </div>
          {state.qrSvg ? (
            <div
              className="mx-auto h-[200px] w-[200px] overflow-hidden rounded-md"
              role="img"
              aria-label={labels.enrollTitle}
              // SVG generated on our server from our own otpauth URI.
              dangerouslySetInnerHTML={{ __html: state.qrSvg }}
            />
          ) : null}
          {state.secret ? (
            <p className="text-bodySmall">
              {labels.secret} <code className="break-all font-mono">{state.secret.replace(/(.{4})/g, '$1 ').trim()}</code>
            </p>
          ) : null}
          <label className="flex flex-col gap-1">
            <span className="text-label font-semibold">{labels.mfaCode}</span>
            <input name="code" required inputMode="numeric" autoComplete="one-time-code" pattern="\d{6}" maxLength={6} className={field} />
          </label>
          <section className="flex flex-col gap-2">
            <h3 className="text-label font-semibold">{labels.legalTitle}</h3>
            {legal.map((d) => (
              <details key={d.id} className="border-border-subtle rounded-md border p-2">
                <summary className="cursor-pointer font-semibold">{d.title}</summary>
                <div className="text-bodySmall mt-2 max-h-60 overflow-y-auto whitespace-pre-wrap">{d.body}</div>
                <input type="hidden" name="legal" value={d.id} />
              </details>
            ))}
            <label className="flex items-start gap-2">
              <input type="checkbox" name="accept" required className="mt-1" />
              <span>{labels.accept}</span>
            </label>
          </section>
          <button disabled={busy} className={primary}>
            {labels.activate}
          </button>
        </>
      ) : null}
      {state.error ? <Feedback kind="error">{state.error}</Feedback> : null}
    </form>
  );
}
