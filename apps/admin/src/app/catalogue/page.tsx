import { ApiError } from '../../components/ApiError';
import { Nav } from '../../components/Nav';
import { card, field, label } from '../../components/partner/styles';
import { adminApi } from '../../lib/api';
import { canSee, getMe } from '../../lib/me';
import { getTranslator } from '../i18n';
import { CatalogueForm } from './CatalogueForm';

export const dynamic = 'force-dynamic';

const MERCHANT_TYPES = ['RESTAURANT', 'GROCERY', 'SHOP', 'PHARMACY'] as const;

interface PendingProduct {
  id: string;
  name: { fr: string; en: string };
  itemClass: string | null;
  store: { id: string; name: string; merchant: string };
}
interface PendingPhoto {
  id: string;
  urls: { thumb: string; medium: string };
  store: { id: string; name: string };
}
interface Report {
  id: string;
  reason: string;
  note: string | null;
  product: { id: string; name: { fr: string; en: string }; unpublished: boolean };
  store: { id: string; name: string };
}
interface Category {
  key: string;
  name: { fr: string; en: string };
  merchantTypes: string[];
  position: number;
  active: boolean;
}

/** Catalogue moderation (§16.15): restricted items, new stores' photos, customer reports, categories, Verified badge. */
export default async function CataloguePage() {
  const { t, lang } = await getTranslator();
  const me = await getMe();
  const [products, photos, reports, categories] = await Promise.all([
    adminApi<PendingProduct[]>('/v1/admin/catalogue/moderation'),
    adminApi<PendingPhoto[]>('/v1/admin/media/pending'),
    adminApi<Report[]>('/v1/admin/catalogue/reports'),
    adminApi<Category[]>('/v1/admin/catalogue/categories'),
  ]);
  const labels = { reason: t('admin.catalogue.reason'), done: t('admin.catalogue.done') };
  const name = (n: { fr: string; en: string }) => (lang === 'en' ? n.en : n.fr);
  const canApprove = canSee(me, 'catalogue.APPROVE');
  const canEdit = canSee(me, 'catalogue.EDIT');

  return (
    <>
      <Nav active="catalogue" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-heading font-bold">{t('admin.catalogue.title')}</h1>

        <section className={card}>
          <h2 className="text-title font-semibold">{t('admin.catalogue.restricted')}</h2>
          {!products.ok ? <ApiError message={products.message ?? ''} /> : null}
          {products.ok && products.data.length === 0 ? <p className="text-bodySmall text-text-secondary">{t('admin.catalogue.empty')}</p> : null}
          {products.ok
            ? products.data.map((p) => (
                <article key={p.id} className="border-border-subtle flex flex-col gap-2 rounded-md border p-3">
                  <div className="flex flex-wrap gap-3">
                    <strong>{name(p.name)}</strong>
                    <span className="text-bodySmall">{p.itemClass ? t(`partner.itemClass.${p.itemClass}` as Parameters<typeof t>[0]) : ''}</span>
                    <span className="text-bodySmall text-text-secondary">
                      {p.store.merchant} · {p.store.name}
                    </span>
                  </div>
                  {canApprove ? (
                    <CatalogueForm
                      op="product"
                      id={p.id}
                      labels={labels}
                      buttons={[
                        { name: 'decision', value: 'APPROVE', label: t('admin.catalogue.approve') },
                        { name: 'decision', value: 'REJECT', label: t('admin.catalogue.reject'), tone: 'danger' },
                      ]}
                    />
                  ) : null}
                </article>
              ))
            : null}
        </section>

        <section className={card}>
          <h2 className="text-title font-semibold">{t('admin.catalogue.photos')}</h2>
          {!photos.ok ? <ApiError message={photos.message ?? ''} /> : null}
          {photos.ok && photos.data.length === 0 ? <p className="text-bodySmall text-text-secondary">{t('admin.catalogue.empty')}</p> : null}
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {photos.ok
              ? photos.data.map((m) => (
                  <li key={m.id} className="border-border-subtle flex flex-col gap-2 rounded-md border p-3">
                    <img src={m.urls.medium} alt="" className="max-h-60 w-full rounded-md object-contain" />
                    <span className="text-bodySmall text-text-secondary">{m.store.name}</span>
                    {canApprove ? (
                      <CatalogueForm
                        op="photo"
                        id={m.id}
                        labels={labels}
                        buttons={[
                          { name: 'decision', value: 'APPROVE', label: t('admin.catalogue.approve') },
                          { name: 'decision', value: 'REJECT', label: t('admin.catalogue.reject'), tone: 'danger' },
                        ]}
                      />
                    ) : null}
                  </li>
                ))
              : null}
          </ul>
        </section>

        <section className={card}>
          <h2 className="text-title font-semibold">{t('admin.catalogue.reports')}</h2>
          {!reports.ok ? <ApiError message={reports.message ?? ''} /> : null}
          {reports.ok && reports.data.length === 0 ? <p className="text-bodySmall text-text-secondary">{t('admin.catalogue.empty')}</p> : null}
          {reports.ok
            ? reports.data.map((r) => (
                <article key={r.id} className="border-border-subtle flex flex-col gap-2 rounded-md border p-3">
                  <div className="flex flex-wrap gap-3">
                    <strong>{name(r.product.name)}</strong>
                    <span className="text-bodySmall">{t(`admin.catalogue.reportReason.${r.reason}` as Parameters<typeof t>[0])}</span>
                    <span className="text-bodySmall text-text-secondary">{r.store.name}</span>
                  </div>
                  {r.note ? <p className="text-bodySmall">{r.note}</p> : null}
                  {canEdit ? (
                    <CatalogueForm
                      op="report"
                      id={r.id}
                      labels={labels}
                      buttons={[
                        { name: 'action', value: 'DISMISS', label: t('admin.catalogue.dismiss'), tone: 'secondary' },
                        { name: 'action', value: 'UNPUBLISH', label: t('admin.catalogue.unpublish'), tone: 'danger' },
                      ]}
                    />
                  ) : null}
                </article>
              ))
            : null}
        </section>

        {canSee(me, 'merchants.APPROVE') ? (
          <section className={card}>
            <h2 className="text-title font-semibold">{t('admin.catalogue.verify')}</h2>
            <p className="text-bodySmall text-text-secondary">{t('admin.catalogue.verifyHelp')}</p>
            <CatalogueForm
              op="verify"
              labels={labels}
              buttons={[
                { name: 'verified', value: 'true', label: t('admin.catalogue.giveBadge') },
                { name: 'verified', value: 'false', label: t('admin.catalogue.removeBadge'), tone: 'secondary' },
              ]}
            >
              <input name="id" required placeholder={t('admin.catalogue.storeId')} aria-label={t('admin.catalogue.storeId')} className={`${field} w-80`} />
            </CatalogueForm>
          </section>
        ) : null}

        <section className={card}>
          <h2 className="text-title font-semibold">{t('admin.catalogue.categories')}</h2>
          {!categories.ok ? <ApiError message={categories.message ?? ''} /> : null}
          {categories.ok ? (
            <ul className="text-bodySmall flex flex-col gap-1">
              {categories.data.map((c) => (
                <li key={c.key}>
                  <strong>{name(c.name)}</strong> <span className="text-text-secondary">({c.key})</span> · {c.merchantTypes.join(', ')} · {c.active ? t('admin.catalogue.active') : t('admin.catalogue.inactive')}
                </li>
              ))}
            </ul>
          ) : null}
          {canEdit ? (
            <CatalogueForm op="category" labels={labels} buttons={[{ label: t('admin.catalogue.saveCategory') }]} className="flex flex-col gap-3">
              <div className="grid gap-3 sm:grid-cols-4">
                <label className={label}>
                  <span>{t('admin.catalogue.key')}</span>
                  <input name="key" required pattern="[a-z][a-z0-9_\-]{1,39}" className={field} />
                </label>
                <label className={label}>
                  <span>{t('partner.portal.nameFr')}</span>
                  <input name="nameFr" required className={field} />
                </label>
                <label className={label}>
                  <span>{t('partner.portal.nameEn')}</span>
                  <input name="nameEn" required className={field} />
                </label>
                <label className={label}>
                  <span>{t('admin.catalogue.position')}</span>
                  <input name="position" type="number" min={0} max={1000} defaultValue={0} className={field} />
                </label>
              </div>
              <fieldset className="flex flex-wrap gap-3 text-bodySmall">
                {MERCHANT_TYPES.map((m) => (
                  <label key={m} className="flex items-center gap-1">
                    <input type="checkbox" name="merchantType" value={m} />
                    {t(`admin.catalogue.merchantType.${m}` as Parameters<typeof t>[0])}
                  </label>
                ))}
                <label className="flex items-center gap-1">
                  <input type="checkbox" name="active" defaultChecked />
                  {t('admin.catalogue.active')}
                </label>
              </fieldset>
            </CatalogueForm>
          ) : null}
        </section>
      </main>
    </>
  );
}
