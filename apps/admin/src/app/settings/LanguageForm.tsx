'use client';

import { useActionState } from 'react';
import { Feedback } from '../../components/Feedback';
import { changeLanguage, type FormState } from './actions';

export function LanguageForm({
  current,
  options,
  labels,
}: {
  current: string;
  options: { code: string; name: string }[];
  labels: { language: string; save: string; saved: string };
}) {
  const [state, action, busy] = useActionState<FormState, FormData>(changeLanguage, { ok: null });
  return (
    <form action={action} className="flex flex-wrap items-end gap-3">
      <label className="flex flex-col gap-1">
        <span className="text-label font-semibold">{labels.language}</span>
        <select name="language" defaultValue={current} className="bg-surface-card border-border-subtle rounded-md border px-3 py-2">
          {options.map((o) => (
            <option key={o.code} value={o.code}>
              {o.name}
            </option>
          ))}
        </select>
      </label>
      <button disabled={busy} className="bg-brand-gold text-text-onGold rounded-md px-4 py-2 font-semibold">
        {labels.save}
      </button>
      {state.ok === true ? <Feedback kind="success">{labels.saved}</Feedback> : null}
      {state.ok === false ? <Feedback kind="error">{state.message}</Feedback> : null}
    </form>
  );
}
