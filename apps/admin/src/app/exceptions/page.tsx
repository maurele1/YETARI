import Link from 'next/link';
import type { Schemas } from '@yetari/api-client';
import { ApiError } from '../../components/ApiError';
import { AutoRefresh } from '../../components/AutoRefresh';
import { Nav } from '../../components/Nav';
import { card, field } from '../../components/partner/styles';
import { adminApi } from '../../lib/api';
import { canSee, getMe } from '../../lib/me';
import { loadScopeOptions } from '../../lib/scope-data';
import { OpsForm } from '../operations/OpsForm';
import { getTranslator } from '../i18n';
import { StatusPill } from '../StatusPill';

export const dynamic = 'force-dynamic';

const REFRESH_SECONDS = 30; // not-a-rule: screen refresh interval
const FAULTS = ['CUSTOMER', 'MERCHANT', 'RIDER', 'PLATFORM', 'NONE'] as const; // not-a-rule: the API's vocabulary
const FINISHED = ['DELIVERED', 'COLLECTED', 'CANCELLED', 'FAILED'];

type Issue = Schemas['Issue'];

/**
 * Exceptions (§16.27): every open problem of a city with its owner and timer,
 * oldest first per owner; close it with what was done, send a fresh delivery
 * code, or cancel the order saying whose fault it is (§16.26). An order's
 * money trail (settlement, refunds, ledger journals, §8.1) opens beside it.
 */
