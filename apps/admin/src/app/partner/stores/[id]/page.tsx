import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError } from '../../../../components/ApiError';
import { PartnerForm } from '../../../../components/partner/PartnerForm';
import { card, field } from '../../../../components/partner/styles';
import { PartnerNav } from '../../../../components/partner/PartnerNav';
import { Status } from '../../../../components/partner/Status';
import { partnerApi } from '../../../../lib/api';
import { formatMoney, optionsLabel, storeNav, type Product } from '../../../../lib/partner';
import { getTranslator } from '../../../i18n';

export const dynamic = 'force-dynamic';

const PAGE = 50; // not-a-rule: list page size

interface Alert {
  id: string;
  variantId: string;
  productId: string;
  productName: { fr: string; en: string };
  sku: string;
  options: Record<string, string>;
  quantity: number;
  threshold: number;
}

/** Products of a store: search, quick price and stock changes, low-stock alerts (§16.15). */
export default async function StoreProductsPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | undefined>> }) {
  const { id } = await params;
  const sp = await searchParams;
  const { t, lang } = await getTranslator();
  const nav = await storeNav(id);
  if (!nav) notFound();
  const q = new URLSearchParams();
  for (const k of ['q', 'status', 'lowStock', 'cursor']) if (sp[k]) q.set(k, sp[k] as string);
  q.set('limit', String(PAGE));
  const [list, alerts] = await Promise.all([
    partnerApi<{ items: Product[]; nextCursor: number | null; total: number }>(`/v1/partner/stores/${id}/products?${q}`),
    nav.can('STOCK') ? partnerApi<Alert[]>(`/v1/partner/stores/${id}/stock-alerts`) : Promise.resolve(null),
  ]);
  const done = { done: t('partner.portal.saved'), reason: t('partner.portal.reason') };
  const name = (n: { fr: string; en: string }) => (lang === 'en' ? n.en : n.fr);

  return (
    <>
      <PartnerNav store={nav} active="products" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-heading font-bold">{nav.name}</h1>
          <Status status={nav.store.status} />
        </div>

        {nav.can('ORDERS') ? (
          <section className={card}>
            <h2 className="text-title font-semibold">{t('partner.portal.storeStatus')}</h2>
            <PartnerForm op="storeStatus" id={id} submit={t('partner.portal.save')} reason="optional" labels={done}>
              <select name="status" defaultValue={nav.store.status} className={field} aria-label={t('partner.portal.storeStatus')}>
                {['OPEN', 'BUSY', 'PAUSED', 'CLOSED'].map((s) => (
                  <option key={s} value={s}>
                    {t(`partner.status.${s}` as Parameters<typeof t>[0])}
                  </option>
                ))}
              </select>
              <input name="busyExtraMinutes" type="number" min={0} max={240} placeholder={t('partner.portal.busyMinutes')} aria-label={t('partner.portal.busyMinutes')} className={`${field} w-36`} />
            </PartnerForm>
          </section>
        ) : null}

        {alerts?.ok && alerts.data.length > 0 ? (
          <section className={card} aria-labelledby="alerts">
            <h2 id="alerts" className="text-title font-semibold">
              {t('partner.portal.lowStock')} ({alerts.data.length})
            </h2>
            <ul className="flex flex-col gap-1 text-bodySmall">
              {alerts.data.map((a) => (
                <li key={a.id}>
                  <Link href={`/partner/products/${a.productId}`} className="text-brand-navy underline">
                    {name(a.productName)}
                  </Link>{' '}
                  · {optionsLabel(a.options) || a.sku} · {t('partner.portal.leftInStock', { quantity: a.quantity, threshold: a.threshold })}
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className={card}>
          <div className="flex flex-wrap items-end justify-between gap-3">
            <form className="flex flex-wrap items-end gap-2">
              <input name="q" defaultValue={sp.q} placeholder={t('partner.portal.search')} aria-label={t('partner.portal.search')} className={field} />
              <select name="status" defaultValue={sp.status ?? ''} className={field} aria-label={t('partner.portal.productStatus')}>
                <option value="">{t('partner.portal.allStatuses')}</option>
                {['ACTIVE', 'DRAFT', 'ARCHIVED'].map((s) => (
                  <option key={s} value={s}>
                    {t(`partner.status.${s}` as Parameters<typeof t>[0])}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-2 text-bodySmall">
                <input type="checkbox" name="lowStock" value="true" defaultChecked={sp.lowStock === 'true'} />
                {t('partner.portal.lowStockOnly')}
              </label>
              <button className="border-brand-navy text-brand-navy rounded-md border px-3 py-2 text-bodySmall font-semibold">{t('partner.portal.filter')}</button>
            </form>
            {nav.can('CATALOGUE') ? (
              <Link href={`/partner/stores/${id}/products/new`} className="bg-brand-gold text-text-onGold rounded-md px-3 py-2 text-bodySmall font-semibold">
                {t('partner.portal.newProduct')}
              </Link>
            ) : null}
          </div>
          {!list.ok ? <ApiError message={list.message ?? ''} /> : null}
          {list.ok ? (
            <>
              <p className="text-bodySmall text-text-secondary">{t('partner.portal.count', { count: list.data.total })}</p>
              <div className="overflow-x-auto">
                <table className="w-full text-bodySmall">
                  <thead className="text-left">
                    <tr className="border-border-subtle border-b">
                      <th className="p-2">{t('partner.portal.product')}</th>
                      <th className="p-2">{t('partner.portal.variant')}</th>
                      <th className="p-2">{t('partner.portal.price')}</th>
                      <th className="p-2">{t('partner.portal.stock')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {list.data.items.flatMap((p) =>
                      p.variants
                        .filter((v) => !v.archived)
                        .map((v, i) => (
                          <tr key={v.id} className="border-border-subtle border-b align-top">
                            <td className="p-2">
                              {i === 0 ? (
                                <div className="flex flex-col gap-1">
                                  <Link href={`/partner/products/${p.id}`} className="text-brand-navy font-semibold underline">
                                    {name(p.name)}
                                  </Link>
                                  <div className="flex flex-wrap gap-1">
                                    <Status status={p.status} />
                                    {p.moderationStatus !== 'NOT_REQUIRED' ? <Status status={p.moderationStatus} /> : null}
                                  </div>
                                </div>
                              ) : null}
                            </td>
                            <td className="p-2">
                              <div>{optionsLabel(v.options) || '—'}</div>
                              <div className="text-text-secondary">{v.sku}</div>
                            </td>
                            <td className="p-2">
                              <div className="font-semibold">{formatMoney(v.price, lang)}</div>
                              {nav.can('PRICES') ? (
                                <PartnerForm op="setPrice" id={v.id} submit={t('partner.portal.save')} hidden={{ reason: t('partner.portal.quickPriceReason') }} labels={done}>
                                  <input name="priceMinor" inputMode="numeric" pattern="\d+" required defaultValue={v.regularPrice.amountMinor} aria-label={t('partner.portal.price')} className={`${field} w-28`} />
                                </PartnerForm>
                              ) : null}
                            </td>
                            <td className="p-2">
                              {v.trackInventory ? (
                                <>
                                  <div className="font-semibold">{v.stockQuantity}</div>
                                  {nav.can('STOCK') ? (
                                    <PartnerForm op="moveStock" id={v.id} hidden={{ kind: 'COUNT', reason: t('partner.portal.quickCountReason') }} submit={t('partner.portal.setCount')} labels={done}>
                                      <input name="amount" type="number" min={0} required aria-label={t('partner.portal.countedQuantity')} placeholder={t('partner.portal.countedQuantity')} className={`${field} w-24`} />
                                    </PartnerForm>
                                  ) : null}
                                </>
                              ) : nav.can('STOCK') ? (
                                <PartnerForm op="availability" id={v.id} hidden={{ inStock: v.inStock ? 'false' : 'true' }} tone="secondary" submit={v.inStock ? t('partner.portal.markOut') : t('partner.portal.markIn')} labels={done}>
                                  <span>{v.inStock ? t('partner.portal.inStock') : t('partner.portal.outOfStock')}</span>
                                </PartnerForm>
                              ) : (
                                <span>{v.inStock ? t('partner.portal.inStock') : t('partner.portal.outOfStock')}</span>
                              )}
                            </td>
                          </tr>
                        )),
                    )}
                  </tbody>
                </table>
              </div>
              {list.data.nextCursor !== null ? (
                <Link href={`/partner/stores/${id}?${new URLSearchParams({ ...Object.fromEntries(q), cursor: String(list.data.nextCursor) })}`} className="text-brand-navy text-bodySmall underline">
                  {t('partner.portal.next')}
                </Link>
              ) : null}
            </>
          ) : null}
        </section>
      </main>
    </>
  );
}
