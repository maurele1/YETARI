'use server';

import { revalidatePath } from 'next/cache';
import { adminApi } from '../lib/api';
import type { RuleChange } from '../lib/types';

export interface ActionState {
  ok: boolean | null;
  message?: string;
  pending?: boolean;
  affected?: string[];
}

/** Builds the typed value from the form, based on the rule type. */
function parseValue(type: string, raw: FormData): unknown {
  if (raw.get('clear') === 'on') return null;
  const v = String(raw.get('value') ?? '').trim();
  switch (type) {
    case 'integer':
    case 'duration':
    case 'percentage':
      return v === '' ? undefined : Number(v);
    case 'boolean':
      return v === 'true';
    case 'list':
      return v
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);
    case 'money':
      return { amountMinor: v };
    case 'notice':
      return {
        messageFr: String(raw.get('messageFr') ?? ''),
        messageEn: String(raw.get('messageEn') ?? ''),
        expectedEndAt: String(raw.get('expectedEndAt') ?? '')
          ? new Date(String(raw.get('expectedEndAt'))).toISOString()
          : null,
      };
    default:
      return v;
  }
}

function parseWindow(raw: FormData) {
  if (raw.get('useWindow') !== 'on') return null;
  return {
    days: raw.getAll('days').map((d) => Number(d)),
    start: String(raw.get('start') ?? ''),
    end: String(raw.get('end') ?? ''),
  };
}

export async function changeRule(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const key = String(formData.get('key'));
  const effective = String(formData.get('effectiveFrom') ?? '');
  const res = await adminApi<RuleChange>(`/v1/admin/rules/${encodeURIComponent(key)}/changes`, {
    method: 'POST',
    body: {
      scopeLevel: formData.get('scopeLevel'),
      scopeId: formData.get('scopeId'),
      value: parseValue(String(formData.get('type')), formData),
      timeWindow: parseWindow(formData),
      effectiveFrom: effective ? new Date(effective).toISOString() : undefined,
      reason: formData.get('reason'),
    },
  });
  revalidatePath(`/rules/${key}`);
  return res.ok
    ? { ok: true, pending: res.data.status === 'PENDING_APPROVAL' }
    : { ok: false, message: res.message ?? `HTTP ${res.status}` };
}

/** Where a change lives: Rules center, Pricing center, or a neighbourhood grid version. */
const CHANGE_PATHS = {
  rule: { api: '/v1/admin/rules/changes', page: '/rules' },
  price: { api: '/v1/admin/pricing/changes', page: '/pricing' },
  matrix: { api: '/v1/admin/pricing/matrix-versions', page: '/pricing' },
} as const;
const changePath = (formData: FormData) => CHANGE_PATHS[(String(formData.get('kind') ?? 'rule') as keyof typeof CHANGE_PATHS)] ?? CHANGE_PATHS.rule;

export async function decideChange(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const id = String(formData.get('id'));
  const where = changePath(formData);
  const decision = String(formData.get('decision')) === 'reject' ? 'reject' : 'approve';
  const res = await adminApi(`${where.api}/${encodeURIComponent(id)}/${decision}`, {
    method: 'POST',
    body: { reason: formData.get('reason') },
  });
  revalidatePath(where.page, 'layout');
  return res.ok ? { ok: true } : { ok: false, message: res.message ?? `HTTP ${res.status}` };
}

export async function rollbackChange(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const id = String(formData.get('id'));
  const where = changePath(formData);
  const res = await adminApi(`${where.api}/${encodeURIComponent(id)}/rollback`, {
    method: 'POST',
    body: { reason: formData.get('reason') },
  });
  revalidatePath(where.page, 'layout');
  return res.ok ? { ok: true } : { ok: false, message: res.message ?? `HTTP ${res.status}` };
}

export async function setModule(_prev: ActionState, formData: FormData): Promise<ActionState> {
  const id = String(formData.get('id'));
  const state = String(formData.get('state'));
  const res = await adminApi<{ affectedDependents: string[] }>(`/v1/admin/modules/${id}`, {
    method: 'POST',
    body: {
      scopeLevel: formData.get('scopeLevel'),
      scopeId: formData.get('scopeId'),
      state: state === 'INHERIT' ? null : state,
      reason: formData.get('reason'),
    },
  });
  revalidatePath('/modules');
  return res.ok
    ? { ok: true, affected: res.data.affectedDependents }
    : { ok: false, message: res.message ?? `HTTP ${res.status}` };
}
