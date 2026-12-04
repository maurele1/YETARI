'use client';

import { useActionState } from 'react';
import {
  changePrice,
  importMatrix,
  saveMatrix,
  simulatePrice,
  type ImportState,
  type PriceActionState,
  type SimulationState,
} from '../app/pricing/actions';
import type { MatrixGrid, PriceField, PriceType, PriceValue } from '../lib/pricing';
import { formatMinor } from '../lib/pricing';
import type { ScopeLevel } from '../lib/types';
import { Feedback } from './Feedback';

const input = 'bg-surface-card border-border-subtle rounded-sm border px-2 py-1 text-bodySmall';
const primary = 'bg-brand-gold text-text-onGold rounded-md px-5 py-2 font-semibold disabled:opacity-50';
const secondary = 'border-brand-navy text-brand-navy rounded-md border px-4 py-2 text-bodySmall disabled:opacity-50';

export interface PriceFormLabels {
  newValue: string;
  clear: string;
  service: string;
  anyService: string;
  otherScope: string;
  otherScopeId: string;
  effectiveFrom: string;
  effectiveTo: string;
  timeWindow: string;
  days: string;
  start: string;
  end: string;
  reason: string;
  submit: string;
  saved: string;
  pendingSaved: string;
  confirmGuard: string;
  bandsHelp: string;
  optional: string;
  errorTitle: string;
  dayNames: readonly string[];
  lang: 'fr' | 'en';
}

/** Inputs generated from the price type's fields (§16.38: screens come from the registry). */
function FieldInputs({ fields, current, lang, bandsHelp, optional }: { fields: PriceField[]; current: PriceValue | null; lang: 'fr' | 'en'; bandsHelp: string; optional: string }) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {fields.map((f) => {
        const name = `f.${f.name}`;
        const value = current?.[f.name];
        const label = `${f.label[lang]}${f.optional ? ` (${optional})` : ''}`;
        switch (f.kind) {
          case 'enum':
            return (
              <label key={f.name} className="flex flex-col text-bodySmall">
                {label}
                <select name={name} defaultValue={String(value ?? f.options[0])} className={input}>
                  {f.options.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              </label>
            );
          case 'bands':
            return (
              <label key={f.name} className="flex flex-col text-bodySmall sm:col-span-2">
                {label}
                <textarea
                  name={name}
                  rows={3}
                  placeholder="3000 500"
                  defaultValue={((value as Array<{ upToMeters: number; amountMinor: string }> | null) ?? []).map((b) => `${b.upToMeters} ${b.amountMinor}`).join('\n')}
                  className={`${input} font-mono`}
                />
                <span className="text-caption text-text-secondary">{bandsHelp}</span>
              </label>
            );
          case 'money':
            return (
              <label key={f.name} className="flex flex-col text-bodySmall">
                {label} · {f.guardMin}–{f.guardMax}
                <input name={name} inputMode="numeric" pattern="-?\d+" defaultValue={value === null || value === undefined ? '' : String(value)} className={input} />
              </label>
            );
          case 'bps':
            return (
              <label key={f.name} className="flex flex-col text-bodySmall">
                {label} · bps (100 = 1 %) · {f.guardMin}–{f.guardMax}
                <input name={name} type="number" step={1} min={f.min} max={f.max} defaultValue={value === null || value === undefined ? '' : String(value)} className={input} />
              </label>
            );
          default:
            return (
              <label key={f.name} className="flex flex-col text-bodySmall">
                {label} ({f.unit[lang]})
                <input name={name} type="number" step={1} min={f.min} max={f.max} defaultValue={value === null || value === undefined ? '' : String(value)} className={input} />
              </label>
            );
        }
      })}
    </div>
  );
}

function WindowInputs({ labels }: { labels: PriceFormLabels }) {
  return (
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
  );
}

