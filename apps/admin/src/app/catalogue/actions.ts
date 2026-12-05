'use server';

import { revalidatePath } from 'next/cache';
import { adminApi, type ApiResult } from '../../lib/api';

export interface CatalogueFormState {
  ok: boolean | null;
  message?: string;
}

/** Admin catalogue tools (§16.15). The API checks catalogue.* and merchants.APPROVE in the right scope. */
export async function catalogueAction(_prev: CatalogueFormState, form: FormData): Promise<CatalogueFormState> {
  const op = String(form.get('op'));
  const id = encodeURIComponent(String(form.get('id') ?? '').trim());
  const reason = String(form.get('reason') ?? '').trim();
  let r: ApiResult<unknown>;
  switch (op) {
    case 'product':
      r = await adminApi(`/v1/admin/catalogue/products/${id}/moderation`, { method: 'POST', body: { decision: form.get('decision'), reason } });
      break;
    case 'photo':
      r = await adminApi(`/v1/admin/media/${id}/decision`, { method: 'POST', body: { decision: form.get('decision'), reason } });
      break;
    case 'report':
      r = await adminApi(`/v1/admin/catalogue/reports/${id}`, { method: 'POST', body: { action: form.get('action'), reason } });
      break;
    case 'publish':
      r = await adminApi(`/v1/admin/catalogue/products/${id}/publish`, { method: 'POST', body: { published: form.get('published') === 'true', reason } });
      break;
    case 'verify':
      r = await adminApi(`/v1/admin/stores/${id}/verify`, { method: 'POST', body: { verified: form.get('verified') === 'true', reason } });
      break;
    case 'category':
      r = await adminApi(`/v1/admin/catalogue/categories/${encodeURIComponent(String(form.get('key') ?? ''))}`, {
        method: 'PUT',
        body: {
          nameFr: form.get('nameFr'),
          nameEn: form.get('nameEn'),
          merchantTypes: form.getAll('merchantType').map(String),
          position: Number(form.get('position') ?? 0),
          active: form.get('active') === 'on',
          reason,
        },
      });
      break;
    default:
      return { ok: false };
  }
  if (r.ok) {
    revalidatePath('/catalogue');
    return { ok: true };
  }
  return { ok: false, message: r.message };
}
