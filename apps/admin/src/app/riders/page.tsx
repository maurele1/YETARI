import type { Schemas } from '@yetari/api-client';
import { ApiError } from '../../components/ApiError';
import { AutoRefresh } from '../../components/AutoRefresh';
import { Nav } from '../../components/Nav';
import { RiderMap } from '../../components/RiderMap';
import { card, field } from '../../components/partner/styles';
import { adminApi } from '../../lib/api';
import { canSee, getMe } from '../../lib/me';
import { OpsForm } from '../operations/OpsForm';
import { loadScopeOptions } from '../../lib/scope-data';
import { getTranslator } from '../i18n';
import { StatusPill } from '../StatusPill';

export const dynamic = 'force-dynamic';

const REFRESH_SECONDS = 30; // not-a-rule: screen refresh interval
const TILE_URL = process.env.NEXT_PUBLIC_MAP_TILE_URL ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
const DECISIONS = ['APPROVED', 'SUSPENDED', 'DEACTIVATED', 'REJECTED'] as const;
const VEHICLES = ['BICYCLE', 'MOTO', 'CAR', 'VAN'] as const; // not-a-rule: the API's vocabulary; which ones run is a Rules center setting
const EQUIPMENT = ['HOT_BAG', 'COLD_BOX', 'TOP_BOX'] as const; // not-a-rule: the API's vocabulary
const CITY_VIEW: [number, number] = [4.05, 9.7]; // not-a-rule: initial map view (Douala) before any rider position

