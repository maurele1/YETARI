import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ApiError } from '../../../../components/ApiError';
import { PartnerForm } from '../../../../components/partner/PartnerForm';
import { PartnerNav } from '../../../../components/partner/PartnerNav';
import { ProductFields } from '../../../../components/partner/ProductFields';
import { Status } from '../../../../components/partner/Status';
import { card, field, label } from '../../../../components/partner/styles';
import { partnerApi } from '../../../../lib/api';
import { formatMoney, optionsLabel, storeNav, toLocalInput, type Product } from '../../../../lib/partner';
import { getTranslator } from '../../../i18n';

export const dynamic = 'force-dynamic';

const RECENT = 10; // not-a-rule: movements shown per variant

interface Movement {
  id: string;
  kind: string;
  delta: number;
  reason: string | null;
  orderId: string | null;
  createdAt: string;
}

/** A product: details, photos (up to 8), variants with prices, sale prices and stock (§16.15). */
export default async function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { t, lang } = await getTranslator();
  const r = await partnerApi<Product>(`/v1/partner/products/${id}`);
  if (!r.ok && (r.status === 404 || r.status === 403)) notFound();
  if (!r.ok) return <ApiError message={r.message ?? ''} />;
  const p = r.data;
  const nav = await storeNav(p.storeId);
  if (!nav) notFound();
  const can = nav.can;
  const live = p.variants.filter((v) => !v.archived);
  const movements = can('STOCK')
    ? await Promise.all(live.map((v) => (v.trackInventory ? partnerApi<Movement[]>(`/v1/partner/variants/${v.id}/movements`) : Promise.resolve(null))))
    : [];
  const done = { done: t('partner.portal.saved'), reason: t('partner.portal.reason') };
  const photoIds = p.photos.map((x) => x.id);
  const fmtDate = new Intl.DateTimeFormat(lang, { dateStyle: 'short', timeStyle: 'short' });

  return (
    <>
      <PartnerNav store={nav} active="products" />
      <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6">
        <Link href={`/partner/stores/${p.storeId}`} className="text-brand-navy text-bodySmall underline">
          ← {t('partner.portal.nav.products')}
        </Link>
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-heading font-bold">{lang === 'en' ? p.name.en : p.name.fr}</h1>
          <Status status={p.status} />
          {p.moderationStatus !== 'NOT_REQUIRED' ? <Status status={p.moderationStatus} /> : null}
          {p.unpublished ? <span className="text-status-error text-bodySmall font-semibold">{t('partner.portal.unpublished')}</span> : null}
        </div>
        {p.moderationStatus === 'PENDING' ? <p className="text-bodySmall text-text-secondary">{t('partner.portal.moderationPending')}</p> : null}

        {can('CATALOGUE') ? (
          <section className={card}>
            <h2 className="text-title font-semibold">{t('partner.portal.details')}</h2>
            <PartnerForm op="updateProduct" id={p.id} submit={t('partner.portal.save')} labels={done} className="flex flex-col gap-4">
              <ProductFields t={t} p={{ nameFr: p.name.fr, nameEn: p.name.en, descriptionFr: p.description.fr, descriptionEn: p.description.en, category: p.category, brand: p.brand, itemClass: p.itemClass, status: p.status }} />
            </PartnerForm>
            <div className="flex flex-wrap gap-2">
              <PartnerForm op="duplicateProduct" id={p.id} tone="secondary" submit={t('partner.portal.duplicate')} labels={done} />
              <PartnerForm op="deleteProduct" id={p.id} hidden={{ storeId: p.storeId }} tone="danger" submit={t('partner.portal.delete')} labels={done} />
            </div>
            <p className="text-bodySmall text-text-secondary">{t('partner.portal.deleteHelp')}</p>
          </section>
        ) : null}

        <section className={card}>
          <h2 className="text-title font-semibold">
            {t('partner.portal.photos')} ({p.photos.length}/8)
          </h2>
          <ul className="flex flex-wrap gap-3">
            {p.photos.map((m, i) => (
              <li key={m.id} className="flex w-36 flex-col gap-2">
                <img src={m.urls.thumb} alt="" width={144} height={144} className="border-border-subtle h-36 w-36 rounded-md border object-cover" />
                <Status status={m.status} />
                {m.rejectReason ? <span className="text-bodySmall text-status-error">{m.rejectReason}</span> : null}
                {can('CATALOGUE') ? (
                  <div className="flex flex-wrap gap-1">
                    {i > 0 ? (
                      <PartnerForm op="setPhotos" id={p.id} hidden={{ photoId: [...photoIds.slice(0, i - 1), m.id, photoIds[i - 1] as string, ...photoIds.slice(i + 1)] }} tone="secondary" submit="←" labels={done} />
                    ) : null}
                    <PartnerForm op="setPhotos" id={p.id} hidden={{ photoId: photoIds.filter((x) => x !== m.id) }} tone="secondary" submit={t('partner.portal.remove')} labels={done} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
          {can('CATALOGUE') && p.photos.length < 8 ? (
            <PartnerForm op="uploadPhoto" id={p.id} hidden={{ storeId: p.storeId, photoId: photoIds }} submit={t('partner.portal.upload')} labels={done}>
              <input type="file" name="file" accept="image/jpeg,image/png,image/webp" required aria-label={t('partner.portal.photo')} className="text-bodySmall" />
            </PartnerForm>
          ) : null}
          <p className="text-bodySmall text-text-secondary">{t('partner.portal.photosHelp')}</p>
        </section>

        <section className={card}>
          <h2 className="text-title font-semibold">{t('partner.portal.variants')}</h2>
          {live.map((v, i) => {
            const moves = movements[i];
            return (
              <article key={v.id} className="border-border-subtle flex flex-col gap-3 rounded-md border p-3">
                <div className="flex flex-wrap items-baseline gap-3">
                  <h3 className="font-semibold">{optionsLabel(v.options) || t('partner.portal.single')}</h3>
                  <span className="text-bodySmall text-text-secondary">SKU {v.sku}</span>
                  <span className="font-semibold">{formatMoney(v.price, lang)}</span>
                  {v.compareAt ? <span className="text-bodySmall text-text-secondary line-through">{formatMoney(v.compareAt, lang)}</span> : null}
                  <span className="text-bodySmall">{v.trackInventory ? t('partner.portal.inStockCount', { quantity: v.stockQuantity ?? 0 }) : v.inStock ? t('partner.portal.inStock') : t('partner.portal.outOfStock')}</span>
                </div>

                {can('PRICES') ? (
                  <PartnerForm op="setPrice" id={v.id} submit={t('partner.portal.savePrice')} reason="required" labels={done}>
                    <label className={label}>
                      <span>{t('partner.portal.priceFcfa')}</span>
                      <input name="priceMinor" required inputMode="numeric" pattern="\d+" defaultValue={v.regularPrice.amountMinor} className={`${field} w-28`} />
                    </label>
                    <label className={label}>
                      <span>{t('partner.portal.salePrice')}</span>
                      <input name="salePriceMinor" inputMode="numeric" pattern="\d+" defaultValue={v.sale?.price.amountMinor ?? ''} className={`${field} w-28`} />
                    </label>
                    <label className={label}>
                      <span>{t('partner.portal.saleStarts')}</span>
                      <input name="saleStartsAt" type="datetime-local" defaultValue={toLocalInput(v.sale?.startsAt)} className={field} />
                    </label>
                    <label className={label}>
                      <span>{t('partner.portal.saleEnds')}</span>
                      <input name="saleEndsAt" type="datetime-local" defaultValue={toLocalInput(v.sale?.endsAt)} className={field} />
                    </label>
                  </PartnerForm>
                ) : null}

                {can('STOCK') && v.trackInventory ? (
                  <PartnerForm op="moveStock" id={v.id} submit={t('partner.portal.saveStock')} reason="optional" labels={done}>
                    <select name="kind" className={field} aria-label={t('partner.portal.stockAction')}>
                      {['RECEIVED', 'COUNT', 'ADJUSTED', 'RETURNED'].map((k) => (
                        <option key={k} value={k}>
                          {t(`partner.stockKind.${k}` as Parameters<typeof t>[0])}
                        </option>
                      ))}
                    </select>
                    <input name="amount" type="number" min={0} required aria-label={t('partner.portal.quantity')} placeholder={t('partner.portal.quantity')} className={`${field} w-24`} />
                  </PartnerForm>
                ) : null}
                {can('STOCK') && !v.trackInventory ? (
                  <PartnerForm op="availability" id={v.id} hidden={{ inStock: v.inStock ? 'false' : 'true' }} tone="secondary" submit={v.inStock ? t('partner.portal.markOut') : t('partner.portal.markIn')} labels={done} />
                ) : null}

                {can('CATALOGUE') ? (
                  <PartnerForm op="updateVariant" id={v.id} tone="secondary" submit={t('partner.portal.save')} labels={done}>
                    <label className={label}>
                      <span>{t('partner.portal.barcode')}</span>
                      <input name="barcode" defaultValue={v.barcode ?? ''} className={`${field} w-40`} />
                    </label>
                    <label className={label}>
                      <span>{t('partner.portal.lowStockThreshold')}</span>
                      <input name="lowStockThreshold" type="number" min={0} defaultValue={v.lowStockThreshold ?? ''} className={`${field} w-24`} />
                    </label>
                    {live.length > 1 ? (
                      <label className="flex items-center gap-2 text-bodySmall">
                        <input type="checkbox" name="archived" />
                        {t('partner.portal.archiveVariant')}
                      </label>
                    ) : null}
                  </PartnerForm>
                ) : null}

                {moves?.ok && moves.data.length > 0 ? (
                  <details>
                    <summary className="cursor-pointer text-bodySmall">{t('partner.portal.movements')}</summary>
                    <ul className="text-bodySmall mt-2 flex flex-col gap-1">
                      {moves.data.slice(0, RECENT).map((m) => (
                        <li key={m.id}>
                          {fmtDate.format(new Date(m.createdAt))} · {t(`partner.stockKind.${m.kind}` as Parameters<typeof t>[0])} · {m.delta > 0 ? `+${m.delta}` : m.delta}
                          {m.reason ? ` · ${m.reason}` : ''}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </article>
            );
          })}

          {can('CATALOGUE') && can('PRICES') && p.optionTypes.length > 0 ? (
            <details className="border-border-subtle rounded-md border p-3">
              <summary className="cursor-pointer font-semibold">{t('partner.portal.addVariant')}</summary>
              <PartnerForm op="addVariant" id={p.id} submit={t('partner.portal.create')} labels={done} className="mt-3 flex flex-wrap items-end gap-2">
                <label className={label}>
                  <span>{t('partner.portal.options')}</span>
                  <input name="options" required placeholder={p.optionTypes.map((o) => `${o.key}=…`).join('|')} className={field} />
                </label>
                <label className={label}>
                  <span>{t('partner.portal.priceFcfa')}</span>
                  <input name="priceMinor" required inputMode="numeric" pattern="\d+" className={`${field} w-28`} />
                </label>
                <label className={label}>
                  <span>{t('partner.portal.barcode')}</span>
                  <input name="barcode" className={`${field} w-40`} />
                </label>
                <label className="flex items-center gap-2 text-bodySmall">
                  <input type="checkbox" name="trackInventory" />
                  {t('partner.portal.trackInventory')}
                </label>
                <label className={label}>
                  <span>{t('partner.portal.initialStock')}</span>
                  <input name="initialStock" type="number" min={0} className={`${field} w-24`} />
                </label>
              </PartnerForm>
            </details>
          ) : null}
        </section>
      </main>
    </>
  );
}
