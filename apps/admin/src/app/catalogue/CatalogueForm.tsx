'use client';

import { useActionState, type ReactNode } from 'react';
import { Feedback } from '../../components/Feedback';
import { btn, field } from '../../components/partner/styles';
import { catalogueAction, type CatalogueFormState } from './actions';

/** One admin decision: hidden values, a reason, one or more submit buttons. */
export function CatalogueForm({
  op,
  id,
  children,
  buttons,
  labels,
  className = 'flex flex-wrap items-end gap-2',
}: {
  op: string;
  id?: string;
  children?: ReactNode;
  buttons: { name?: string; value?: string; label: string; tone?: keyof typeof btn }[];
  labels: { reason: string; done: string };
  className?: string;
}) {
  const [state, action, busy] = useActionState<CatalogueFormState, FormData>(catalogueAction, { ok: null });
  return (
    <form action={action} className={className}>
      <input type="hidden" name="op" value={op} />
      {id ? <input type="hidden" name="id" value={id} /> : null}
      {children}
      <input name="reason" required maxLength={500} placeholder={labels.reason} aria-label={labels.reason} className={field} />
      {buttons.map((b) => (
        <button key={b.label} name={b.name} value={b.value} disabled={busy} className={`${btn[b.tone ?? 'primary']} rounded-md px-3 py-2 text-bodySmall font-semibold disabled:opacity-60`}>
          {b.label}
        </button>
      ))}
      {state.ok === true ? <Feedback kind="success">{labels.done}</Feedback> : null}
      {state.ok === false && state.message ? <Feedback kind="error">{state.message}</Feedback> : null}
    </form>
  );
}
