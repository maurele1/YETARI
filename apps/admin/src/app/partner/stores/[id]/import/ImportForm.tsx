'use client';

import { useActionState, useState } from 'react';
import { Feedback } from '../../../../../components/Feedback';
import { btn, field } from '../../../../../components/partner/styles';
import { importAction, type ImportState } from '../../../actions';

type Labels = Record<'file' | 'reason' | 'preview' | 'apply' | 'applied' | 'summary' | 'errors' | 'line' | 'column' | 'problem' | 'noErrors' | 'chooseAgain', string>;

/** Choose a file, see what would change and every error by line, then apply that same file (§16.15). */
export function ImportForm({ storeId, labels, codeLabels }: { storeId: string; labels: Labels; codeLabels: Record<string, string> }) {
  const [state, action, busy] = useActionState<ImportState, FormData>(importAction, { ok: null });
  const [reason, setReason] = useState('');
  const p = state.preview;
  const canApply = p && !p.applied && p.errors.length === 0 && state.file;
  return (
    <div className="flex flex-col gap-4">
      <form action={action} className="flex flex-wrap items-end gap-2">
        <input type="hidden" name="storeId" value={storeId} />
        <label className="flex flex-col gap-1 text-bodySmall">
          <span>{labels.file}</span>
          <input type="file" name="file" accept=".csv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" required={!canApply} className="text-bodySmall" />
        </label>
        <input name="reason" value={reason} onChange={(e) => setReason(e.target.value)} required maxLength={500} placeholder={labels.reason} aria-label={labels.reason} className={field} />
        <button name="apply" value="0" disabled={busy} className={`${btn.secondary} rounded-md px-3 py-2 text-bodySmall font-semibold disabled:opacity-60`}>
          {labels.preview}
        </button>
        {canApply ? (
          <button name="apply" value="1" disabled={busy} className={`${btn.primary} rounded-md px-3 py-2 text-bodySmall font-semibold disabled:opacity-60`}>
            {labels.apply} ({state.name})
          </button>
        ) : null}
      </form>
      {state.ok === false && state.message ? <Feedback kind="error">{state.message}</Feedback> : null}
      {p ? (
        <div className="flex flex-col gap-3">
          {p.applied ? <Feedback kind="success">{labels.applied}</Feedback> : null}
          <p className="text-bodySmall">
            {labels.summary
              .replace('{rows}', String(p.rows))
              .replace('{productsCreated}', String(p.productsCreated))
              .replace('{productsUpdated}', String(p.productsUpdated))
              .replace('{variantsCreated}', String(p.variantsCreated))
              .replace('{variantsUpdated}', String(p.variantsUpdated))
              .replace('{priceChanges}', String(p.priceChanges))
              .replace('{stockChanges}', String(p.stockChanges))}
          </p>
          {p.errors.length === 0 && !p.applied ? <Feedback kind="success">{labels.noErrors}</Feedback> : null}
          {p.errors.length === 0 && !p.applied && !state.file ? <p className="text-bodySmall">{labels.chooseAgain}</p> : null}
          {p.errors.length > 0 ? (
            <>
              <Feedback kind="error">{labels.errors.replace('{count}', String(p.errors.length))}</Feedback>
              <table className="text-bodySmall w-full">
                <thead className="text-left">
                  <tr>
                    <th className="p-1">{labels.line}</th>
                    <th className="p-1">{labels.column}</th>
                    <th className="p-1">{labels.problem}</th>
                  </tr>
                </thead>
                <tbody>
                  {p.errors.map((e, i) => (
                    <tr key={i} className="border-border-subtle border-t">
                      <td className="p-1">{e.line}</td>
                      <td className="p-1">{e.field}</td>
                      <td className="p-1">{codeLabels[e.code] ?? e.code}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