export default async function ExceptionsPage({ searchParams }: { searchParams: Promise<{ city?: string; status?: string; money?: string }> }) {
  const sp = await searchParams;
  const { t, lang } = await getTranslator();
  const [options, me] = await Promise.all([loadScopeOptions(), getMe()]);
  const cities = options.countries.flatMap((c) => c.cities.map((city) => ({ ...city, countryCode: c.code })));
  const city = cities.find((c) => c.id === sp.city) ?? cities[0];
  const status = sp.status === 'all' ? 'all' : 'open';
  const [issues, catalogue, money] = await Promise.all([
    city ? adminApi<Issue[]>(`/v1/admin/issues?city=${city.id}&status=${status}`) : null,
    adminApi<Schemas['ExceptionDefinition'][]>('/v1/admin/exceptions/catalogue'),
    sp.money ? adminApi<Schemas['OrderMoney']>(`/v1/admin/orders/${encodeURIComponent(sp.money)}/money`) : null,
  ]);
  const canResolve = canSee(me, 'orders.EDIT') || canSee(me, 'support.EDIT') || canSee(me, 'refunds.EDIT');
  const canCancel = canSee(me, 'orders.EDIT');
  const labels = { reason: t('admin.ops.reason'), done: t('admin.ops.done') };
  const time = (iso: string | null) => (iso ? new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso)) : '—');
  const amount = (m: { amountMinor: string; currency: string }) => `${m.amountMinor.replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'fr' ? ' ' : ',')} ${m.currency === 'XAF' ? 'FCFA' : m.currency}`;
  const here = (extra: Record<string, string>) => `/exceptions?${new URLSearchParams({ city: city?.id ?? '', status, ...extra })}`;
  const list = issues?.ok ? issues.data : [];

  return (
    <>
      <Nav active="exceptions" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-heading font-bold">{t('admin.exceptions.title')}</h1>
            <p className="text-text-secondary text-bodySmall">{t('admin.exceptions.intro')}</p>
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
            {t('admin.exceptions.show')}
            <select name="status" defaultValue={status} className={field}>
              <option value="open">{t('admin.exceptions.open')}</option>
              <option value="all">{t('admin.exceptions.all')}</option>
            </select>
          </label>
          <button className="border-brand-navy text-brand-navy rounded-md border px-4 py-2 text-bodySmall">{t('admin.scope.apply')}</button>
        </form>
        {issues && !issues.ok ? <ApiError message={issues.message ?? t('errors.generic')} /> : null}

        {money ? (
          <section className={card} aria-labelledby="money">
            <h2 id="money" className="text-title font-semibold">
              {t('admin.exceptions.money')}
            </h2>
            {!money.ok ? <ApiError message={money.message ?? t('errors.generic')} /> : null}
            {money.ok && money.data.cancellation ? (
              <p className="text-bodySmall">
                {t('admin.exceptions.settlement', {
                  stage: money.data.cancellation.stage,
                  fault: t(`admin.exceptions.fault.${money.data.cancellation.fault}`),
                  fee: amount(money.data.cancellation.fee),
                  refund: amount(money.data.cancellation.refund),
                })}
              </p>
            ) : null}
            {money.ok
              ? money.data.refunds.map((r) => (
                  <p key={r.id} className="text-bodySmall">
                    {t('admin.exceptions.refund', { amount: amount(r.amount), status: r.status, when: time(r.createdAt) })}
                    {r.failureReason ? ` · ${r.failureReason}` : ''}
                  </p>
                ))
              : null}
            {money.ok
              ? money.data.journals.map((j) => (
                  <table key={j.id} className="w-full text-left text-bodySmall">
                    <caption className="text-left font-semibold">
                      {j.purpose} · {time(j.createdAt)}
                    </caption>
                    <tbody>
                      {j.entries.map((e) => (
                        <tr key={e.account} className="border-border-subtle border-b">
                          <td className="py-1">{e.account}</td>
                          <td className="text-right">{amount(e.amount)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ))
              : null}
            <Link href={here({})} className="text-brand-navy text-bodySmall underline">
              {t('admin.exceptions.closeMoney')}
            </Link>
          </section>
        ) : null}

        <section className={card}>
          {list.length === 0 ? <p className="text-text-secondary">{t('admin.exceptions.none')}</p> : null}
          <table className="w-full text-left text-bodySmall">
            <thead>
              <tr className="border-border-subtle border-b">
                <th className="py-2">{t('admin.exceptions.order')}</th>
                <th>{t('admin.exceptions.kind')}</th>
                <th className="pr-3">{t('admin.exceptions.owner')}</th>
                <th>{t('admin.exceptions.due')}</th>
                <th>{t('admin.exceptions.actions')}</th>
              </tr>
            </thead>
            <tbody>
              {list.map((i) => (
                <tr key={i.id} className="border-border-subtle border-b align-top">
                  <td className="py-2">
                    <strong>{i.orderNumber}</strong>
                    <div className="text-text-secondary">{t(`customer.status.${i.orderStatus}` as Parameters<typeof t>[0])}</div>
                    <Link href={here({ money: i.orderId })} className="text-brand-navy underline">
                      {t('admin.exceptions.showMoney')}
                    </Link>
                  </td>
                  <td className="py-2">
                    <StatusPill kind={i.status === 'RESOLVED' ? 'success' : i.status === 'ESCALATED' ? 'error' : 'pending'} label={t(`admin.exceptions.kinds.${i.kind}` as Parameters<typeof t>[0])} />
                    {i.note ? <div className="text-text-secondary">{i.note}</div> : null}
                    {i.resolution ? <div className="text-text-secondary">{i.resolution}</div> : null}
                  </td>
                  <td className="py-2">{t(`admin.exceptions.owners.${i.owner}`)}</td>
                  <td className="py-2">{i.status === 'RESOLVED' ? time(i.resolvedAt) : time(i.dueAt)}</td>
                  <td className="py-2">
                    {i.status !== 'RESOLVED' && canResolve ? (
                      <div className="flex flex-col gap-2">
                        <OpsForm op="resolveIssue" id={i.id} button={t('admin.exceptions.resolve')} labels={{ reason: t('admin.exceptions.resolution'), done: labels.done }} />
                        {i.kind === 'HANDOVER_CODE_LOCKED' ? <OpsForm op="reissueCode" id={i.orderId} button={t('admin.exceptions.reissue')} labels={labels} /> : null}
                        {canCancel && !FINISHED.includes(i.orderStatus) ? (
                          <OpsForm op="supportCancel" id={i.orderId} button={t('admin.exceptions.cancel')} tone="danger" labels={labels}>
                            <select name="fault" required defaultValue="" aria-label={t('admin.exceptions.faultLabel')} className={field}>
                              <option value="" disabled>
                                {t('admin.exceptions.faultLabel')}
                              </option>
                              {FAULTS.map((f) => (
                                <option key={f} value={f}>
                                  {t(`admin.exceptions.fault.${f}`)}
                                </option>
                              ))}
                            </select>
                            <label className="flex items-center gap-1">
                              <input type="checkbox" name="waiveFee" />
                              {t('admin.exceptions.waiveFee')}
                            </label>
                          </OpsForm>
                        ) : null}
                      </div>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        {catalogue.ok ? (
          <details className={card}>
            <summary className="cursor-pointer font-semibold">{t('admin.exceptions.catalogue')}</summary>
            <table className="w-full text-left text-bodySmall">
              <thead>
                <tr className="border-border-subtle border-b">
                  <th className="py-2">{t('admin.exceptions.kind')}</th>
                  <th className="pr-3">{t('admin.exceptions.owner')}</th>
                  <th>{t('admin.exceptions.timer')}</th>
                  <th>{t('admin.exceptions.automatic')}</th>
                </tr>
              </thead>
              <tbody>
                {catalogue.data.map((e) => (
                  <tr key={e.kind} className="border-border-subtle border-b">
                    <td className="py-1">{t(`admin.exceptions.kinds.${e.kind}` as Parameters<typeof t>[0])}</td>
                    <td>
                      {t(`admin.exceptions.owners.${e.owner}`)}
                      {e.escalatesTo ? ` → ${t(`admin.exceptions.owners.${e.escalatesTo}`)}` : ''}
                    </td>
                    <td>{e.timerRule ?? '—'}</td>
                    <td>{e.automatic === 'LATER' ? `${t('admin.exceptions.later')} (${e.laterStep})` : t(`admin.exceptions.auto.${e.automatic}`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        ) : null}
      </main>
    </>
  );
}
