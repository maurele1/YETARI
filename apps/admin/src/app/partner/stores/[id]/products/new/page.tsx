import { notFound } from 'next/navigation';
import { PartnerForm } from '../../../../../../components/partner/PartnerForm';
import { card, field, label } from '../../../../../../components/partner/styles';
import { PartnerNav } from '../../../../../../components/partner/PartnerNav';
import { ProductFields } from '../../../../../../components/partner/ProductFields';
import { storeNav } from '../../../../../../lib/partner';
import { getTranslator } from '../../../../../i18n';

export const dynamic = 'force-dynamic';


/** New product: details and its first variant; more variants and photos on the product page (§16.15). */
export default async function NewProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { t } = await getTranslator();
  const nav = await storeNav(id);
  if (!nav || !nav.can('CATALOGUE')) notFound();
  return (
    <>
      <PartnerNav store={nav} active="products" />
      <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-heading font-bold">{t('partner.portal.newProduct')}</h1>
        <section className={card}>
          <PartnerForm op="createProduct" hidden={{ storeId: id }} submit={t('partner.portal.create')} labels={{ done: t('partner.portal.saved') }} className="flex flex-col gap-4">
            <ProductFields t={t} />
            <fieldset className="border-border-subtle flex flex-col gap-3 rounded-md border p-3">
              <legend className="text-label px-1 font-semibold">{t('partner.portal.firstVariant')}</legend>
              <label className={label}>
                <span>{t('partner.portal.optionTypes')}</span>
                <input name="optionTypes" placeholder="size:Taille:Size|colour:Couleur:Colour" className={field} />
                <span className="text-text-secondary">{t('partner.portal.optionTypesHelp')}</span>
              </label>
              <label className={label}>
                <span>{t('partner.portal.options')}</span>
                <input name="options" placeholder="size=M|colour=Rouge" className={field} />
              </label>
              <div className="grid gap-3 sm:grid-cols-3">
                <label className={label}>
                  <span>{t('partner.portal.priceFcfa')}</span>
                  <input name="priceMinor" required inputMode="numeric" pattern="\d+" className={field} />
                </label>
                <label className={label}>
                  <span>{t('partner.portal.sku')}</span>
                  <input name="sku" placeholder={t('partner.portal.skuAuto')} className={field} />
                </label>
                <label className={label}>
                  <span>{t('partner.portal.barcode')}</span>
                  <input name="barcode" className={field} />
                </label>
              </div>
              <label className="flex items-center gap-2 text-bodySmall">
                <input type="checkbox" name="trackInventory" />
                {t('partner.portal.trackInventory')}
              </label>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className={label}>
                  <span>{t('partner.portal.initialStock')}</span>
                  <input name="initialStock" type="number" min={0} className={field} />
                </label>
                <label className={label}>
                  <span>{t('partner.portal.lowStockThreshold')}</span>
                  <input name="lowStockThreshold" type="number" min={0} className={field} />
                </label>
              </div>
            </fieldset>
          </PartnerForm>
        </section>
      </main>
    </>
  );
}
