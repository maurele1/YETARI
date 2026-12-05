'use client';

import { useActionState, useState } from 'react';
import { Feedback } from '../../../../../components/Feedback';
import { btn, field } from '../../../../../components/partner/styles';
import { partnerAction, type PartnerFormState } from '../../../actions';

interface Change {
  variantId: string;
  sku: string;
  name: { fr: string; en: string };
  options: Record<string, string>;
  from: string;
  to: string;
  problem: string | null;
}

type Labels = Record<'mode' | 'percent' | 'fixed' | 'value' | 'category' | 'allProducts' | 'reason' | 'preview' | 'apply' | 'applied' | 'product' | 'from' | 'to' | 'problems', string>;

/** Raise or lower many prices: preview every change, then apply (§16.15). */
export function BulkPriceForm({ storeId, lang, labels, problemLabels }: { storeId: string; lang: 'fr' | 'en'; labels: Labels; problemLabels: Record<string, string> }) {
  const [state, action, busy] = useActionState<PartnerFormState, FormData>(partnerAction, { ok: null });
  // Controlled, so the previewed values stay in place for "apply".
  const [v, setV] = useState({ mode: 'PERCENT', value: '', category: '', reason: '' });
  const set = (k: keyof typeof v) => (e: { target: { value: string } }) => setV({ ...v, [k]: e.target.value });
  const result = state.result as { applied: boolean; changes: Change[]; errors: number } | undefined;
  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="op" value="bulkPrice" />
        <input type="hidden" name="id" value={storeId} />
        <select name="mode" value={v.mode} onChange={set('mode')} className={field} aria-label={labels.mode}>
          <option value="PERCENT">{labels.percent}</option>
          <option value="FIXED">{labels.fixed}</option>
        </select>
        <input name="value" value={v.value} onChange={set('value')} required inputMode="decimal" pattern="-?\d+(\.\d{1,2})?" placeholder={labels.value} aria-label={labels.value} className={`${field} w-32`} />
        <input name="category" value={v.category} onChange={set('category')} placeholder={labels.allProducts} aria-label={labels.category} className={field} />
        <input name="reason" value={v.reason} onChange={set('reason')} required maxLength={500} placeholder={labels.reason} aria-label={labels.reason} className={field} />
        <button name="apply" value="0" disabled={busy} className={`${btn.secondary} rounded-md px-3 py-2 text-bodySmall font-semibold disabled:opacity-60`}>
          {labels.preview}
        </button>
        <button name="apply" value="1" disabled={busy || !result || result.applied || result.errors > 0} className={`${btn.primary} rounded-md px-3 py-2 text-bodySmall font-semibold disabled:opacity-60`}>
          {labels.apply}
        </button>
      </form>
      {state.ok === false && state.message ? <Feedback kind="error">{state.message}</Feedback> : null}
      {result?.applied ? <Feedback kind="success">{labels.applied}</Feedback> : null}
      {result && result.errors > 0 ? <Feedback kind="error">{labels.problems.replace('{count}', String(result.errors))}</Feedback> : null}
      {result ? (
        <div className="max-h-96 overflow-auto">
          <table className="text-bodySmall w-full">
            <thead className="text-left">
              <tr>
                <th className="p-1">{labels.product}</th>
                <th className="p-1">{labels.from}</th>
                <th className="p-1">{labels.to}</th>
                <th className="p-1" />
              </tr>
            </thead>
            <tbody>
              {result.changes.map((c) => (
                <tr key={c.variantId} className="border-border-subtle border-t">
                  <td className="p-1">
                    {lang === 'en' ? c.name.en : c.name.fr} {Object.values(c.options).join(' / ')} <span className="text-text-secondary">{c.sku}</span>
                  </td>
                  <td className="p-1">{c.from}</td>
                  <td className="p-1 font-semibold">{c.to}</td>
                  <td className="text-status-error p-1">{c.problem ? (problemLabels[c.problem] ?? c.problem) : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
