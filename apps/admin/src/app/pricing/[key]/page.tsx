import Link from 'next/link';
import { ApiError } from '../../../components/ApiError';
import { DecisionForm, RollbackForm } from '../../../components/ChangeActions';
import { Nav } from '../../../components/Nav';
import { PriceChangeForm, SimulatorForm, type PriceFormLabels } from '../../../components/PriceForms';
import { ScopePicker } from '../../../components/ScopePicker';
import { StatusPill } from '../../StatusPill';
import { adminApi } from '../../../lib/api';
import { DAY_LABELS, formatDate, formatWindow } from '../../../lib/format';
import { formatPrice, formatSource, priceScope, type PriceChange, type PriceDetail } from '../../../lib/pricing';
import type { ScopeParams } from '../../../lib/scope';
import { loadScopeOptions } from '../../../lib/scope-data';
import { getTranslator } from '../../i18n';

export const dynamic = 'force-dynamic';

/** One price type at a place: value in force and where it comes from, edit, simulator, versions, audit (§16.38). */
export default async function PriceDetailPage({ params, searchParams }: { params: Promise<{ key: string }>; searchParams: Promise<ScopeParams> }) {
  const key = decodeURIComponent((await params).key);
  const sp = await searchParams;
  const { t, lang } = await getTranslator();
  const scope = priceScope(sp);
  const [res, options] = await Promise.all([
    adminApi<PriceDetail>(`/v1/admin/pricing/types/${encodeURIComponent(key)}?level=${scope.level}&scopeId=${encodeURIComponent(scope.id)}`),
    loadScopeOptions(sp.city),
  ]);
  const back = (
    <Link href={`/pricing${scope.query ? `?${scope.query}` : ''}`} className="text-brand-navy text-bodySmall font-semibold underline">
      {t('admin.pricing.backToList')}
    </Link>
  );
  if (!res.ok) {
    return (
      <>
        <Nav active="pricing" />
        <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
          {back}
          <ApiError message={res.message ?? t('errors.generic')} />
        </main>
      </>
    );
  }

  const { definition: def, resolved, history, audit, scope: at, canEdit, canApprove } = res.data;
  const allowedHere = def.scopes.includes(scope.level);
  const status = (s: PriceChange['status']) =>
    s === 'APPROVED' ? <StatusPill kind="success" label={t('admin.rules.approve')} /> : s === 'REJECTED' ? <StatusPill kind="error" label={t('admin.rules.reject')} /> : <StatusPill kind="pending" label={t('admin.nav.pending')} />;
  const formLabels: PriceFormLabels = {
    newValue: t('admin.rules.newValue'),
    clear: t('admin.rules.clear'),
    service: t('admin.pricing.service'),
    anyService: t('admin.pricing.anyService'),
    otherScope: t('admin.pricing.otherScope'),
    otherScopeId: t('admin.pricing.otherScopeId'),
    effectiveFrom: t('admin.rules.effectiveFrom'),
    effectiveTo: t('admin.pricing.effectiveTo'),
    timeWindow: t('admin.rules.timeWindow'),
    days: t('admin.rules.days'),
    start: t('admin.rules.start'),
    end: t('admin.rules.end'),
    reason: t('admin.rules.reason'),
    submit: t('admin.rules.submit'),
    saved: t('admin.rules.saved'),
    pendingSaved: t('admin.rules.pendingSaved'),
    confirmGuard: t('admin.pricing.confirmGuard'),
    bandsHelp: t('admin.pricing.bandsHelp'),
    optional: t('admin.pricing.optional'),
    errorTitle: t('admin.error.title'),
    dayNames: DAY_LABELS[lang],
    lang,
  };

  return (
    <>
      <Nav active="pricing" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        {back}
        <div>
          <h1 className="text-heading font-bold">{def.label[lang]}</h1>
          <code className="text-text-secondary text-caption">{def.key}</code>
          <p className="text-bodySmall mt-2">{def.description[lang]}</p>
        </div>

        <section className="bg-surface-card shadow-card grid gap-2 rounded-lg p-4 text-bodySmall sm:grid-cols-2">
          <p>
            <strong>{t('admin.rules.value')} :</strong> {formatPrice(def, resolved.value, at.currency, lang)}
          </p>
          <p>
            <strong>{t('admin.rules.source')} :</strong> {formatSource(resolved.source, lang)}
          </p>
          <p>
            <strong>{t('admin.rules.default')} :</strong> {formatPrice(def, def.default, at.currency, lang)}
          </p>
          <p>
            <strong>{t('admin.rules.scopes')} :</strong> {def.scopes.join(', ')}
          </p>
          <p>
            <strong>{t('admin.pricing.service')} :</strong> {def.services.join(', ')}
          </p>
          <p className="font-semibold">{def.alwaysSecondApproval ? t('admin.rules.secondApproval') : t('admin.pricing.thresholdApproval')}</p>
        </section>

        <ScopePicker
          countries={options.countries}
          zones={options.zones}
          value={sp}
          locale={lang}
          labels={{
            scope: t('admin.scope.label'),
            platform: t('admin.scope.platform'),
            country: t('admin.scope.country'),
            city: t('admin.scope.city'),
            zone: t('admin.scope.zone'),
            apply: t('admin.scope.apply'),
          }}
        />

        <section className="bg-surface-card shadow-card rounded-lg p-4">
          <h2 className="text-title mb-3 font-bold">
            {t('admin.rules.edit')} · {scope.level} {scope.id}
          </h2>
          {!canEdit ? (
            <p className="text-text-secondary text-bodySmall">{t('admin.pricing.readOnly')}</p>
          ) : allowedHere || def.scopes.some((s) => s === 'MERCHANT_TYPE' || s === 'MERCHANT' || s === 'BRANCH') ? (
            <PriceChangeForm def={def} current={resolved.value} scopeLevel={scope.level} scopeId={scope.id} labels={formLabels} />
          ) : (
            <p className="text-text-secondary text-bodySmall">
              {t('admin.rules.scopes')} : {def.scopes.join(', ')}
            </p>
          )}
        </section>

        <section className="bg-surface-card shadow-card rounded-lg p-4">
          <h2 className="text-title mb-3 font-bold">{t('admin.pricing.simulator')}</h2>
          <SimulatorForm
            def={def}
            current={resolved.value}
            scopeLevel={scope.level}
            scopeId={scope.id}
            currency={at.currency}
            formLabels={formLabels}
            labels={{
              title: t('admin.pricing.simulator'),
              intro: t('admin.pricing.simulatorIntro'),
              pickup: t('admin.pricing.samplePickup'),
              dropoff: t('admin.pricing.sampleDropoff'),
              service: t('admin.pricing.service'),
              subtotal: t('admin.pricing.sampleSubtotal'),
              at: t('admin.pricing.sampleAt'),
              run: t('admin.pricing.simulate'),
              before: t('admin.pricing.before'),
              after: t('admin.pricing.after'),
              difference: t('admin.pricing.difference'),
              affected: t('admin.pricing.affected'),
              zones: t('admin.pricing.zones'),
              stores: t('admin.pricing.stores'),
              fallback: t('admin.pricing.routeFallback'),
              errorTitle: t('admin.error.title'),
            }}
          />
        </section>

        <section className="bg-surface-card shadow-card rounded-lg p-4">
          <h2 className="text-title mb-3 font-bold">{t('admin.rules.history')}</h2>
          {history.length === 0 ? (
            <p className="text-text-secondary text-bodySmall">{t('admin.rules.noHistory')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-bodySmall">
                <thead>
                  <tr className="text-text-secondary border-border-subtle border-b text-left">
                    <th className="py-2 pr-3 font-semibold">{t('admin.rules.version')}</th>
                    <th className="py-2 pr-3 font-semibold">{t('admin.scope.label')}</th>
                    <th className="py-2 pr-3 font-semibold">{t('admin.rules.value')}</th>
                    <th className="py-2 pr-3 font-semibold">{t('admin.rules.window')}</th>
                    <th className="py-2 pr-3 font-semibold">{t('admin.rules.status')}</th>
                    <th className="py-2 pr-3 font-semibold">{t('admin.rules.by')}</th>
                    <th className="py-2 pr-3 font-semibold">{t('admin.rules.effective')}</th>
                    <th className="py-2 font-semibold" />
                  </tr>
                </thead>
                <tbody>
                  {history.map((c) => (
                    <tr key={c.id} className="border-border-subtle border-b align-top last:border-0">
                      <td className="py-2 pr-3">v{c.version}</td>
                      <td className="py-2 pr-3">
                        {c.scopeLevel} {c.scopeId}
                        {c.service !== '*' ? ` · ${c.service}` : ''}
                      </td>
                      <td className="py-2 pr-3">
                        {formatPrice(def, c.value, c.currency, lang)}
                        {c.guardOverride ? <span className="text-text-secondary"> · {t('admin.pricing.guardOverride')}</span> : null}
                      </td>
                      <td className="py-2 pr-3">{formatWindow(c.timeWindow, lang)}</td>
                      <td className="py-2 pr-3">{status(c.status)}</td>
                      <td className="py-2 pr-3">
                        {c.createdBy}
                        {c.decidedBy ? ` / ${c.decidedBy}` : ''}
                        <br />
                        <span className="text-text-secondary">« {c.reason} »</span>
                      </td>
                      <td className="py-2 pr-3">
                        {formatDate(c.effectiveFrom, lang)}
                        {c.effectiveTo ? ` → ${formatDate(c.effectiveTo, lang)}` : ''}
                      </td>
                      <td className="py-2">
                        {c.status === 'APPROVED' && canEdit ? (
                          <RollbackForm
                            id={c.id}
                            kind="price"
                            labels={{ reason: t('admin.rules.rollbackReason'), rollback: t('admin.rules.rollback'), errorTitle: t('admin.error.title'), done: t('admin.rules.saved') }}
                          />
                        ) : c.status === 'PENDING_APPROVAL' && canApprove ? (
                          <DecisionForm
                            id={c.id}
                            kind="price"
                            labels={{ reason: t('admin.rules.decisionReason'), approve: t('admin.rules.approve'), reject: t('admin.rules.reject'), errorTitle: t('admin.error.title'), done: t('admin.rules.saved') }}
                          />
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="bg-surface-card shadow-card rounded-lg p-4">
          <h2 className="text-title mb-3 font-bold">{t('admin.rules.audit')}</h2>
          {audit.length === 0 ? (
            <p className="text-text-secondary text-bodySmall">{t('admin.rules.noHistory')}</p>
          ) : (
            <ul className="flex flex-col gap-1 text-bodySmall">
              {audit.map((a) => (
                <li key={a.id}>
                  {formatDate(a.createdAt, lang)} · <strong>{a.actorId}</strong> · {a.action} · {a.targetId} · « {a.reason} »
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}
