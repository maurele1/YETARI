'use client';

import { useActionState } from 'react';
import { changeRule, type ActionState } from '../app/actions';
import type { RuleDefinition, ScopeLevel } from '../lib/types';
import { Feedback } from './Feedback';

export interface RuleFormLabels {
  newValue: string;
  clear: string;
  effectiveFrom: string;
  timeWindow: string;
  days: string;
  start: string;
  end: string;
  reason: string;
  submit: string;
  saved: string;
  pendingSaved: string;
  errorTitle: string;
  dayNames: readonly string[];
}

const input = 'bg-surface-card border-border-subtle rounded-sm border px-2 py-1';

export function RuleChangeForm({
  def,
  scopeLevel,
  scopeId,
  labels,
}: {
  def: RuleDefinition;
  scopeLevel: ScopeLevel;
  scopeId: string;
  labels: RuleFormLabels;
}) {
  const [state, action, busy] = useActionState<ActionState, FormData>(changeRule, { ok: null });
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="key" value={def.key} />
      <input type="hidden" name="type" value={def.type} />
      <input type="hidden" name="scopeLevel" value={scopeLevel} />
      <input type="hidden" name="scopeId" value={scopeId} />
      <ValueInput def={def} label={labels.newValue} />
      {scopeLevel !== 'PLATFORM' ? (
        <label className="flex items-center gap-2 text-bodySmall">
          <input type="checkbox" name="clear" /> {labels.clear}
        </label>
      ) : null}
      {def.allowTimeWindows ? (
        <fieldset className="border-border-subtle flex flex-wrap items-center gap-3 rounded-md border p-3">
          <legend className="text-bodySmall">
            <label className="flex items-center gap-2">
              <input type="checkbox" name="useWindow" /> {labels.timeWindow}
            </label>
          </legend>
          <span className="text-caption">{labels.days}</span>
          {labels.dayNames.map((d, i) => (
            <label key={d} className="flex items-center gap-1 text-caption">
              <input type="checkbox" name="days" value={i + 1} /> {d}
            </label>
          ))}
          <label className="flex items-center gap-1 text-caption">
            {labels.start} <input type="time" name="start" className={input} />
          </label>
          <label className="flex items-center gap-1 text-caption">
            {labels.end} <input type="time" name="end" className={input} />
          </label>
        </fieldset>
      ) : null}
      <label className="flex flex-col text-bodySmall">
        {labels.effectiveFrom}
        <input type="datetime-local" name="effectiveFrom" className={`${input} w-64`} />
      </label>
      <label className="flex flex-col text-bodySmall">
        {labels.reason}
        <input name="reason" required minLength={3} className={input} />
      </label>
      <div>
        <button
          disabled={busy}
          className="bg-brand-gold text-text-onGold rounded-md px-5 py-2 font-semibold disabled:opacity-50"
        >
          {labels.submit}
        </button>
      </div>
      {state.ok === true ? (
        <Feedback kind={state.pending ? 'pending' : 'success'}>
          {state.pending ? labels.pendingSaved : labels.saved}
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

function ValueInput({ def, label }: { def: RuleDefinition; label: string }) {
  const cls = `${input} w-64`;
  switch (def.type) {
    case 'boolean':
      return (
        <label className="flex flex-col text-bodySmall">
          {label}
          <select name="value" className={cls} defaultValue={String(def.default)}>
            <option value="true">ON / Oui</option>
            <option value="false">OFF / Non</option>
          </select>
        </label>
      );
    case 'enum':
      return (
        <label className="flex flex-col text-bodySmall">
          {label}
          <select name="value" className={cls} defaultValue={String(def.default)}>
            {def.options?.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </label>
      );
    case 'notice':
      return (
        <div className="flex flex-col gap-2 text-bodySmall">
          <label className="flex flex-col">
            Message (FR)
            <input name="messageFr" className={input} />
          </label>
          <label className="flex flex-col">
            Message (EN)
            <input name="messageEn" className={input} />
          </label>
          <label className="flex flex-col">
            ⏱
            <input type="datetime-local" name="expectedEndAt" className={cls} />
          </label>
        </div>
      );
    case 'money':
      return (
        <label className="flex flex-col text-bodySmall">
          {label} ({def.minMinor}–{def.maxMinor})
          <input name="value" inputMode="numeric" pattern="\d+" className={cls} />
        </label>
      );
    case 'list':
      return (
        <label className="flex flex-col text-bodySmall">
          {label}
          <input name="value" className={cls} />
        </label>
      );
    default:
      return (
        <label className="flex flex-col text-bodySmall">
          {label} ({def.min}–{def.max}
          {def.type === 'duration' ? ' s' : def.type === 'percentage' ? ' bps' : ''})
          <input name="value" type="number" step={1} min={def.min} max={def.max} className={cls} />
        </label>
      );
  }
}
