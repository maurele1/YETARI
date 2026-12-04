'use server';

import { revalidatePath } from 'next/cache';
import { adminApi } from '../../lib/api';
import type { PriceChange, PriceField } from '../../lib/pricing';
import type { ActionState } from '../actions';

export interface PriceActionState extends ActionState {
  /** The value is outside the usual range: the form asks to confirm it. */
  guard?: boolean;
}

export interface SimulationState {
  ok: boolean | null;
  message?: string;
  result?: {
    affected: { zones: number; stores: number };
    results: Array<{
      distanceMeters: number | null;
      routeFallback?: boolean;
      error?: string;
      before?: { total: { amountMinor: string; currency: string }; lines: Array<{ kind: string; amount: { amountMinor: string } }> } | { error: string };
      after?: { total: { amountMinor: string; currency: string }; lines: Array<{ kind: string; amount: { amountMinor: string } }> } | { error: string };
    }>;
  };
}

export interface ImportState {
  ok: boolean | null;
  message?: string;
  saved?: boolean;
  pending?: boolean;
  preview?: { rows: Array<{ line: number; origin: string; destination: string; amountMinor: string | null; error: string | null }>; errors: number; cellCount?: number };
}

/** Reads one price value from the generated form (field names are `f.<name>`). */
function valueFrom(fields: PriceField[], form: FormData): Record<string, unknown> | null {
  if (form.get('clear') === 'on') return null;
  const value: Record<string, unknown> = {};
  for (const f of fields) {
    const raw = String(form.get(`f.${f.name}`) ?? '').trim();
    if (f.kind === 'bands') {
      // One band per line: "upToMeters amountMinor", e.g. "3000 500".
      const bands = raw
        .split('\n')
        .map((l) => l.trim())
        .filter(Boolean)
        .map((l) => {
          const [upTo = '', amount = ''] = l.split(/[\s;,]+/);
          return { upToMeters: Number(upTo), amountMinor: amount };
        });
      value[f.name] = bands.length ? bands : null;
    } else if (raw === '') {
      value[f.name] = null;
    } else if (f.kind === 'bps' || f.kind === 'integer') {
      value[f.name] = Number(raw);
    } else {
      value[f.name] = raw;
    }
  }
  return value;
}

function windowFrom(form: FormData) {
  if (form.get('useWindow') !== 'on') return null;
  return { days: form.getAll('days').map(Number), start: String(form.get('start') ?? ''), end: String(form.get('end') ?? '') };
}

const iso = (v: FormDataEntryValue | null) => (v && String(v) ? new Date(String(v)).toISOString() : undefined);

export async function changePrice(_prev: PriceActionState, form: FormData): Promise<PriceActionState> {
  const key = String(form.get('key'));
  const fields = JSON.parse(String(form.get('fields'))) as PriceField[];
  const custom = String(form.get('customLevel') ?? '');
  const res = await adminApi<PriceChange & { needsApproval: boolean }>(`/v1/admin/pricing/types/${encodeURIComponent(key)}/changes`, {
    method: 'POST',
    body: {
      scopeLevel: custom || form.get('scopeLevel'),
      scopeId: custom ? String(form.get('customId') ?? '').trim() : form.get('scopeId'),
      service: form.get('service') || '*',
      value: valueFrom(fields, form),
      timeWindow: windowFrom(form),
      effectiveFrom: iso(form.get('effectiveFrom')),
      effectiveTo: iso(form.get('effectiveTo')) ?? null,
      reason: form.get('reason'),
      confirmGuard: form.get('confirmGuard') === 'on',
    },
  });
  revalidatePath('/pricing', 'layout');
  if (res.ok) return { ok: true, pending: res.data.needsApproval };
  return { ok: false, message: res.message ?? `HTTP ${res.status}`, guard: res.code === 'PRICE_OUTSIDE_GUARD' };
}

export async function simulatePrice(_prev: SimulationState, form: FormData): Promise<SimulationState> {
  const fields = JSON.parse(String(form.get('fields'))) as PriceField[];
  const point = (name: string) => {
    const [lat = NaN, lng = NaN] = String(form.get(name) ?? '')
      .split(',')
      .map((x) => Number(x.trim()));
    return { lat, lng };
  };
  const res = await adminApi<SimulationState['result']>('/v1/admin/pricing/simulate', {
    method: 'POST',
    body: {
      priceType: form.get('key'),
      change: {
        scopeLevel: form.get('scopeLevel'),
        scopeId: form.get('scopeId'),
        service: form.get('service') || '*',
        value: valueFrom(fields, form),
        timeWindow: windowFrom(form),
      },
      samples: [
        {
          pickup: point('pickup'),
          dropoff: point('dropoff'),
          service: form.get('sampleService'),
          subtotalMinor: String(form.get('subtotal') || '0'),
          ...(iso(form.get('at')) ? { at: iso(form.get('at')) } : {}),
        },
      ],
    },
  });
  return res.ok ? { ok: true, result: res.data } : { ok: false, message: res.message ?? `HTTP ${res.status}` };
}

export async function saveMatrix(_prev: ActionState, form: FormData): Promise<PriceActionState> {
  const cityId = String(form.get('cityId'));
  const service = String(form.get('service'));
  const cells: Array<{ originZoneId: string; destinationZoneId: string; amountMinor: string }> = [];
  for (const [name, raw] of form.entries()) {
    if (!name.startsWith('cell.')) continue;
    const amount = String(raw).trim();
    if (!amount) continue;
    const [, originZoneId = '', destinationZoneId = ''] = name.split('.');
    cells.push({ originZoneId, destinationZoneId, amountMinor: amount });
  }
  const res = await adminApi<{ needsApproval: boolean }>(`/v1/admin/pricing/matrix/${encodeURIComponent(cityId)}/${encodeURIComponent(service)}`, {
    method: 'PUT',
    body: { cells, reason: form.get('reason'), effectiveFrom: iso(form.get('effectiveFrom')), confirmGuard: form.get('confirmGuard') === 'on' },
  });
  revalidatePath('/pricing/matrix');
  if (res.ok) return { ok: true, pending: res.data.needsApproval };
  return { ok: false, message: res.message ?? `HTTP ${res.status}`, guard: res.code === 'PRICE_OUTSIDE_GUARD' };
}

/** Preview first; import only when asked and the preview has no errors (§16.38). */
export async function importMatrix(_prev: ImportState, form: FormData): Promise<ImportState> {
  const cityId = String(form.get('cityId'));
  const service = String(form.get('service'));
  const file = form.get('file');
  const csv = file instanceof File && file.size > 0 ? await file.text() : String(form.get('csv') ?? '');
  const apply = form.get('intent') === 'import';
  const base = `/v1/admin/pricing/matrix/${encodeURIComponent(cityId)}/${encodeURIComponent(service)}/import`;
  const body = { csv, mode: form.get('mode') === 'REPLACE' ? 'REPLACE' : 'MERGE', reason: String(form.get('reason') ?? ''), confirmGuard: form.get('confirmGuard') === 'on' };
  const res = await adminApi<ImportState['preview'] & { saved?: boolean; version?: { needsApproval: boolean } }>(apply ? base : `${base}/preview`, { method: 'POST', body });
  if (!res.ok) return { ok: false, message: res.message ?? `HTTP ${res.status}` };
  if (apply) revalidatePath('/pricing/matrix');
  return { ok: true, saved: Boolean(res.data?.saved), pending: Boolean(res.data?.version?.needsApproval), preview: res.data ?? undefined };
}
