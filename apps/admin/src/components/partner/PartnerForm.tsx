'use client';

import { useActionState, type ReactNode } from 'react';
import { partnerAction, type PartnerFormState } from '../../app/partner/actions';
import { Feedback } from '../Feedback';
import { btn, field } from './styles';


/** A portal form: hidden op/id, fields, optional reason, submit; the result shows under it (§2B.2). */
export function PartnerForm({
  op,
  id,
  hidden,
  children,
  submit,
  tone = 'primary',
  reason,
  labels,
  className = 'flex flex-wrap items-end gap-2',
  encType,
}: {
  op: string;
  id?: string;
  hidden?: Record<string, string | string[]>;
  children?: ReactNode;
  submit: string;
  tone?: keyof typeof btn;
  /** Show a reason field ("required" when the API needs one). */
  reason?: 'required' | 'optional';
  labels: { reason?: string; done: string };
  className?: string;
  encType?: 'multipart/form-data';
}) {
  const [state, action, busy] = useActionState<PartnerFormState, FormData>(partnerAction, { ok: null });
  return (
    <form action={action} className={className} encType={encType}>
      <input type="hidden" name="op" value={op} />
      {id ? <input type="hidden" name="id" value={id} /> : null}
      {Object.entries(hidden ?? {}).flatMap(([k, v]) => (Array.isArray(v) ? v : [v]).map((x, i) => <input key={`${k}-${i}`} type="hidden" name={k} value={x} />))}
      {children}
      {reason ? (
        <input name="reason" required={reason === 'required'} minLength={reason === 'required' ? 1 : undefined} maxLength={500} placeholder={labels.reason} aria-label={labels.reason} className={field} />
      ) : null}
      <button disabled={busy} className={`${btn[tone]} rounded-md px-3 py-2 text-bodySmall font-semibold disabled:opacity-60`}>
        {submit}
      </button>
      {state.ok === true ? <Feedback kind="success">{labels.done}</Feedback> : null}
      {state.ok === false && state.message ? <Feedback kind="error">{state.message}</Feedback> : null}
    </form>
  );
}
