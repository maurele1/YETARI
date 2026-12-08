import Link from 'next/link';
import type { Schemas } from '@yetari/api-client';
import { ApiError } from '../../components/ApiError';
import { AutoRefresh } from '../../components/AutoRefresh';
import { Nav } from '../../components/Nav';
import { card, field } from '../../components/partner/styles';
import { adminApi } from '../../lib/api';
import { canSee, getMe } from '../../lib/me';
import { loadScopeOptions } from '../../lib/scope-data';
import { getTranslator } from '../i18n';
import { StatusPill } from '../StatusPill';
import { OpsForm } from './OpsForm';

export const dynamic = 'force-dynamic';

const REFRESH_SECONDS = 15; // not-a-rule: screen refresh interval of the live board
const VIEWS = ['active', 'needsRider', 'all'] as const;

type Row = Schemas['AdminOrderRow'];
type Rider = Schemas['AdminRider'];

const kindOf = (s: string) => (['DELIVERED', 'COLLECTED', 'SUCCEEDED', 'ASSIGNED'].includes(s) ? 'success' : ['CANCELLED', 'FAILED', 'EXPIRED'].includes(s) ? 'error' : 'pending');

/** Live orders of a city (§9, §16.11): statuses, rider and last position time, manual dispatch with a reason. */
export default async function OperationsPage({ searchParams }: { searchParams: Promise<{ city?: string; view?: string; cursor?: string }> }) {
  const sp = await searchParams;
  const { t, lang } = await getTranslator();
  const me = await getMe();
  const options = await loadScopeOptions();
  const cities = options.countries.flatMap((c) => c.cities.map((city) => ({ ...city, countryCode: c.code })));
  const city = cities.find((c) => c.id === sp.city) ?? cities[0];
  const view = VIEWS.find((v) => v === sp.view) ?? 'active';
  const qs = new URLSearchParams({ city: city?.id ?? '', view, ...(sp.cursor ? { cursor: sp.cursor } : {}) });
  const [orders, riders] = city
    ? await Promise.all([adminApi<Schemas['AdminOrderList']>(`/v1/admin/live-orders?${qs}`), adminApi<Rider[]>(`/v1/admin/riders?city=${city.id}`)])
    : [null, null];
  const canDispatch = canSee(me, 'dispatch.EDIT');
  const time = (iso: string | null | undefined) => (iso ? new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso)) : '—');
  const online = riders?.ok ? riders.data.filter((r) => r.availability === 'ONLINE') : [];
  const labels = { reason: t('admin.ops.reason'), done: t('admin.ops.done') };
  const money = (m: { amountMinor: string; currency: string }) => `${m.amountMinor.replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'fr' ? ' ' : ',')} ${m.currency === 'XAF' ? 'FCFA' : m.currency}`;

  return (
    <>
      <Nav active="operations" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-heading font-bold">{t('admin.ops.title')}</h1>
            <p className="text-text-secondary text-bodySmall">{t('admin.ops.intro', { seconds: REFRESH_SECONDS })}</p>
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
          <label className="flex flex-col text-bodySmall">
            {t('admin.ops.view')}
            <select name="view" defaultValue={view} className={field}>
              {VIEWS.map((v) => (
                <option key={v} value={v}>
                  {t(`admin.ops.views.${v}`)}
                </option>
              ))}
            </select>
          </label>
          <button className="border-brand-navy text-brand-navy rounded-md border px-4 py-2 text-bodySmall">{t('admin.scope.apply')}</button>
        </form>
        {orders && !orders.ok ? <ApiError message={orders.message ?? t('errors.generic')} /> : null}
        {orders?.ok && orders.data.items.length === 0 ? <p className="text-text-secondary">{t('admin.ops.none')}</p> : null}
        {orders?.ok
          ? orders.data.items.map((o: Row) => (
              <article key={o.id} className={card}>
                <div className="flex flex-wrap items-center gap-3">
                  <strong className="text-title">{o.number}</strong>
                  <span className="text-bodySmall text-text-secondary">
                    {o.store?.name ?? t('admin.ops.parcel')} · {t(`admin.ops.fulfilment.${o.fulfilmentMethod}` as Parameters<typeof t>[0])} · {time(o.createdAt)} · {money(o.amountDue)}
                  </span>
                </div>
                <div className="flex flex-wrap gap-2">
                  <StatusPill kind={kindOf(o.fulfilmentStatus)} label={`${t('admin.ops.machine.FULFILMENT')} : ${t(`customer.status.${o.fulfilmentStatus}` as Parameters<typeof t>[0])}`} />
                  <StatusPill kind={kindOf(o.paymentStatus)} label={`${t('admin.ops.machine.PAYMENT')} : ${t(`customer.payment.${o.paymentStatus}` as Parameters<typeof t>[0])}`} />
                  {o.fulfilmentMethod === 'DELIVERY' ? <StatusPill kind={kindOf(o.assignmentStatus)} label={`${t('admin.ops.machine.ASSIGNMENT')} : ${t(`admin.ops.assignment.${o.assignmentStatus}` as Parameters<typeof t>[0])}`} /> : null}
                </div>
                {o.pickup || o.dropoff ? (
                  <p className="text-bodySmall">
                    {o.pickup ? `${o.pickup.quartier} (${o.pickup.landmark})` : ''} → {o.dropoff ? `${o.dropoff.quartier} (${o.dropoff.landmark})` : ''}
                  </p>
                ) : null}
                {o.rider ? (
                  <p className={`text-bodySmall ${o.rider.stale ? 'text-status-error' : ''}`}>
                    {t('admin.ops.rider', { name: o.rider.name ?? '—', time: time(o.rider.locationAt) })}
                    {o.rider.stale ? ` · ${t('admin.ops.stale')}` : ''}
                  </p>
                ) : null}
                {o.pendingOffer ? <p className="text-bodySmall">{t('admin.ops.offered', { name: o.pendingOffer.riderName ?? '—', time: time(o.pendingOffer.expiresAt) })}</p> : null}
                {canDispatch && o.fulfilmentMethod === 'DELIVERY' && !['PICKED_UP', 'DELIVERED', 'FAILED', 'CANCELLED'].includes(o.fulfilmentStatus) ? (
                  <div className="flex flex-col gap-2">
                    <OpsForm op="dispatch" id={o.id} button={t('admin.ops.dispatch')} tone="primary" labels={labels}>
                      <select name="riderId" required aria-label={t('admin.ops.chooseRider')} className={field}>
                        <option value="">{t('admin.ops.chooseRider')}</option>
                        {online.map((r) => (
                          <option key={r.id} value={r.id} disabled={Boolean(r.activeOrder)}>
                            {r.name ?? r.id.slice(0, 8)} · {r.stale ? t('admin.ops.stale') : time(r.locationAt)}
                            {r.activeOrder ? ` · ${t('admin.ops.busy', { number: r.activeOrder.number })}` : ''}
                          </option>
                        ))}
                      </select>
                    </OpsForm>
                    {o.assignmentStatus === 'ASSIGNED' || o.assignmentStatus === 'OFFERED' ? <OpsForm op="release" id={o.id} button={t('admin.ops.release')} labels={labels} /> : null}
                  </div>
                ) : null}
              </article>
            ))
          : null}
        {orders?.ok && orders.data.nextCursor ? (
          <Link className="text-brand-navy underline" href={`/operations?${new URLSearchParams({ city: city?.id ?? '', view, cursor: orders.data.nextCursor })}`}>
            {t('admin.ops.more')}
          </Link>
        ) : null}
      </main>
    </>
  );
}
