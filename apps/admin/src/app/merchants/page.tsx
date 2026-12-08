import { ApiError } from '../../components/ApiError';
import { Nav } from '../../components/Nav';
import { Status } from '../../components/partner/Status';
import { card, field } from '../../components/partner/styles';
import { adminApi } from '../../lib/api';
import { canSee, getMe } from '../../lib/me';
import { loadScopeOptions } from '../../lib/scope-data';
import { OpsForm } from '../operations/OpsForm';
import { getTranslator } from '../i18n';

export const dynamic = 'force-dynamic';

interface MerchantRow {
  id: string;
  displayName: string;
  legalName: string;
  type: string;
  status: string;
  countryCode: string;
  termsAcceptedAt: string | null;
  stores: { id: string; name: string; status: string; cityId: string; archivedAt: string | null }[];
}

/** Merchants and their stores (§16.15): approve or suspend, open, pause or close a store, each with a reason (audited). */
export default async function MerchantsPage({ searchParams }: { searchParams: Promise<{ country?: string; status?: string }> }) {
  const sp = await searchParams;
  const { t } = await getTranslator();
  const me = await getMe();
  const options = await loadScopeOptions();
  const country = options.countries.find((c) => c.code === sp.country)?.code ?? options.countries[0]?.code ?? 'CM';
  const merchants = await adminApi<MerchantRow[]>(`/v1/admin/merchants?country=${country}`);
  const rows = merchants.ok ? merchants.data.filter((m) => !sp.status || m.status === sp.status) : [];
  const canApprove = canSee(me, 'merchants.APPROVE');
  const canEdit = canSee(me, 'merchants.EDIT');
  const labels = { reason: t('admin.ops.reason'), done: t('admin.ops.done') };

  return (
    <>
      <Nav active="merchants" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        <h1 className="text-heading font-bold">{t('admin.merchants.title')}</h1>
        <form className="bg-surface-card shadow-card flex flex-wrap items-end gap-3 rounded-lg p-4">
          <label className="flex flex-col text-bodySmall">
            {t('admin.scope.country')}
            <select name="country" defaultValue={country} className={field}>
              {options.countries.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.code}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col text-bodySmall">
            {t('admin.merchants.status')}
            <select name="status" defaultValue={sp.status ?? ''} className={field}>
              <option value="">{t('customer.filter.all')}</option>
              {['PENDING', 'APPROVED', 'SUSPENDED', 'REJECTED'].map((s) => (
                <option key={s} value={s}>
                  {t(`partner.status.${s}` as Parameters<typeof t>[0])}
                </option>
              ))}
            </select>
          </label>
          <button className="border-brand-navy text-brand-navy rounded-md border px-4 py-2 text-bodySmall">{t('admin.scope.apply')}</button>
        </form>
        {!merchants.ok ? <ApiError message={merchants.message ?? t('errors.generic')} /> : null}
        {merchants.ok && rows.length === 0 ? <p className="text-text-secondary">{t('admin.merchants.none')}</p> : null}
        {rows.map((m) => (
          <article key={m.id} className={card}>
            <div className="flex flex-wrap items-center gap-3">
              <strong className="text-title">{m.displayName}</strong>
              <Status status={m.status} />
              <span className="text-bodySmall text-text-secondary">
                {m.legalName} · {t(`admin.merchants.type.${m.type}` as Parameters<typeof t>[0])} · {m.termsAcceptedAt ? t('admin.merchants.termsOk') : t('admin.merchants.termsMissing')}
              </span>
            </div>
            {canApprove ? (
              <div className="flex flex-wrap gap-4">
                {m.status !== 'APPROVED' ? <OpsForm op="merchantStatus" id={m.id} button={t('admin.merchants.approve')} tone="primary" labels={labels}><input type="hidden" name="status" value="APPROVED" /></OpsForm> : null}
                {m.status !== 'SUSPENDED' ? <OpsForm op="merchantStatus" id={m.id} button={t('admin.merchants.suspend')} tone="danger" labels={labels}><input type="hidden" name="status" value="SUSPENDED" /></OpsForm> : null}
              </div>
            ) : null}
            <ul className="flex flex-col gap-3">
              {m.stores
                .filter((s) => !s.archivedAt)
                .map((s) => (
                  <li key={s.id} className="border-border-subtle flex flex-col gap-2 rounded-md border p-3">
                    <div className="flex flex-wrap items-center gap-3">
                      <strong>{s.name}</strong>
                      <Status status={s.status} />
                    </div>
                    {canEdit ? (
                      <OpsForm op="storeStatus" id={s.id} button={t('admin.merchants.setStatus')} labels={labels}>
                        <select name="status" defaultValue={s.status} aria-label={t('admin.merchants.storeStatus')} className={field}>
                          {['OPEN', 'BUSY', 'PAUSED', 'CLOSED'].map((x) => (
                            <option key={x} value={x}>
                              {t(`partner.status.${x}` as Parameters<typeof t>[0])}
                            </option>
                          ))}
                        </select>
                      </OpsForm>
                    ) : null}
                  </li>
                ))}
            </ul>
          </article>
        ))}
      </main>
    </>
  );
}
