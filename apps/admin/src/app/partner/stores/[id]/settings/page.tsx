import { notFound } from 'next/navigation';
import { ApiError } from '../../../../../components/ApiError';
import { PartnerForm } from '../../../../../components/partner/PartnerForm';
import { PartnerNav } from '../../../../../components/partner/PartnerNav';
import { Status } from '../../../../../components/partner/Status';
import { card, field, label } from '../../../../../components/partner/styles';
import { partnerApi } from '../../../../../lib/api';
import { storeNav, type Media, type Money } from '../../../../../lib/partner';
import { getTranslator } from '../../../../i18n';

export const dynamic = 'force-dynamic';

interface StoreDetail {
  id: string;
  name: string;
  description: { fr: string | null; en: string | null };
  returnPolicy: { fr: string | null; en: string | null };
  returnWindowDays: number | null;
  minimumOrder: Money | null;
  hideOutOfStock: boolean;
  landmark: string;
  hours: { weekday: number; opens: string; closes: string }[];
  logo: Media | null;
  cover: Media | null;
  verified: boolean;
}

/** The store page customers see: logo, cover, descriptions, hours, minimum order, return policy (§16.15). */
export default async function StoreSettingsPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { t, locale } = await getTranslator();
  const nav = await storeNav(id);
  if (!nav || !nav.can('CATALOGUE')) notFound();
  const r = await partnerApi<StoreDetail>(`/v1/partner/stores/${id}`);
  const done = { done: t('partner.portal.saved'), reason: t('partner.portal.reason') };
  const dayName = (d: number) => new Intl.DateTimeFormat(locale, { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, d))); // 2024-01-01 is a Monday

  return (
    <>
      <PartnerNav store={nav} active="settings" />
      <main className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-heading font-bold">{t('partner.portal.storePage')}</h1>
        {!r.ok ? <ApiError message={r.message ?? ''} /> : null}
        {r.ok ? (
          <>
            <section className={card}>
              <h2 className="text-title font-semibold">{t('partner.portal.images')}</h2>
              <div className="grid gap-4 sm:grid-cols-2">
                {(['logo', 'cover'] as const).map((kind) => {
                  const m = r.data[kind];
                  return (
                    <div key={kind} className="flex flex-col gap-2">
                      <span className="text-label font-semibold">{t(`partner.portal.${kind}` as Parameters<typeof t>[0])}</span>
                      {m ? (
                        <>
                          <img src={m.urls.medium} alt="" className="border-border-subtle max-h-40 w-auto rounded-md border object-contain" />
                          <Status status={m.status} />
                        </>
                      ) : null}
                      <PartnerForm op="storeImage" id={id} hidden={{ kind }} submit={t('partner.portal.upload')} labels={done}>
                        <input type="file" name="file" accept="image/jpeg,image/png,image/webp" required aria-label={t(`partner.portal.${kind}` as Parameters<typeof t>[0])} className="text-bodySmall" />
                      </PartnerForm>
                    </div>
                  );
                })}
              </div>
              {!r.data.verified ? <p className="text-bodySmall text-text-secondary">{t('partner.portal.photosHelp')}</p> : null}
            </section>

            <section className={card}>
              <h2 className="text-title font-semibold">{t('partner.portal.details')}</h2>
              <PartnerForm op="updateStore" id={id} submit={t('partner.portal.save')} reason="required" labels={done} className="flex flex-col gap-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className={label}>
                    <span>{t('partner.portal.descriptionFr')}</span>
                    <textarea name="descriptionFr" rows={4} maxLength={2000} defaultValue={r.data.description.fr ?? ''} className={field} />
                  </label>
                  <label className={label}>
                    <span>{t('partner.portal.descriptionEn')}</span>
                    <textarea name="descriptionEn" rows={4} maxLength={2000} defaultValue={r.data.description.en ?? ''} className={field} />
                  </label>
                  <label className={label}>
                    <span>{t('partner.portal.returnPolicyFr')}</span>
                    <textarea name="returnPolicyFr" rows={4} maxLength={4000} defaultValue={r.data.returnPolicy.fr ?? ''} className={field} />
                  </label>
                  <label className={label}>
                    <span>{t('partner.portal.returnPolicyEn')}</span>
                    <textarea name="returnPolicyEn" rows={4} maxLength={4000} defaultValue={r.data.returnPolicy.en ?? ''} className={field} />
                  </label>
                  <label className={label}>
                    <span>{t('partner.portal.returnWindowDays')}</span>
                    <input name="returnWindowDays" type="number" min={0} max={365} defaultValue={r.data.returnWindowDays ?? ''} className={field} />
                  </label>
                  <label className={label}>
                    <span>{t('partner.portal.minimumOrder')}</span>
                    <input name="minimumOrderMinor" inputMode="numeric" pattern="\d+" defaultValue={r.data.minimumOrder?.amountMinor ?? ''} className={field} />
                  </label>
                  <label className={label}>
                    <span>{t('partner.portal.landmark')}</span>
                    <input name="landmark" maxLength={300} defaultValue={r.data.landmark} className={field} />
                  </label>
                </div>
                <label className="flex items-center gap-2 text-bodySmall">
                  <input type="checkbox" name="hideOutOfStock" defaultChecked={r.data.hideOutOfStock} />
                  {t('partner.portal.hideOutOfStock')}
                </label>
              </PartnerForm>
            </section>

            <section className={card}>
              <h2 className="text-title font-semibold">{t('partner.portal.hours')}</h2>
              <PartnerForm op="hours" id={id} submit={t('partner.portal.save')} reason="required" labels={done} className="flex flex-col gap-3">
                {[1, 2, 3, 4, 5, 6, 7].map((d) => {
                  const h = r.data.hours.find((x) => x.weekday === d);
                  return (
                    <div key={d} className="flex flex-wrap items-center gap-2 text-bodySmall">
                      <span className="w-28 font-semibold capitalize">{dayName(d)}</span>
                      <input type="time" name={`opens${d}`} defaultValue={h?.opens ?? ''} aria-label={`${dayName(d)} ${t('partner.portal.opens')}`} className={field} />
                      <span>–</span>
                      <input type="time" name={`closes${d}`} defaultValue={h?.closes ?? ''} aria-label={`${dayName(d)} ${t('partner.portal.closes')}`} className={field} />
                      <label className="flex items-center gap-1">
                        <input type="checkbox" name={`closed${d}`} defaultChecked={!h} />
                        {t('partner.portal.closedDay')}
                      </label>
                    </div>
                  );
                })}
                <p className="text-text-secondary text-bodySmall">{t('partner.portal.hoursHelp')}</p>
              </PartnerForm>
            </section>
          </>
        ) : null}
      </main>
    </>
  );
}
