'use server';

import { revalidatePath } from 'next/cache';
import { adminApi, type ApiResult } from '../../lib/api';

export interface OpsFormState {
  ok: boolean | null;
  message?: string;
}

/** Dispatch tools, rider approval and merchant decisions (§9, §16.5, §16.15). The API checks dispatch.EDIT / riders.EDIT / merchants.* in scope and audits each one. */
export async function opsAction(_prev: OpsFormState, form: FormData): Promise<OpsFormState> {
  const op = String(form.get('op'));
  const id = encodeURIComponent(String(form.get('id') ?? '').trim());
  const reason = String(form.get('reason') ?? '').trim();
  let r: ApiResult<unknown>;
  switch (op) {
    case 'dispatch':
      r = await adminApi(`/v1/admin/orders/${id}/dispatch`, { method: 'POST', body: { riderId: String(form.get('riderId') ?? ''), reason } });
      break;
    case 'release':
      r = await adminApi(`/v1/admin/orders/${id}/release`, { method: 'POST', body: { reason } });
      break;
    case 'riderApproval':
      r = await adminApi(`/v1/admin/riders/${id}/approval`, { method: 'PUT', body: { status: String(form.get('status')), reason } });
      break;
    case 'merchantStatus':
      r = await adminApi(`/v1/admin/merchants/${id}/status`, { method: 'PATCH', body: { status: String(form.get('status')), reason } });
      break;
    case 'storeStatus':
      r = await adminApi(`/v1/admin/stores/${id}/status`, { method: 'POST', body: { status: String(form.get('status')), reason } });
      break;
    default:
      return { ok: false };
  }
  revalidatePath('/operations');
  revalidatePath('/riders');
  revalidatePath('/merchants');
  return r.ok ? { ok: true } : { ok: false, message: r.message };
}
