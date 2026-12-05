'use server';

import { cookies } from 'next/headers';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { callApi, partnerApi, partnerUpload, type ApiResult } from '../../lib/api';
import { fromLocalInput } from '../../lib/partner';
import { PARTNER_COOKIE, clearPartnerSession } from '../../lib/session';

export interface PartnerFormState {
  ok: boolean | null;
  message?: string;
  /** Extra result for forms that preview before applying (bulk price, import). */
  result?: unknown;
}

const s = (form: FormData, k: string) => {
  const v = form.get(k);
  return v === null ? undefined : String(v).trim();
};
const opt = (form: FormData, k: string) => s(form, k) || undefined;
const nullable = (form: FormData, k: string) => s(form, k) || null;
const int = (form: FormData, k: string) => {
  const v = s(form, k);
  return v ? Number.parseInt(v, 10) : undefined;
};
const bool = (form: FormData, k: string) => form.get(k) === 'on' || form.get(k) === 'true';
const iso = (form: FormData, k: string) => {
  const v = s(form, k);
  return v ? fromLocalInput(v) : null;
};
const id = (form: FormData, k = 'id') => encodeURIComponent(s(form, k) ?? '');

/** "size=M|colour=Rouge" → { size: 'M', colour: 'Rouge' }. */
function parseOptions(v: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (v ?? '').split('|')) {
    const [k, ...rest] = part.split('=');
    if (k?.trim() && rest.length) out[k.trim()] = rest.join('=').trim();
  }
  return out;
}

/** "size:Taille:Size|colour:Couleur:Colour" → option types. */
function parseOptionTypes(v: string | undefined) {
  return (v ?? '')
    .split('|')
    .map((p) => p.split(':').map((x) => x.trim()))
    .filter((p) => p[0])
    .map(([key, nameFr, nameEn]) => ({ key: key as string, nameFr: nameFr || (key as string), nameEn: nameEn || nameFr || (key as string) }));
}

function productFields(form: FormData) {
  return {
    nameFr: s(form, 'nameFr'),
    nameEn: s(form, 'nameEn'),
    descriptionFr: nullable(form, 'descriptionFr'),
    descriptionEn: nullable(form, 'descriptionEn'),
    category: nullable(form, 'category'),
    brand: nullable(form, 'brand'),
    itemClass: nullable(form, 'itemClass'),
    status: opt(form, 'status'),
  };
}

/**
 * Every web portal form goes through here. The API checks each store
 * permission (§2A.2); this only shapes the request and reports the result.
 */
