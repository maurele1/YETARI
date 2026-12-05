import { notFound } from 'next/navigation';
import { ApiError } from '../../../../../components/ApiError';
import { PartnerForm } from '../../../../../components/partner/PartnerForm';
import { PartnerNav } from '../../../../../components/partner/PartnerNav';
import { card, field, label } from '../../../../../components/partner/styles';
import { partnerApi } from '../../../../../lib/api';
import { getMyMerchants, PERMISSIONS } from '../../../../../lib/partner';
import { getTranslator } from '../../../../i18n';

export const dynamic = 'force-dynamic';

interface StaffRow {
  membershipId: string;
  userId: string;
  name: string | null;
  phone: string | null;
  storeId: string;
  storeName: string;
  permissions: string[];
}

/** Merchant staff (§16.15): each person gets permissions per store; removal applies at once. */
export default async function StaffPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { t } = await getTranslator();
  const merchant = (await getMyMerchants()).find((m) => m.id === id);
  if (!merchant) notFound();
  const stores = merchant.stores.filter((s) => merchant.owner || s.permissions.includes('STAFF_ADMIN'));
  if (stores.length === 0) notFound();
  const r = await partnerApi<StaffRow[]>(`/v1/partner/merchants/${id}/staff`);
  const done = { done: t('partner.portal.saved'), reason: t('partner.portal.reason') };
  const perm = (p: string) => t(`partner.permission.${p}` as Parameters<typeof t>[0]);
  const first = stores[0]!;
  const nav = { id: first.id, name: merchant.displayName, merchantId: id, can: (p: string) => merchant.owner || first.permissions.includes(p), staffAdmin: true };

  return (
    <>
      <PartnerNav store={nav} active="staff" />
      <main className="mx-auto flex max-w-5xl flex-col gap-6 px-4 py-8 sm:px-6">
        <h1 className="text-heading font-bold">{t('partner.staff.title')}</h1>
        <p className="text-bodySmall text-text-secondary">{t('partner.staff.help')}</p>
        <section className={card}>
          <h2 className="text-title font-semibold">{t('partner.staff.add')}</h2>
          <PartnerForm op="staffAdd" id={id} submit={t('partner.staff.addButton')} labels={done} className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className={label}>
                <span>{t('admin.signIn.phone')}</span>
                <input name="phone" type="tel" required className={field} />
              </label>
              <label className={label}>
                <span>{t('partner.staff.name')}</span>
                <input name="name" maxLength={120} className={field} />
              </label>
            </div>
            <fieldset className="flex flex-wrap gap-3 text-bodySmall">
              <legend className="text-label mb-1 font-semibold">{t('partner.staff.stores')}</legend>
              {stores.map((s) => (
                <label key={s.id} className="flex items-center gap-1">
                  <input type="checkbox" name="storeId" value={s.id} />
                  {s.name}
                </label>
              ))}
            </fieldset>
            <fieldset className="flex flex-wrap gap-3 text-bodySmall">
              <legend className="text-label mb-1 font-semibold">{t('partner.staff.permissions')}</legend>
              {PERMISSIONS.map((p) => (
                <label key={p} className="flex items-center gap-1">
                  <input type="checkbox" name="permission" value={p} />
                  {perm(p)}
                </label>
              ))}
            </fieldset>
            <p className="text-bodySmall text-text-secondary">{t('partner.staff.grantHelp')}</p>
          </PartnerForm>
        </section>

        <section className={card}>
          <h2 className="text-title font-semibold">{t('partner.staff.list')}</h2>
          {!r.ok ? <ApiError message={r.message ?? ''} /> : null}
          {r.ok && r.data.length === 0 ? <p className="text-bodySmall text-text-secondary">{t('partner.staff.none')}</p> : null}
          {r.ok
            ? r.data.map((m) => (
                <article key={m.membershipId} className="border-border-subtle flex flex-col gap-2 rounded-md border p-3">
                  <div className="flex flex-wrap gap-3">
                    <strong>{m.name ?? m.phone}</strong>
                    <span className="text-bodySmall text-text-secondary">{m.phone}</span>
                    <span className="text-bodySmall">{m.storeName}</span>
                  </div>
                  <PartnerForm op="staffUpdate" id={id} hidden={{ membershipId: m.membershipId }} tone="secondary" submit={t('partner.portal.save')} labels={done}>
                    {PERMISSIONS.map((p) => (
                      <label key={p} className="flex items-center gap-1 text-bodySmall">
                        <input type="checkbox" name="permission" value={p} defaultChecked={m.permissions.includes(p)} />
                        {perm(p)}
                      </label>
                    ))}
                  </PartnerForm>
                  <PartnerForm op="staffRemove" id={id} hidden={{ membershipId: m.membershipId }} tone="danger" reason="required" submit={t('partner.staff.remove')} labels={done} />
                </article>
              ))
            : null}
        </section>
      </main>
    </>
  );
}
