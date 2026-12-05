import { notFound } from 'next/navigation';
import { PartnerNav } from '../../../../../components/partner/PartnerNav';
import { card } from '../../../../../components/partner/styles';
import { partnerApi } from '../../../../../lib/api';
import { formatMoney, storeNav, type Money } from '../../../../../lib/partner';
import { getTranslator } from '../../../../i18n';
import { BulkPriceForm } from './BulkPriceForm';

export const dynamic = 'force-dynamic';

const REPORT_DAYS = 30; // not-a-rule: default report window
const DAY_MS = 86_400_000; // not-a-rule: unit conversion

interface Report {
  sales: { variantId: string; name: { fr: string; en: string }; units: number; revenue: Money }[];
  bestSellers: { variantId: string; name: { fr: string; en: string }; units: number; revenue: Money }[];
  stockValue: Money;
}

/** Bulk price changes and the store's sales report (§16.15). */
export default async function BulkPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { t, lang } = await getTranslator();
  const nav = await storeNav(id);
  if (!nav || !(nav.can('PRICES') || nav.can('FINANCE_VIEW'))) notFound();
  const to = new Date();
  const from = new Date(to.getTime() - REPORT_DAYS * DAY_MS);
  const report = nav.can('FINANCE_VIEW') ? await partnerApi<Report>(`/v1/partner/stores/${id}/catalogue/reports?${new URLSearchParams({ from: from.toISOString(), to: to.toISOString() })}`) : null;
  return (
    <>
      <PartnerNav store={nav} active="bulk" />
      <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6">
        {nav.can('PRICES') ? (
          <section className={card}>
            <h2 className="text-title font-semibold">{t('partner.bulk.title')}</h2>
            <p className="text-bodySmall text-text-secondary">{t('partner.bulk.help')}</p>
            <BulkPriceForm
              storeId={id}
              lang={lang}
              problemLabels={{ PRICE_INVALID: t('errors.PRICE_INVALID'), SALE_PRICE_INVALID: t('errors.SALE_PRICE_INVALID') }}
              labels={{
                mode: t('partner.bulk.mode'),
                percent: t('partner.bulk.percent'),
                fixed: t('partner.bulk.fixed'),
                value: t('partner.bulk.value'),
                category: t('partner.portal.category'),
                allProducts: t('partner.bulk.allProducts'),
                reason: t('partner.portal.reason'),
                preview: t('partner.import.preview'),
                apply: t('partner.import.apply'),
                applied: t('partner.bulk.applied'),
                product: t('partner.portal.product'),
                from: t('partner.bulk.from'),
                to: t('partner.bulk.to'),
                problems: t('partner.bulk.problems'),
              }}
            />
          </section>
        ) : null}
        {report?.ok ? (
          <section className={card}>
            <h2 className="text-title font-semibold">{t('partner.report.title', { days: REPORT_DAYS })}</h2>
            <p className="text-bodySmall">
              {t('partner.report.stockValue')}: <strong>{formatMoney(report.data.stockValue, lang)}</strong>
            </p>
            <h3 className="font-semibold">{t('partner.report.bestSellers')}</h3>
            {report.data.bestSellers.length === 0 ? <p className="text-bodySmall text-text-secondary">{t('partner.report.noSales')}</p> : null}
            <ol className="text-bodySmall flex list-decimal flex-col gap-1 pl-5">
              {report.data.bestSellers.map((s) => (
                <li key={s.variantId}>
                  {lang === 'en' ? s.name.en : s.name.fr} · {t('partner.report.units', { units: s.units })} · {formatMoney(s.revenue, lang)}
                </li>
              ))}
            </ol>
          </section>
        ) : null}
      </main>
    </>
  );
}
