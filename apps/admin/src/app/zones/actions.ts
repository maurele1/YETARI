'use server';

import { revalidatePath } from 'next/cache';
import { adminApi } from '../../lib/api';
import type { ActionState } from '../actions';

export interface ZoneActionState extends ActionState {
  created?: number;
  updated?: number;
}

const fail = (r: { message?: string; status: number }): ZoneActionState => ({ ok: false, message: r.message ?? `HTTP ${r.status}` });

/** Creates a zone, or replaces an existing zone's shape when `zoneId` is set. */
export async function saveZone(_prev: ZoneActionState, form: FormData): Promise<ZoneActionState> {
  const area = JSON.parse(String(form.get('area') || 'null')) as unknown;
  const zoneId = String(form.get('zoneId') ?? '');
  const res = zoneId
    ? await adminApi(`/v1/admin/geo/zones/${encodeURIComponent(zoneId)}`, {
        method: 'PATCH',
        body: {
          ...(area && form.get('useDrawn') === 'on' ? { area } : {}),
          ...(form.get('nameFr') ? { nameFr: form.get('nameFr') } : {}),
          ...(form.get('nameEn') ? { nameEn: form.get('nameEn') } : {}),
          // The hidden "" entry is always sent; the checkbox adds "on" when ticked.
          ...(form.has('enabledChoice') ? { enabled: form.getAll('enabledChoice').includes('on') } : {}),
          reason: form.get('reason'),
        },
      })
    : await adminApi(`/v1/admin/geo/cities/${encodeURIComponent(String(form.get('cityId')))}/zones`, {
        method: 'POST',
        body: {
          slug: form.get('slug'),
          nameFr: form.get('nameFr'),
          nameEn: form.get('nameEn'),
          kind: form.get('kind'),
          enabled: form.get('enabled') === 'on',
          area,
          reason: form.get('reason'),
        },
      });
  revalidatePath('/zones');
  return res.ok ? { ok: true } : fail(res);
}

export async function archiveZone(_prev: ZoneActionState, form: FormData): Promise<ZoneActionState> {
  const res = await adminApi(`/v1/admin/geo/zones/${encodeURIComponent(String(form.get('zoneId')))}`, { method: 'DELETE', body: { reason: form.get('reason') } });
  revalidatePath('/zones');
  return res.ok ? { ok: true } : fail(res);
}

/** GeoJSON import: all or nothing (the API checks every shape first). */
export async function importZones(_prev: ZoneActionState, form: FormData): Promise<ZoneActionState> {
  const file = form.get('file');
  const text = file instanceof File && file.size > 0 ? await file.text() : String(form.get('geojson') ?? '');
  let featureCollection: unknown;
  try {
    featureCollection = JSON.parse(text);
  } catch {
    return { ok: false, message: 'JSON' };
  }
  const res = await adminApi<{ created: number; updated: number }>(`/v1/admin/geo/cities/${encodeURIComponent(String(form.get('cityId')))}/zones/geojson`, {
    method: 'POST',
    body: { featureCollection, reason: form.get('reason') },
  });
  revalidatePath('/zones');
  return res.ok ? { ok: true, created: res.data.created, updated: res.data.updated } : fail(res);
}
