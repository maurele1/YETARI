'use client';

import { useActionState, type ReactNode } from 'react';
import { Feedback } from '../../components/Feedback';
import { teamAction, type TeamFormState } from './actions';

export const field = 'bg-surface-card border-border-subtle rounded-md border px-3 py-2 text-bodySmall';

/** A Team form: fields + reason + submit, with the result shown under it (§2B.2). */
export function TeamForm({
  op,
  id,
  children,
  submit,
  tone = 'primary',
  labels,
  className = 'flex flex-wrap items-end gap-2',
}: {
  op: string;
  id?: string;
  children?: ReactNode;
  submit: string;
  tone?: 'primary' | 'secondary' | 'danger';
  labels: { reason: string; done: string; pending?: string };
  className?: string;
}) {
  const [state, action, busy] = useActionState<TeamFormState, FormData>(teamAction, { ok: null });
  const btn =
    tone === 'primary'
      ? 'bg-brand-gold text-text-onGold'
      : tone === 'danger'
        ? 'bg-status-error text-white'
        : 'border-brand-navy text-brand-navy border';
  return (
    <form action={action} className={className}>
      <input type="hidden" name="op" value={op} />
      {id ? <input type="hidden" name="id" value={id} /> : null}
      {children}
      <input name="reason" required minLength={3} maxLength={500} placeholder={labels.reason} aria-label={labels.reason} className={field} />
      <button disabled={busy} className={`${btn} rounded-md px-3 py-2 text-bodySmall font-semibold disabled:opacity-60`}>
        {submit}
      </button>
      {state.ok === true ? <Feedback kind={state.pending ? 'pending' : 'success'}>{state.pending ? (labels.pending ?? labels.done) : labels.done}</Feedback> : null}
      {state.ok === false ? <Feedback kind="error">{state.message}</Feedback> : null}
    </form>
  );
}
