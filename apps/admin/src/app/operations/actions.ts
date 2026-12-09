'use server';

import { revalidatePath } from 'next/cache';
import { adminApi, type ApiResult } from '../../lib/api';

export interface OpsFormState {
  ok: boolean | null;
  message?: string;
}

/** Dispatch tools, rider approval and vehicle, merchant decisions, exceptions and support cancellations (§9, §16.5, §16.15, §16.26, §16.27, §16.28). The API checks dispatch.EDIT / riders.EDIT / merchants.* in scope and audits each one. */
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
    case 'riderVehicle':
      r = await adminApi(`/v1/admin/riders/${id}/vehicle`, { method: 'PUT', body: { vehicleType: String(form.get('vehicleType')), equipment: form.getAll('equipment').map(String), reason } });
      break;
    case 'resolveIssue':
      r = await adminApi(`/v1/admin/issues/${id}/resolve`, { method: 'POST', body: { resolution: reason } });
      break;
    case 'reissueCode':
      r = await adminApi(`/v1/admin/orders/${id}/handover-code/reissue`, { method: 'POST', body: { reason } });
      break;
    case 'supportCancel':
      // Support says whose fault it is and may waive the customer's fee (§16.26); the API applies the policy.
      r = await adminApi(`/v1/orders/${id}/transitions`, { method: 'POST', body: { machine: 'FULFILMENT', to: 'CANCELLED', as: 'SUPPORT', reason, fault: String(form.get('fault')), waiveFee: form.get('waiveFee') === 'on' } });
      break;
    default:
      return { ok: false };
  }
  revalidatePath('/exceptions');
  revalidatePath('/operations');
  revalidatePath('/riders');
  revalidatePath('/merchants');
  return r.ok ? { ok: true } : { ok: false, message: r.message };
}