export function PriceChangeForm({
  def,
  current,
  scopeLevel,
  scopeId,
  labels,
}: {
  def: PriceType;
  current: PriceValue | null;
  scopeLevel: ScopeLevel;
  scopeId: string;
  labels: PriceFormLabels;
}) {
  const [state, action, busy] = useActionState<PriceActionState, FormData>(changePrice, { ok: null });
  const merchantLevels = def.scopes.filter((s) => s === 'MERCHANT_TYPE' || s === 'MERCHANT' || s === 'BRANCH');
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="key" value={def.key} />
      <input type="hidden" name="fields" value={JSON.stringify(def.fields)} />
      <input type="hidden" name="scopeLevel" value={scopeLevel} />
      <input type="hidden" name="scopeId" value={scopeId} />
      <p className="text-bodySmall font-semibold">{labels.newValue}</p>
      <FieldInputs fields={def.fields} current={current ?? def.default} lang={labels.lang} bandsHelp={labels.bandsHelp} optional={labels.optional} />
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col text-bodySmall">
          {labels.service}
          <select name="service" defaultValue="*" className={input}>
            <option value="*">{labels.anyService}</option>
            {def.services.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        {merchantLevels.length > 0 ? (
          <>
            <label className="flex flex-col text-bodySmall">
              {labels.otherScope}
              <select name="customLevel" defaultValue="" className={input}>
                <option value="">{scopeLevel}</option>
                {merchantLevels.map((l) => (
                  <option key={l} value={l}>
                    {l}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col text-bodySmall">
              {labels.otherScopeId}
              <input name="customId" placeholder="CM:RESTAURANT / uuid" className={`${input} w-72`} />
            </label>
          </>
        ) : null}
      </div>
      <label className="flex items-center gap-2 text-bodySmall">
        <input type="checkbox" name="clear" /> {labels.clear}
      </label>
      {def.allowTimeWindows ? <WindowInputs labels={labels} /> : null}
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col text-bodySmall">
          {labels.effectiveFrom}
          <input type="datetime-local" name="effectiveFrom" className={`${input} w-56`} />
        </label>
        <label className="flex flex-col text-bodySmall">
          {labels.effectiveTo}
          <input type="datetime-local" name="effectiveTo" className={`${input} w-56`} />
        </label>
      </div>
      <label className="flex flex-col text-bodySmall">
        {labels.reason}
        <input name="reason" required minLength={3} className={input} />
      </label>
      {state.guard ? (
        <label className="flex items-center gap-2 text-bodySmall font-semibold">
          <input type="checkbox" name="confirmGuard" /> {labels.confirmGuard}
        </label>
      ) : null}
      <div>
        <button disabled={busy} className={primary}>
          {labels.submit}
        </button>
      </div>
      {state.ok === true ? <Feedback kind={state.pending ? 'pending' : 'success'}>{state.pending ? labels.pendingSaved : labels.saved}</Feedback> : null}
      {state.ok === false ? (
        <Feedback kind="error">
          {labels.errorTitle} : {state.message}
        </Feedback>
      ) : null}
    </form>
  );
}

export interface SimulatorLabels {
  title: string;
  intro: string;
  pickup: string;
  dropoff: string;
  service: string;
  subtotal: string;
  at: string;
  run: string;
  before: string;
  after: string;
  difference: string;
  affected: string;
  zones: string;
  stores: string;
  fallback: string;
  errorTitle: string;
}

/** "What if": example quotes before and after a proposed value. Saves nothing. */
export function SimulatorForm({
  def,
  current,
  scopeLevel,
  scopeId,
  currency,
  labels,
  formLabels,
}: {
  def: PriceType;
  current: PriceValue | null;
  scopeLevel: ScopeLevel;
  scopeId: string;
  currency: string;
  labels: SimulatorLabels;
  formLabels: PriceFormLabels;
}) {
  const [state, action, busy] = useActionState<SimulationState, FormData>(simulatePrice, { ok: null });
  const lang = formLabels.lang;
  const result = state.result?.results[0];
  const total = (r: unknown) => (r && typeof r === 'object' && 'total' in r ? (r as { total: { amountMinor: string } }).total.amountMinor : null);
  const before = total(result?.before);
  const after = total(result?.after);
  return (
    <form action={action} className="flex flex-col gap-3">
      <p className="text-text-secondary text-bodySmall">{labels.intro}</p>
      <input type="hidden" name="key" value={def.key} />
      <input type="hidden" name="fields" value={JSON.stringify(def.fields)} />
      <input type="hidden" name="scopeLevel" value={scopeLevel} />
      <input type="hidden" name="scopeId" value={scopeId} />
      <input type="hidden" name="service" value="*" />
      <FieldInputs fields={def.fields} current={current ?? def.default} lang={lang} bandsHelp={formLabels.bandsHelp} optional={formLabels.optional} />
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col text-bodySmall">
          {labels.pickup}
          <input name="pickup" required placeholder="4.0511, 9.7679" className={`${input} w-44`} />
        </label>
        <label className="flex flex-col text-bodySmall">
          {labels.dropoff}
          <input name="dropoff" required placeholder="4.0450, 9.6950" className={`${input} w-44`} />
        </label>
        <label className="flex flex-col text-bodySmall">
          {labels.service}
          <select name="sampleService" defaultValue={def.services[0]} className={input}>
            {def.services.map((s) => (
              <option key={s} value={s}>
                {s}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col text-bodySmall">
          {labels.subtotal}
          <input name="subtotal" inputMode="numeric" pattern="\d+" defaultValue="5000" className={`${input} w-28`} />
        </label>
        <label className="flex flex-col text-bodySmall">
          {labels.at}
          <input type="datetime-local" name="at" className={`${input} w-56`} />
        </label>
      </div>
      <div>
        <button disabled={busy} className={secondary}>
          {labels.run}
        </button>
      </div>
      {state.ok === false ? (
        <Feedback kind="error">
          {labels.errorTitle} : {state.message}
        </Feedback>
      ) : null}
      {state.ok && result ? (
        <div className="bg-surface-page rounded-md p-3 text-bodySmall">
          {result.error ? (
            <Feedback kind="error">{result.error}</Feedback>
          ) : (
            <>
              <p>
                {labels.before} : <strong>{formatMinor(before, currency, lang)}</strong> · {labels.after} : <strong>{formatMinor(after, currency, lang)}</strong>
                {before && after ? ` · ${labels.difference} : ${formatMinor((BigInt(after) - BigInt(before)).toString(), currency, lang)}` : ''}
              </p>
              {result.routeFallback ? <p className="text-text-secondary">{labels.fallback}</p> : null}
            </>
          )}
          <p className="text-text-secondary">
            {labels.affected} : {state.result?.affected.zones} {labels.zones} · {state.result?.affected.stores} {labels.stores}
          </p>
        </div>
      ) : null}
    </form>
  );
}

export interface MatrixLabels {
  origin: string;
  reason: string;
  effectiveFrom: string;
  save: string;
  saved: string;
  pendingSaved: string;
  confirmGuard: string;
  missing: string;
  errorTitle: string;
  lang: 'fr' | 'en';
}

/** Neighbourhood × neighbourhood grid (§16.16). An empty cell falls back to the reverse direction. */
export function MatrixGridForm({ grid, cityId, service, labels }: { grid: MatrixGrid; cityId: string; service: string; labels: MatrixLabels }) {
  const [state, action, busy] = useActionState<PriceActionState, FormData>(saveMatrix, { ok: null });
  const cells = new Map((grid.current?.cells ?? []).map((c) => [`${c.originZoneId}.${c.destinationZoneId}`, c.amountMinor]));
  const missing = new Set(grid.missing.map((m) => `${m.originZoneId}.${m.destinationZoneId}`));
  const name = (z: MatrixGrid['zones'][number]) => (labels.lang === 'en' ? z.nameEn : z.nameFr);
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="cityId" value={cityId} />
      <input type="hidden" name="service" value={service} />
      <div className="overflow-x-auto">
        <table className="text-bodySmall">
          <thead>
            <tr>
              <th className="text-text-secondary px-2 py-1 text-left font-semibold">{labels.origin}</th>
              {grid.zones.map((z) => (
                <th key={z.id} scope="col" className="px-2 py-1 text-left font-semibold">
                  {name(z)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {grid.zones.map((o) => (
              <tr key={o.id}>
                <th scope="row" className="px-2 py-1 text-left font-semibold">
                  {name(o)}
                </th>
                {grid.zones.map((d) => {
                  const k = `${o.id}.${d.id}`;
                  return (
                    <td key={d.id} className="px-1 py-1">
                      <input
                        name={`cell.${k}`}
                        aria-label={`${name(o)} → ${name(d)}`}
                        inputMode="numeric"
                        pattern="\d+"
                        defaultValue={cells.get(k) ?? ''}
                        title={missing.has(k) ? labels.missing : undefined}
                        className={`${input} w-24 ${missing.has(k) ? 'border-status-error' : ''}`}
                      />
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col text-bodySmall">
          {labels.effectiveFrom}
          <input type="datetime-local" name="effectiveFrom" className={`${input} w-56`} />
        </label>
        <label className="flex flex-col text-bodySmall">
          {labels.reason}
          <input name="reason" required minLength={3} className={`${input} w-72`} />
        </label>
      </div>
      {state.guard ? (
        <label className="flex items-center gap-2 text-bodySmall font-semibold">
          <input type="checkbox" name="confirmGuard" /> {labels.confirmGuard}
        </label>
      ) : null}
      <div>
        <button disabled={busy || !grid.canEdit} className={primary}>
          {labels.save}
        </button>
      </div>
      {state.ok === true ? <Feedback kind={state.pending ? 'pending' : 'success'}>{state.pending ? labels.pendingSaved : labels.saved}</Feedback> : null}
      {state.ok === false ? (
        <Feedback kind="error">
          {labels.errorTitle} : {state.message}
        </Feedback>
      ) : null}
    </form>
  );
}

export interface ImportLabels {
  csv: string;
  file: string;
  mode: string;
  merge: string;
  replace: string;
  reason: string;
  preview: string;
  apply: string;
  line: string;
  rowsOk: string;
  errors: string;
  saved: string;
  pendingSaved: string;
  notSaved: string;
  confirmGuard: string;
  errorTitle: string;
  errorTexts: Record<string, string>;
}

export function MatrixImportForm({ cityId, service, labels }: { cityId: string; service: string; labels: ImportLabels }) {
  const [state, action, busy] = useActionState<ImportState, FormData>(importMatrix, { ok: null });
  return (
    <form action={action} className="flex flex-col gap-3">
      <input type="hidden" name="cityId" value={cityId} />
      <input type="hidden" name="service" value={service} />
      <label className="flex flex-col text-bodySmall">
        {labels.csv}
        <textarea name="csv" rows={5} placeholder={'origin,destination,amountMinor\nakwa,bonapriso,700'} className={`${input} font-mono`} />
      </label>
      <label className="flex flex-col text-bodySmall">
        {labels.file}
        <input type="file" name="file" accept=".csv,text/csv" className="text-bodySmall" />
      </label>
      <div className="flex flex-wrap gap-3">
        <label className="flex flex-col text-bodySmall">
          {labels.mode}
          <select name="mode" defaultValue="MERGE" className={input}>
            <option value="MERGE">{labels.merge}</option>
            <option value="REPLACE">{labels.replace}</option>
          </select>
        </label>
        <label className="flex flex-col text-bodySmall">
          {labels.reason}
          <input name="reason" className={`${input} w-72`} />
        </label>
      </div>
      <label className="flex items-center gap-2 text-bodySmall">
        <input type="checkbox" name="confirmGuard" /> {labels.confirmGuard}
      </label>
      <div className="flex flex-wrap gap-2">
        <button name="intent" value="preview" disabled={busy} className={secondary}>
          {labels.preview}
        </button>
        <button name="intent" value="import" disabled={busy} className={primary}>
          {labels.apply}
        </button>
      </div>
      {state.ok === false ? (
        <Feedback kind="error">
          {labels.errorTitle} : {state.message}
        </Feedback>
      ) : null}
      {state.ok && state.saved ? <Feedback kind={state.pending ? 'pending' : 'success'}>{state.pending ? labels.pendingSaved : labels.saved}</Feedback> : null}
      {state.ok && state.preview ? (
        <div className="text-bodySmall">
          <p>
            {state.preview.rows.filter((r) => !r.error).length} {labels.rowsOk} · {state.preview.errors} {labels.errors}
            {state.preview.errors > 0 && !state.saved ? ` · ${labels.notSaved}` : ''}
          </p>
          <ul className="mt-1">
            {state.preview.rows
              .filter((r) => r.error)
              .map((r) => (
                <li key={r.line} className="text-status-error">
                  {labels.line} {r.line} : {r.origin} → {r.destination} · {(labels.errorTexts[r.error as string] ?? r.error)}
                </li>
              ))}
          </ul>
        </div>
      ) : null}
    </form>
  );
}