/** Riders of a city (§9, §12.1, §16.5, §16.28): approval and documents, vehicle and equipment, availability, last GPS update time (stale shown as stale), current order, on a lazy map. */
export default async function RidersPage({ searchParams }: { searchParams: Promise<{ city?: string; map?: string }> }) {
  const sp = await searchParams;
  const { t, lang } = await getTranslator();
  const [options, me] = await Promise.all([loadScopeOptions(), getMe()]);
  const canEdit = canSee(me, 'riders.EDIT');
  const labels = { reason: t('admin.ops.reason'), done: t('admin.ops.done') };
  const cities = options.countries.flatMap((c) => c.cities.map((city) => ({ ...city, countryCode: c.code })));
  const city = cities.find((c) => c.id === sp.city) ?? cities[0];
  const riders = city ? await adminApi<Schemas['AdminRider'][]>(`/v1/admin/riders?city=${city.id}`) : null;
  const time = (iso: string | null) => (iso ? new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)) : '—');
  const showMap = sp.map === '1';
  const list = riders?.ok ? riders.data : [];
  const pins = list.filter((r) => r.location).map((r) => ({ id: r.id, lat: r.location!.lat, lng: r.location!.lng, stale: r.stale, label: `${r.name ?? r.id.slice(0, 8)} · ${time(r.locationAt)}` }));

  return (
    <>
      <Nav active="riders" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-heading font-bold">{t('admin.riders.title')}</h1>
            <p className="text-text-secondary text-bodySmall">{t('admin.riders.intro')}</p>
          </div>
          <AutoRefresh seconds={REFRESH_SECONDS} label={t('admin.ops.refresh')} />
        </div>
        <form className="bg-surface-card shadow-card flex flex-wrap items-end gap-3 rounded-lg p-4">
          <label className="flex flex-col text-bodySmall">
            {t('admin.scope.city')}
            <select name="city" defaultValue={city?.id} className={field}>
              {cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.countryCode} · {lang === 'en' ? c.nameEn : c.nameFr}
                </option>
              ))}
            </select>
          </label>
          <label className="flex items-center gap-2 text-bodySmall">
            <input type="checkbox" name="map" value="1" defaultChecked={showMap} />
            {t('admin.riders.showMap')}
          </label>
          <button className="border-brand-navy text-brand-navy rounded-md border px-4 py-2 text-bodySmall">{t('admin.scope.apply')}</button>
        </form>
        {riders && !riders.ok ? <ApiError message={riders.message ?? t('errors.generic')} /> : null}
        {showMap ? <RiderMap pins={pins} tileUrl={TILE_URL} attribution="© OpenStreetMap" center={CITY_VIEW} /> : null}
        <section className={card}>
          {list.length === 0 ? <p className="text-text-secondary">{t('admin.riders.none')}</p> : null}
          <table className="w-full text-left text-bodySmall">
            <thead>
              <tr className="border-border-subtle border-b">
                <th className="py-2">{t('admin.riders.name')}</th>
                <th>{t('admin.riders.approval')}</th>
                <th>{t('admin.riders.vehicle')}</th>
                <th>{t('admin.riders.availability')}</th>
                <th>{t('admin.riders.lastGps')}</th>
                <th>{t('admin.riders.order')}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((r) => (
                <tr key={r.id} className="border-border-subtle border-b align-top">
                  <td className="py-2">
                    <strong>{r.name ?? r.id.slice(0, 8)}</strong>
                    {r.phone ? <div className="text-text-secondary">{r.phone}</div> : null}
                  </td>
                  <td className="py-2">
                    <div className="flex flex-col gap-1">
                      <StatusPill kind={r.approval === 'APPROVED' ? 'success' : ['REJECTED', 'SUSPENDED', 'DEACTIVATED'].includes(r.approval) ? 'error' : 'pending'} label={t(`admin.riders.approvalStatus.${r.approval}`)} />
                      {r.documentsExpired ? <StatusPill kind="error" label={t('admin.riders.documentsExpired')} /> : null}
                      {canEdit ? (
                        <OpsForm op="riderApproval" id={r.id} button={t('admin.riders.decide')} labels={labels}>
                          <select name="status" required aria-label={t('admin.riders.approval')} defaultValue="" className={field}>
                            <option value="" disabled>
                              {t('admin.riders.approval')}
                            </option>
                            {DECISIONS.filter((d) => d !== r.approval).map((d) => (
                              <option key={d} value={d}>
                                {t(`admin.riders.approvalStatus.${d}`)}
                              </option>
                            ))}
                          </select>
                        </OpsForm>
                      ) : null}
                    </div>
                  </td>
                  <td className="py-2">
                    <div className="flex flex-col gap-1">
                      <span>
                        {t(`admin.riders.vehicleType.${r.vehicleType}`)}
                        {r.equipment.length ? ` · ${r.equipment.map((e) => t(`admin.riders.equipment.${e}`)).join(', ')}` : ''}
                      </span>
                      {canEdit ? (
                        <OpsForm op="riderVehicle" id={r.id} button={t('admin.riders.saveVehicle')} labels={labels}>
                          <select name="vehicleType" defaultValue={r.vehicleType} aria-label={t('admin.riders.vehicle')} className={field}>
                            {VEHICLES.map((v) => (
                              <option key={v} value={v}>
                                {t(`admin.riders.vehicleType.${v}`)}
                              </option>
                            ))}
                          </select>
                          {EQUIPMENT.map((e) => (
                            <label key={e} className="flex items-center gap-1 text-bodySmall">
                              <input type="checkbox" name="equipment" value={e} defaultChecked={r.equipment.includes(e)} />
                              {t(`admin.riders.equipment.${e}`)}
                            </label>
                          ))}
                        </OpsForm>
                      ) : null}
                    </div>
                  </td>
                  <td className="py-2">
                    <StatusPill kind={r.availability === 'ONLINE' ? 'success' : 'pending'} label={t(r.availability === 'ONLINE' ? 'rider.online' : 'rider.offline')} />
                  </td>
                  <td className="py-2">
                    {r.locationAt ? (
                      <StatusPill kind={r.stale ? 'error' : 'success'} label={`${time(r.locationAt)}${r.stale ? ` · ${t('admin.ops.stale')}` : ''}`} />
                    ) : (
                      '—'
                    )}
                  </td>
                  <td className="py-2">{r.activeOrder ? `${r.activeOrder.number} · ${t(`customer.status.${r.activeOrder.fulfilmentStatus}` as Parameters<typeof t>[0])}` : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </main>
    </>
  );
}
