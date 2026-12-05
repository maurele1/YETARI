import Link from 'next/link';
import { PartnerForm } from '../../components/partner/PartnerForm';
import { PartnerNav } from '../../components/partner/PartnerNav';
import { getMyMerchants } from '../../lib/partner';
import { getTranslator } from '../i18n';
import { Status } from '../../components/partner/Status';

export const dynamic = 'force-dynamic';

const card = 'bg-surface-card shadow-card flex flex-col gap-4 rounded-lg p-4 sm:p-6';

/** Portal home: my merchants and stores, with the merchant terms to accept first (§16.15). */
export default async function PartnerHome() {
  const { t } = await getTranslator();
  const merchants = await getMyMerchants();
  return (
    <>
      <PartnerNav />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-heading font-bold">{t('partner.portal.home')}</h1>
        {merchants.length === 0 ? <p className="text-text-secondary">{t('partner.portal.noStore')}</p> : null}
        {merchants.map((m) => (
          <section key={m.id} className={card}>
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="text-title font-semibold">{m.displayName}</h2>
              <Status status={m.status} />
              {m.owner ? <span className="text-bodySmall text-text-secondary">{t('partner.portal.owner')}</span> : null}
            </div>
            {m.terms && !m.terms.accepted ? (
              <div className="border-status-pending flex flex-col gap-2 rounded-md border p-3">
                <p className="text-bodySmall">{t('partner.portal.termsNeeded', { version: m.terms.version })}</p>
                {m.owner ? (
                  <PartnerForm op="acceptTerms" id={m.id} hidden={{ version: m.terms.version }} submit={t('partner.portal.acceptTerms')} labels={{ done: t('partner.portal.saved') }}>
                    <label className="flex items-center gap-2 text-bodySmall">
                      <input type="checkbox" required />
                      {t('partner.portal.termsCheckbox')}
                    </label>
                  </PartnerForm>
                ) : (
                  <p className="text-bodySmall text-text-secondary">{t('partner.portal.termsOwnerOnly')}</p>
                )}
              </div>
            ) : null}
            <ul className="flex flex-col gap-2">
              {m.stores.map((s) => (
                <li key={s.id} className="border-border-subtle flex flex-wrap items-center gap-3 rounded-md border p-3">
                  <Link href={`/partner/stores/${s.id}`} className="text-brand-navy font-semibold underline">
                    {s.name}
                  </Link>
                  <Status status={s.status} />
                  {s.verified ? <span className="text-bodySmall text-status-success font-semibold">{t('partner.portal.verified')}</span> : null}
                  <span className="text-bodySmall text-text-secondary">{s.permissions.map((p) => t(`partner.permission.${p}` as Parameters<typeof t>[0])).join(', ')}</span>
                </li>
              ))}
            </ul>
            {m.owner ? (
              <Link href={`/partner/merchants/${m.id}/staff`} className="text-brand-navy text-bodySmall underline">
                {t('partner.portal.nav.staff')}
              </Link>
            ) : null}
          </section>
        ))}
      </main>
    </>
  );
}