export async function partnerAction(_prev: PartnerFormState, form: FormData): Promise<PartnerFormState> {
  const op = s(form, 'op');
  const reason = s(form, 'reason');
  let r: ApiResult<unknown>;
  switch (op) {
    case 'acceptTerms':
      r = await partnerApi(`/v1/partner/merchants/${id(form)}/terms`, { method: 'POST', body: { version: s(form, 'version') } });
      break;
    case 'storeStatus':
      r = await partnerApi(`/v1/partner/stores/${id(form)}/status`, { method: 'POST', body: { status: s(form, 'status'), busyExtraMinutes: int(form, 'busyExtraMinutes'), reason: opt(form, 'reason') } });
      break;
    case 'createProduct': {
      const options = parseOptionTypes(s(form, 'optionTypes'));
      const price = s(form, 'priceMinor');
      const track = bool(form, 'trackInventory');
      const body = {
        ...productFields(form),
        optionTypes: options,
        variants: [
          {
            options: options.length ? parseOptions(s(form, 'options')) : {},
            priceMinor: price,
            sku: opt(form, 'sku'),
            barcode: nullable(form, 'barcode'),
            trackInventory: track,
            initialStock: track ? (int(form, 'initialStock') ?? 0) : undefined,
            lowStockThreshold: int(form, 'lowStockThreshold') ?? null,
          },
        ],
      };
      const created = await partnerApi<{ id: string }>(`/v1/partner/stores/${id(form, 'storeId')}/products`, { method: 'POST', body });
      if (created.ok) redirect(`/partner/products/${created.data.id}`);
      r = created;
      break;
    }
    case 'updateProduct':
      r = await partnerApi(`/v1/partner/products/${id(form)}`, { method: 'PATCH', body: productFields(form) });
      break;
    case 'duplicateProduct': {
      const copy = await partnerApi<{ id: string }>(`/v1/partner/products/${id(form)}/duplicate`, { method: 'POST' });
      if (copy.ok) redirect(`/partner/products/${copy.data.id}`);
      r = copy;
      break;
    }
    case 'deleteProduct': {
      const del = await partnerApi(`/v1/partner/products/${id(form)}`, { method: 'DELETE' });
      if (del.ok) redirect(`/partner/stores/${id(form, 'storeId')}`);
      r = del;
      break;
    }
    case 'addVariant':
      r = await partnerApi(`/v1/partner/products/${id(form)}/variants`, {
        method: 'POST',
        body: {
          options: parseOptions(s(form, 'options')),
          priceMinor: s(form, 'priceMinor'),
          sku: opt(form, 'sku'),
          barcode: nullable(form, 'barcode'),
          trackInventory: bool(form, 'trackInventory'),
          initialStock: bool(form, 'trackInventory') ? (int(form, 'initialStock') ?? 0) : undefined,
        },
      });
      break;
    case 'updateVariant':
      r = await partnerApi(`/v1/partner/variants/${id(form)}`, {
        method: 'PATCH',
        body: { barcode: nullable(form, 'barcode'), lowStockThreshold: int(form, 'lowStockThreshold') ?? null, ...(form.has('archived') ? { archived: bool(form, 'archived') } : {}) },
      });
      break;
    case 'setPrice': {
      const sale = opt(form, 'salePriceMinor');
      r = await partnerApi(`/v1/partner/variants/${id(form)}/price`, {
        method: 'PUT',
        body: { priceMinor: s(form, 'priceMinor'), salePriceMinor: sale ?? null, saleStartsAt: sale ? iso(form, 'saleStartsAt') : null, saleEndsAt: sale ? iso(form, 'saleEndsAt') : null, reason },
      });
      break;
    }
    case 'moveStock': {
      const kind = s(form, 'kind');
      const n = int(form, 'amount') ?? 0;
      const body =
        kind === 'RECEIVED'
          ? { kind, units: n, reason: opt(form, 'reason') }
          : kind === 'RETURNED'
            ? { kind, units: n, reason }
            : kind === 'COUNT'
              ? { kind, quantity: n, reason }
              : { kind: 'ADJUSTED', delta: -Math.abs(n), reason };
      r = await partnerApi(`/v1/partner/variants/${id(form)}/stock`, { method: 'POST', body });
      break;
    }
    case 'availability':
      r = await partnerApi(`/v1/partner/variants/${id(form)}/availability`, { method: 'PUT', body: { inStock: bool(form, 'inStock') } });
      break;
    case 'uploadPhoto': {
      const file = form.get('file');
      if (!(file instanceof File) || file.size === 0) return { ok: false, message: undefined };
      const up = await partnerUpload<{ id: string }>(`/v1/partner/stores/${id(form, 'storeId')}/media`, file, file.type || 'image/jpeg');
      if (!up.ok) {
        r = up;
        break;
      }
      const current = form.getAll('photoId').map(String);
      r = await partnerApi(`/v1/partner/products/${id(form)}/photos`, { method: 'PUT', body: { photoIds: [...current, up.data.id] } });
      break;
    }
    case 'setPhotos':
      r = await partnerApi(`/v1/partner/products/${id(form)}/photos`, { method: 'PUT', body: { photoIds: form.getAll('photoId').map(String) } });
      break;
    case 'updateStore':
      r = await partnerApi(`/v1/partner/stores/${id(form)}`, {
        method: 'PATCH',
        body: {
          descriptionFr: nullable(form, 'descriptionFr'),
          descriptionEn: nullable(form, 'descriptionEn'),
          returnPolicyFr: nullable(form, 'returnPolicyFr'),
          returnPolicyEn: nullable(form, 'returnPolicyEn'),
          returnWindowDays: int(form, 'returnWindowDays') ?? null,
          minimumOrderMinor: nullable(form, 'minimumOrderMinor'),
          hideOutOfStock: bool(form, 'hideOutOfStock'),
          phone: opt(form, 'phone'),
          landmark: opt(form, 'landmark'),
          reason,
        },
      });
      break;
    case 'storeImage': {
      const file = form.get('file');
      if (!(file instanceof File) || file.size === 0) return { ok: false };
      const up = await partnerUpload<{ id: string }>(`/v1/partner/stores/${id(form)}/media`, file, file.type || 'image/jpeg');
      if (!up.ok) {
        r = up;
        break;
      }
      r = await partnerApi(`/v1/partner/stores/${id(form)}`, { method: 'PATCH', body: { [s(form, 'kind') === 'cover' ? 'coverId' : 'logoId']: up.data.id, reason: 'photo' } });
      break;
    }
    case 'hours': {
      const hours = [1, 2, 3, 4, 5, 6, 7].flatMap((d) => {
        const opens = s(form, `opens${d}`);
        const closes = s(form, `closes${d}`);
        return opens && closes && !bool(form, `closed${d}`) ? [{ weekday: d, opens, closes }] : [];
      });
      r = await partnerApi(`/v1/partner/stores/${id(form)}/hours`, { method: 'PUT', body: { hours, reason } });
      break;
    }
    case 'bulkPrice': {
      const apply = s(form, 'apply') === '1';
      const mode = s(form, 'mode');
      const value = mode === 'PERCENT' ? Math.round(Number(s(form, 'value') ?? 0) * 100) : Number(s(form, 'value') ?? 0);
      const category = opt(form, 'category');
      r = await partnerApi(`/v1/partner/stores/${id(form)}/catalogue/bulk/price`, { method: 'POST', body: { mode, value, category, all: !category, apply, reason } });
      if (r.ok) {
        revalidatePath('/partner', 'layout');
        return { ok: true, result: r.data };
      }
      break;
    }
    case 'staffAdd':
      r = await partnerApi(`/v1/partner/merchants/${id(form)}/staff`, {
        method: 'POST',
        body: { phone: s(form, 'phone'), name: opt(form, 'name'), storeIds: form.getAll('storeId').map(String), permissions: form.getAll('permission').map(String) },
      });
      break;
    case 'staffUpdate':
      r = await partnerApi(`/v1/partner/merchants/${id(form)}/staff/${id(form, 'membershipId')}`, { method: 'PATCH', body: { permissions: form.getAll('permission').map(String) } });
      break;
    case 'staffRemove':
      r = await partnerApi(`/v1/partner/merchants/${id(form)}/staff/${id(form, 'membershipId')}`, { method: 'DELETE', body: { reason } });
      break;
    default:
      return { ok: false };
  }
  if (r.ok) {
    revalidatePath('/partner', 'layout');
    return { ok: true };
  }
  return { ok: false, message: r.message };
}

