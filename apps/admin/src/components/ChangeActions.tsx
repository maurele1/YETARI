'use client';

import { useActionState } from 'react';
import { decideChange, rollbackChange, setModule, type ActionState } from '../app/actions';
import { Feedback } from './Feedback';

const input = 'bg-surface-card border-border-subtle rounded-sm border px-2 py-1 text-bodySmall';

export type ChangeKind = 'rule' | 'price' | 'matrix';

export function DecisionForm({
  id,
  kind = 'rule',
  labels,
}: {
  id: string;
  kind?: ChangeKind;
  labels: { reason: string; approve: string; reject: string; errorTitle: string; done: string };
}) {
  const [state, action, busy] = useActionState<ActionState, FormData>(decideChange, { ok: null });
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="kind" value={kind} />
      <input
        name="reason"
        required
        placeholder={labels.reason}
        aria-label={labels.reason}
        className={input}
      />
      <button
        name="decision"
        value="approve"
        disabled={busy}
        className="bg-brand-gold text-text-onGold rounded-md px-3 py-1 font-semibold"
      >
        {labels.approve}
      </button>
      <button
        name="decision"
        value="reject"
        disabled={busy}
        className="border-brand-navy text-brand-navy rounded-md border px-3 py-1"
      >
        {labels.reject}
      </button>
      {state.ok === true ? <Feedback kind="success">{labels.done}</Feedback> : null}
      {state.ok === false ? (
        <Feedback kind="error">
          {labels.errorTitle} : {state.message}
        </Feedback>
      ) : null}
    </form>
  );
}

export function RollbackForm({
  id,
  kind = 'rule',
  labels,
}: {
  id: string;
  kind?: ChangeKind;
  labels: { reason: string; rollback: string; errorTitle: string; done: string };
}) {
  const [state, action, busy] = useActionState<ActionState, FormData>(rollbackChange, { ok: null });
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="kind" value={kind} />
      <input
        name="reason"
        required
        placeholder={labels.reason}
        aria-label={labels.reason}
        className={`${input} w-40`}
      />
      <button
        disabled={busy}
        className="border-brand-navy text-brand-navy rounded-md border px-3 py-1 text-bodySmall"
      >
        {labels.rollback}
      </button>
      {state.ok === true ? <Feedback kind="success">{labels.done}</Feedback> : null}
      {state.ok === false ? (
        <Feedback kind="error">
          {labels.errorTitle} : {state.message}
        </Feedback>
      ) : null}
    </form>
  );
}

export function ModuleForm({
  id,
  scopeLevel,
  scopeId,
  current,
  labels,
}: {
  id: string;
  scopeLevel: string;
  scopeId: string;
  current: string;
  labels: {
    inherit: string;
    reason: string;
    apply: string;
    errorTitle: string;
    done: string;
    affected: string;
  };
}) {
  const [state, action, busy] = useActionState<ActionState, FormData>(setModule, { ok: null });
  return (
    <form action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="scopeLevel" value={scopeLevel} />
      <input type="hidden" name="scopeId" value={scopeId} />
      <select name="state" defaultValue={current} aria-label="state" className={input}>
        <option value="ON">ON</option>
        <option value="OFF">OFF</option>
        <option value="DRAIN">DRAIN</option>
        {scopeLevel !== 'PLATFORM' ? <option value="INHERIT">{labels.inherit}</option> : null}
      </select>
      <input
        name="reason"
        required
        placeholder={labels.reason}
        aria-label={labels.reason}
        className={`${input} w-44`}
      />
      <button
        disabled={busy}
        className="bg-brand-gold text-text-onGold rounded-md px-3 py-1 text-bodySmall font-semibold"
      >
        {labels.apply}
      </button>
      {state.ok === true ? (
        <Feedback kind="success">
          {labels.done}
          {state.affected && state.affected.length > 0
            ? ` ${labels.affected} ${state.affected.join(', ')}`
            : ''}
        </Feedback>
      ) : null}
      {state.ok === false ? (
        <Feedback kind="error">
          {labels.errorTitle} : {state.message}
        </Feedback>
      ) : null}
    </form>
  );
}
