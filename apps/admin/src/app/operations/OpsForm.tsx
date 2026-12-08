'use client';

import { useActionState, type ReactNode } from 'react';
import { Feedback } from '../../components/Feedback';
import { btn, field } from '../../components/partner/styles';
import { opsAction, type OpsFormState } from './actions';

/** One audited operation: hidden values, extra fields, a required reason and a submit button. */
export function OpsForm({ op, id, children, button, tone = 'secondary', labels }: { op: string; id: string; children?: ReactNode; button: string; tone?: keyof typeof btn; labels: { reason: string; done: string } }) {
  const [state, action, busy] = useActionState<OpsFormState, FormData>(opsAction, { ok: null });
  return (
    <form action={action} className="flex flex-wrap items-end gap-2">
      <input type="hidden" name="op" value={op} />
      <input type="hidden" name="id" value={id} />
      {children}
      <input name="reason" required minLength={3} maxLength={500} placeholder={labels.reason} aria-label={labels.reason} className={field} />
      <button disabled={busy} className={`${btn[tone]} rounded-md px-3 py-2 text-bodySmall font-semibold disabled:opacity-60`}>
        {button}
      </button>
      {state.ok === true ? <Feedback kind="success">{labels.done}</Feedback> : null}
      {state.ok === false && state.message ? <Feedback kind="error">{state.message}</Feedback> : null}
    </form>
  );
}
