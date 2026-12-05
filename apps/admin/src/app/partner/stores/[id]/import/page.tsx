import { notFound } from 'next/navigation';
import { PartnerNav } from '../../../../../components/partner/PartnerNav';
import { card } from '../../../../../components/partner/styles';
import { storeNav } from '../../../../../lib/partner';
import { getTranslator } from '../../../../i18n';
import { ImportForm } from './ImportForm';

export const dynamic = 'force-dynamic';

const COLUMNS = ['product_key', 'name_fr', 'name_en', 'description_fr', 'description_en', 'category', 'brand', 'status', 'size_class', 'item_class', 'option_types', 'options', 'sku', 'barcode', 'price', 'sale_price', 'sale_start', 'sale_end', 'track_inventory', 'stock', 'low_stock_threshold', 'in_stock'];
const CODES = ['REQUIRED', 'INVALID', 'CANNOT_CHANGE', 'PRICE_INVALID', 'SALE_PRICE_INVALID', 'SALE_DATES_INVALID', 'SKU_TAKEN', 'BARCODE_TAKEN', 'VARIANT_OPTIONS_INVALID', 'VARIANT_EXISTS', 'PRODUCT_NOT_FOUND', 'ITEM_PROHIBITED', 'ITEM_CLASS_UNKNOWN', 'STOCK_QUANTITY_INVALID', 'STOCK_NOT_TRACKED'];

/** Import and export the catalogue as CSV or Excel, with a preview before anything changes (§16.15). */
export default async function ImportPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { t, has } = await getTranslator();
  const nav = await storeNav(id);
  if (!nav || !nav.can('CATALOGUE')) notFound();
  const codeLabels = Object.fromEntries(CODES.map((c) => [c, has(`partner.import.code.${c}`) ? t(`partner.import.code.${c}` as Parameters<typeof t>[0]) : has(`errors.${c}`) ? t(`errors.${c}` as Parameters<typeof t>[0]) : c]));
  return (
    <>
      <PartnerNav store={nav} active="import" />
      <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-heading font-bold">{t('partner.portal.nav.import')}</h1>
        <section className={card}>
          <h2 className="text-title font-semibold">{t('partner.import.export')}</h2>
          <p className="text-bodySmall text-text-secondary">{t('partner.import.exportHelp')}</p>
          <div className="flex flex-wrap gap-2">
            <a href={`/partner/stores/${id}/export?format=xlsx`} className="border-brand-navy text-brand-navy rounded-md border px-3 py-2 text-bodySmall font-semibold">
              Excel (.xlsx)
            </a>
            <a href={`/partner/stores/${id}/export?format=csv`} className="border-brand-navy text-brand-navy rounded-md border px-3 py-2 text-bodySmall font-semibold">
              CSV
            </a>
          </div>
        </section>
        <section className={card}>
          <h2 className="text-title font-semibold">{t('partner.import.title')}</h2>
          <p className="text-bodySmall text-text-secondary">{t('partner.import.help')}</p>
          {!nav.can('PRICES') || !nav.can('STOCK') ? <p className="text-bodySmall text-status-error">{t('partner.import.needsPermissions')}</p> : null}
          <ImportForm
            storeId={id}
            codeLabels={codeLabels}
            labels={{
              file: t('partner.import.file'),
              reason: t('partner.portal.reason'),
              preview: t('partner.import.preview'),
              apply: t('partner.import.apply'),
              applied: t('partner.import.applied'),
              summary: t('partner.import.summary'),
              errors: t('partner.import.errors'),
              line: t('partner.import.line'),
              column: t('partner.import.column'),
              problem: t('partner.import.problem'),
              noErrors: t('partner.import.noErrors'),
              chooseAgain: t('partner.import.chooseAgain'),
            }}
          />
          <details>
            <summary className="cursor-pointer text-bodySmall font-semibold">{t('partner.import.columns')}</summary>
            <p className="text-bodySmall mt-2 font-mono">{COLUMNS.join(';')}</p>
            <p className="text-bodySmall text-text-secondary mt-2">{t('partner.import.columnsHelp')}</p>
          </details>
        </section>
      </main>
    </>
  );
}
