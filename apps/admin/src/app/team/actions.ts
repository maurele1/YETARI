'use server';

import { revalidatePath } from 'next/cache';
import { adminApi } from '../../lib/api';
import { getTranslator } from '../i18n';

export interface TeamFormState {
  ok: boolean | null;
  message?: string;
  pending?: boolean;
}

function grantFrom(position: FormDataEntryValue | null, scope: FormDataEntryValue | null) {
  const [scopeType, scopeId] = String(scope ?? 'PLATFORM|*').split('|');
  return { staffRoleId: String(position ?? ''), scopeType, scopeId };
}

function endsAt(form: FormData): string | null {
  const v = String(form.get('accessEndsAt') ?? '');
  return v ? new Date(v).toISOString() : null;
}

/**
 * Every Team page form goes through here. The API decides what the person
 * may do (scope, "no more than you hold", Owner confirmation, last Owner).
 */
export async function teamAction(_prev: TeamFormState, form: FormData): Promise<TeamFormState> {
  const op = String(form.get('op'));
  const reason = form.get('reason');
  const id = encodeURIComponent(String(form.get('id') ?? ''));
  let r;
  switch (op) {
    case 'invite': {
      const contact = String(form.get('contact') ?? '').trim();
      r = await adminApi<{ status: string }>('/v1/admin/team/invites', {
        method: 'POST',
        body: {
          displayName: form.get('displayName'),
          ...(contact.includes('@') ? { email: contact } : { phone: contact }),
          language: form.get('language') || undefined,
          grants: [grantFrom(form.get('position'), form.get('scope'))],
          accessEndsAt: endsAt(form),
          reason,
        },
      });
      if (r.ok) {
        revalidatePath('/team');
        return { ok: true, pending: r.data.status === 'AWAITING_OWNER_CONFIRMATION' };
      }
      break;
    }
    case 'confirmInvite':
    case 'revokeInvite':
      r = await adminApi(`/v1/admin/team/invites/${id}/${op === 'confirmInvite' ? 'confirm' : 'revoke'}`, { method: 'POST', body: { reason } });
      break;
    case 'approveChange':
    case 'rejectChange':
      r = await adminApi(`/v1/admin/team/access-changes/${id}/${op === 'approveChange' ? 'approve' : 'reject'}`, { method: 'POST', body: { reason } });
      break;
    case 'suspend':
    case 'reactivate':
    case 'remove':
      r = await adminApi(`/v1/admin/team/members/${id}/${op}`, { method: 'POST', body: { reason } });
      break;
    case 'access': {
      const keep = form.getAll('keep').map((v) => {
        const [staffRoleId, scopeType, scopeId] = String(v).split('|');
        return { staffRoleId, scopeType, scopeId };
      });
      const grants = form.get('position') ? [...keep, grantFrom(form.get('position'), form.get('scope'))] : keep;
      r = await adminApi<{ status: string }>(`/v1/admin/team/members/${id}/access`, {
        method: 'PUT',
        body: { grants, accessEndsAt: endsAt(form), reason },
      });
      if (r.ok) {
        revalidatePath('/team', 'layout');
        return { ok: true, pending: r.data.status === 'PENDING_OWNER_CONFIRMATION' };
      }
      break;
    }
    case 'role': {
      const roleId = String(form.get('id') ?? '');
      const limit = String(form.get('refundLimit') ?? '').trim();
      r = await adminApi(roleId ? `/v1/admin/team/roles/${encodeURIComponent(roleId)}` : '/v1/admin/team/roles', {
        method: roleId ? 'PUT' : 'POST',
        body: {
          nameFr: form.get('nameFr'),
          nameEn: form.get('nameEn'),
          permissions: form.getAll('permissions').map(String),
          moneyLimits: limit ? { refunds: { XAF: limit } } : {},
          requiresOwnerConfirmation: form.get('requiresOwnerConfirmation') === 'on',
          reason,
        },
      });
      break;
    }
    default:
      return { ok: false, message: (await getTranslator()).t('errors.generic') };
  }
  revalidatePath('/team', 'layout');
  return r.ok ? { ok: true } : { ok: false, message: r.message };
}
