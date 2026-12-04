import Link from 'next/link';
import { ApiError } from '../../../components/ApiError';
import { DecisionForm, RollbackForm } from '../../../components/ChangeActions';
import { Nav } from '../../../components/Nav';
import { MatrixGridForm, MatrixImportForm } from '../../../components/PriceForms';
import { StatusPill } from '../../StatusPill';
import { adminApi } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { formatMinor, type MatrixGrid, type PriceRegistry } from '../../../lib/pricing';
import { loadScopeOptions } from '../../../lib/scope-data';
import { getTranslator } from '../../i18n';

export const dynamic = 'force-dynamic';

const MATRIX_ERRORS = ['MATRIX_UNKNOWN_ORIGIN', 'MATRIX_UNKNOWN_DESTINATION', 'PRICE_INVALID', 'MATRIX_DUPLICATE_PAIR'] as const;
const input = 'bg-surface-card border-border-subtle rounded-sm border px-2 py-1 text-bodySmall';

/** Neighbourhood price grid per city and service: versions, approvals, CSV (§16.16, §16.38). */
export default async function MatrixPage({ searchParams }: { searchParams: Promise<{ country?: string; city?: string; service?: string }> }) {
  const sp = await searchParams;
  const { t, lang } = await getTranslator();
  const [options, registry] = await Promise.all([loadScopeOptions(), adminApi<PriceRegistry>('/v1/admin/pricing/registry')]);
  const cities = options.countries.flatMap((c) => c.cities.map((city) => ({ ...city, country: c })));
  const city = cities.find((c) => c.id === sp.city) ?? cities.find((c) => c.country.code === (sp.country ?? 'CM')) ?? cities[0];
  const services = registry.ok ? registry.data.matrixServices : ['FOOD'];
  const service = services.includes(sp.service ?? '') ? (sp.service as string) : services[0] ?? 'FOOD';
  const grid = city ? await adminApi<MatrixGrid>(`/v1/admin/pricing/matrix/${city.id}/${service}`) : null;
  const currency = city?.country.currency ?? 'XAF';
  const name = (id: string) => {
    const z = grid?.ok ? grid.data.zones.find((x) => x.id === id) : undefined;
    return z ? (lang === 'en' ? z.nameEn : z.nameFr) : id;
  };

  return (
    <>
      <Nav active="pricing" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        <Link href="/pricing" className="text-brand-navy text-bodySmall font-semibold underline">
          {t('admin.pricing.backToList')}
        </Link>
        <div>
          <h1 className="text-heading font-bold">{t('admin.pricing.matrixTitle')}</h1>
          <p className="text-text-secondary text-bodySmall">{t('admin.pricing.matrixIntro')}</p>
        </div>
        <form className="bg-surface-card shadow-card flex flex-wrap items-end gap-3 rounded-lg p-4">
          <label className="flex flex-col text-bodySmall">
            {t('admin.scope.city')}
            <select name="city" defaultValue={city?.id} className={input}>
              {cities.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.country.code} · {lang === 'en' ? c.nameEn : c.nameFr}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col text-bodySmall">
            {t('admin.pricing.service')}
            <select name="service" defaultValue={service} className={input}>
              {services.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <button className="border-brand-navy text-brand-navy rounded-md border px-4 py-1 text-bodySmall">{t('admin.scope.apply')}</button>
        </form>

        {!city ? <ApiError message={t('admin.pricing.noCity')} /> : null}
        {grid && !grid.ok ? <ApiError message={grid.message ?? t('errors.generic')} /> : null}
        {city && grid?.ok ? (
          <>
            <section className="bg-surface-card shadow-card rounded-lg p-4">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-title font-bold">
                  {grid.data.current ? `v${grid.data.current.version} · ${formatDate(grid.data.current.effectiveFrom, lang)}` : t('admin.pricing.noGrid')}
                </h2>
                <a href={`/pricing/matrix/export?city=${city.id}&service=${service}`} className="text-brand-navy text-bodySmall font-semibold underline">
                  {t('admin.pricing.exportCsv')}
                </a>
              </div>
              {grid.data.zones.length === 0 ? (
                <p className="text-text-secondary text-bodySmall">
                  {t('admin.pricing.noNeighbourhoods')}{' '}
                  <Link href={`/zones?city=${city.id}`} className="underline">
                    {t('admin.nav.zones')}
                  </Link>
                </p>
              ) : (
                <>
                  <p className="text-text-secondary text-bodySmall mb-2">
                    {t('admin.pricing.matrixHelp')} {grid.data.missing.length > 0 ? `· ${grid.data.missing.length} ${t('admin.pricing.missingPairs')}` : ''}
                  </p>
                  <MatrixGridForm
                    grid={grid.data}
                    cityId={city.id}
                    service={service}
                    labels={{
                      origin: t('admin.pricing.originDestination'),
                      reason: t('admin.rules.reason'),
                      effectiveFrom: t('admin.rules.effectiveFrom'),
                      save: t('admin.pricing.saveGrid'),
                      saved: t('admin.rules.saved'),
                      pendingSaved: t('admin.rules.pendingSaved'),
                      confirmGuard: t('admin.pricing.confirmGuard'),
                      missing: t('admin.pricing.missingCell'),
                      errorTitle: t('admin.error.title'),
                      lang,
                    }}
                  />
                </>
              )}
            </section>

            {grid.data.pending ? (
              <section className="bg-surface-card shadow-card rounded-lg p-4">
                <h2 className="text-title mb-3 font-bold">{t('admin.rules.pendingTitle')}</h2>
                <p className="text-bodySmall mb-2">
                  v{grid.data.pending.version} · {t('admin.rules.by')} {grid.data.pending.createdBy} · « {grid.data.pending.reason} »
                </p>
                <ul className="text-bodySmall mb-3">
                  {grid.data.pending.cells.map((c) => {
                    const old = grid.data.current?.cells.find((x) => x.originZoneId === c.originZoneId && x.destinationZoneId === c.destinationZoneId);
                    if (old?.amountMinor === c.amountMinor) return null;
                    return (
                      <li key={`${c.originZoneId}.${c.destinationZoneId}`}>
                        {name(c.originZoneId)} → {name(c.destinationZoneId)} : {formatMinor(old?.amountMinor, currency, lang)} → <strong>{formatMinor(c.amountMinor, currency, lang)}</strong>
                      </li>
                    );
                  })}
                </ul>
                {grid.data.canApprove ? (
                  <DecisionForm
                    id={grid.data.pending.id}
                    kind="matrix"
                    labels={{ reason: t('admin.rules.decisionReason'), approve: t('admin.rules.approve'), reject: t('admin.rules.reject'), errorTitle: t('admin.error.title'), done: t('admin.rules.saved') }}
                  />
                ) : null}
              </section>
            ) : null}

            {grid.data.canEdit && grid.data.zones.length > 0 ? (
              <section className="bg-surface-card shadow-card rounded-lg p-4">
                <h2 className="text-title mb-3 font-bold">{t('admin.pricing.importTitle')}</h2>
                <MatrixImportForm
                  cityId={city.id}
                  service={service}
                  labels={{
                    csv: t('admin.pricing.csvPaste'),
                    file: t('admin.pricing.csvFile'),
                    mode: t('admin.pricing.importMode'),
                    merge: t('admin.pricing.merge'),
                    replace: t('admin.pricing.replace'),
                    reason: t('admin.rules.reason'),
                    preview: t('admin.pricing.preview'),
                    apply: t('admin.pricing.import'),
                    line: t('admin.pricing.line'),
                    rowsOk: t('admin.pricing.rowsOk'),
                    errors: t('admin.pricing.rowsWithErrors'),
                    saved: t('admin.rules.saved'),
                    pendingSaved: t('admin.rules.pendingSaved'),
                    notSaved: t('admin.pricing.notSaved'),
                    confirmGuard: t('admin.pricing.confirmGuard'),
                    errorTitle: t('admin.error.title'),
                    errorTexts: Object.fromEntries(MATRIX_ERRORS.map((c) => [c, t(`errors.${c}`)])),
                  }}
                />
              </section>
            ) : null}

            <section className="bg-surface-card shadow-card rounded-lg p-4">
              <h2 className="text-title mb-3 font-bold">{t('admin.rules.history')}</h2>
              {grid.data.history.length === 0 ? (
                <p className="text-text-secondary text-bodySmall">{t('admin.rules.noHistory')}</p>
              ) : (
                <ul className="flex flex-col gap-3 text-bodySmall">
                  {grid.data.history.map((v) => (
                    <li key={v.id} className="border-border-subtle flex flex-wrap items-center gap-3 border-b pb-2 last:border-0">
                      <span>v{v.version}</span>
                      {v.status === 'APPROVED' ? (
                        <StatusPill kind="success" label={t('admin.rules.approve')} />
                      ) : v.status === 'REJECTED' ? (
                        <StatusPill kind="error" label={t('admin.rules.reject')} />
                      ) : (
                        <StatusPill kind="pending" label={t('admin.nav.pending')} />
                      )}
                      <span>
                        {formatDate(v.effectiveFrom, lang)} · {v.createdBy}
                        {v.decidedBy ? ` / ${v.decidedBy}` : ''} · « {v.reason} »
                      </span>
                      {v.status === 'APPROVED' && grid.data.canEdit && v.id !== grid.data.current?.id ? (
                        <RollbackForm
                          id={v.id}
                          kind="matrix"
                          labels={{ reason: t('admin.rules.rollbackReason'), rollback: t('admin.rules.rollback'), errorTitle: t('admin.error.title'), done: t('admin.rules.saved') }}
                        />
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </>
        ) : null}
      </main>
    </>
  );
}