export interface ImportState {
  ok: boolean | null;
  message?: string;
  preview?: {
    rows: number;
    productsCreated: number;
    productsUpdated: number;
    variantsCreated: number;
    variantsUpdated: number;
    priceChanges: number;
    stockChanges: number;
    errors: { line: number; field: string; code: string }[];
    applied: boolean;
  };
  /** The previewed file, carried to the "apply" step so it is not chosen twice. */
  file?: string;
  format?: string;
  name?: string;
}

const IMPORT_CARRY_LIMIT = 4_000_000; // not-a-rule: larger files are chosen again to apply

/** Preview a catalogue file, then apply exactly the previewed file once it has no errors. */
export async function importAction(prev: ImportState, form: FormData): Promise<ImportState> {
  const storeId = id(form, 'storeId');
  const reason = s(form, 'reason') ?? '';
  const apply = s(form, 'apply') === '1';
  let blob: Blob;
  let name: string;
  const file = form.get('file');
  if (file instanceof File && file.size > 0) {
    blob = file;
    name = file.name;
  } else if (apply && prev.file) {
    blob = new Blob([Buffer.from(prev.file, 'base64')]);
    name = prev.name ?? '';
  } else {
    return { ok: false };
  }
  const format = name.toLowerCase().endsWith('.xlsx') ? 'xlsx' : 'csv';
  const q = new URLSearchParams({ format, apply: String(apply), reason });
  const r = await partnerUpload<NonNullable<ImportState['preview']>>(`/v1/partner/stores/${storeId}/catalogue/import?${q}`, blob, format === 'xlsx' ? 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : 'text/csv');
  if (!r.ok) return { ok: false, message: r.message };
  if (r.data.applied) revalidatePath('/partner', 'layout');
  const carry = !r.data.applied && blob.size <= IMPORT_CARRY_LIMIT ? Buffer.from(await blob.arrayBuffer()).toString('base64') : undefined;
  return { ok: true, preview: r.data, file: carry, format, name };
}

export async function partnerSignOut(): Promise<void> {
  const token = (await cookies()).get(PARTNER_COOKIE.access)?.value;
  if (token) await callApi('/v1/auth/logout', { method: 'POST', token });
  await clearPartnerSession();
  redirect('/partner/sign-in');
}
