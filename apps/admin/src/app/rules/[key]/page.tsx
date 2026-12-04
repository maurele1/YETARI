import Link from 'next/link';
import { ApiError } from '../../../components/ApiError';
import { DecisionForm, RollbackForm } from '../../../components/ChangeActions';
import { Nav } from '../../../components/Nav';
import { RuleChangeForm } from '../../../components/RuleChangeForm';
import { ScopePicker } from '../../../components/ScopePicker';
import { StatusPill } from '../../StatusPill';
import { adminApi } from '../../../lib/api';
import { DAY_LABELS, formatDate, formatValue, formatWindow } from '../../../lib/format';
import { scopeOf, type ScopeParams } from '../../../lib/scope';
import { loadScopeOptions } from '../../../lib/scope-data';
import type { AuditEntry, ResolvedRule, RuleChange, RuleDefinition } from '../../../lib/types';
import { getTranslator } from '../../i18n';

export const dynamic = 'force-dynamic';

interface Detail {
  definition: RuleDefinition;
  resolved: ResolvedRule;
  history: RuleChange[];
  audit: AuditEntry[];
}

export default async function RuleDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ key: string }>;
  searchParams: Promise<ScopeParams>;
}) {
  const { key: rawKey } = await params;
  const key = decodeURIComponent(rawKey);
  const sp = await searchParams;
  const { t, locale } = await getTranslator();
  const lang = locale === 'en' ? 'en' : 'fr';
  const scope = scopeOf(sp);
  const [res, options] = await Promise.all([
    adminApi<Detail>(
      `/v1/admin/rules/${encodeURIComponent(key)}${scope.query ? `?${scope.query}` : ''}`,
    ),
    loadScopeOptions(sp.city),
  ]);

  const back = (
    <Link
      href={`/rules${scope.query ? `?${scope.query}` : ''}`}
      className="text-brand-navy text-bodySmall font-semibold underline"
    >
      {t('admin.rules.backToList')}
    </Link>
  );

  if (!res.ok) {
    return (
      <>
        <Nav active="rules" />
        <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
          {back}
          <ApiError message={`${t('admin.error.api')} ${res.message ?? ''}`} />
        </main>
      </>
    );
  }

  const { definition: def, resolved, history, audit } = res.data;
  const allowedHere = def.scopes.includes(scope.level);
  const src = resolved.source;
  const statusPill = (s: RuleChange['status']) =>
    s === 'APPROVED' ? (
      <StatusPill kind="success" label={t('admin.rules.approve')} />
    ) : s === 'REJECTED' ? (
      <StatusPill kind="error" label={t('admin.rules.reject')} />
    ) : (
      <StatusPill kind="pending" label={t('admin.nav.pending')} />
    );
  const range =
    def.type === 'money'
      ? `${def.minMinor}–${def.maxMinor}`
      : def.min !== undefined
        ? `${def.min}–${def.max}`
        : def.options
          ? def.options.join(', ')
          : '—';

  return (
    <>
      <Nav active="rules" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        {back}
        <div>
          <h1 className="text-heading font-bold">{def.label[lang]}</h1>
          <code className="text-text-secondary text-caption">{def.key}</code>
          <p className="text-bodySmall mt-2">{def.description[lang]}</p>
        </div>

        <section className="bg-surface-card shadow-card grid gap-2 rounded-lg p-4 text-bodySmall sm:grid-cols-2">
          <p>
            <strong>{t('admin.rules.value')} :</strong> {formatValue(def, resolved.value, lang)}
          </p>
          <p>
            <strong>{t('admin.rules.source')} :</strong>{' '}
            {src.kind === 'default'
              ? t('admin.rules.sourceDefault')
              : `${src.level} ${src.scopeId === '*' ? '' : src.scopeId} v${src.version}${src.timeWindow ? ` · ${formatWindow(src.timeWindow, lang)}` : ''}`}
          </p>
          <p>
            <strong>{t('admin.rules.default')} :</strong> {formatValue(def, def.default, lang)}
          </p>
          <p>
            <strong>{t('admin.rules.type')} :</strong> {def.type}
          </p>
          <p>
            <strong>{t('admin.rules.range')} :</strong> {range}
          </p>
          <p>
            <strong>{t('admin.rules.scopes')} :</strong> {def.scopes.join(', ')}
          </p>
          {def.requiresSecondApproval ? (
            <p className="font-semibold">{t('admin.rules.secondApproval')}</p>
          ) : null}
          {def.allowTimeWindows ? <p>{t('admin.rules.timeWindows')}</p> : null}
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
            {t('admin.rules.edit')} · {scope.level} {scope.id === '*' ? '' : scope.id}
          </h2>
          {allowedHere ? (
            <RuleChangeForm
              def={def}
              scopeLevel={scope.level}
              scopeId={scope.id}
              labels={{
                newValue: t('admin.rules.newValue'),
                clear: t('admin.rules.clear'),
                effectiveFrom: t('admin.rules.effectiveFrom'),
                timeWindow: t('admin.rules.timeWindow'),
                days: t('admin.rules.days'),
                start: t('admin.rules.start'),
                end: t('admin.rules.end'),
                reason: t('admin.rules.reason'),
                submit: t('admin.rules.submit'),
                saved: t('admin.rules.saved'),
                pendingSaved: t('admin.rules.pendingSaved'),
                errorTitle: t('admin.error.title'),
                dayNames: DAY_LABELS[lang],
              }}
            />
          ) : (
            <p className="text-text-secondary text-bodySmall">
              {t('admin.rules.scopes')} : {def.scopes.join(', ')}
            </p>
          )}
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
                    <tr
                      key={c.id}
                      className="border-border-subtle border-b align-top last:border-0"
                    >
                      <td className="py-2 pr-3">v{c.version}</td>
                      <td className="py-2 pr-3">
                        {c.scopeLevel} {c.scopeId === '*' ? '' : c.scopeId}
                      </td>
                      <td className="py-2 pr-3">{formatValue(def, c.value, lang)}</td>
                      <td className="py-2 pr-3">{formatWindow(c.timeWindow, lang)}</td>
                      <td className="py-2 pr-3">{statusPill(c.status)}</td>
                      <td className="py-2 pr-3">
                        {c.createdBy}
                        {c.decidedBy ? ` / ${c.decidedBy}` : ''}
                        <br />
                        <span className="text-text-secondary">« {c.reason} »</span>
                      </td>
                      <td className="py-2 pr-3">{formatDate(c.effectiveFrom, lang)}</td>
                      <td className="py-2">
                        {c.status === 'APPROVED' ? (
                          <RollbackForm
                            id={c.id}
                            labels={{
                              reason: t('admin.rules.rollbackReason'),
                              rollback: t('admin.rules.rollback'),
                              errorTitle: t('admin.error.title'),
                              done: t('admin.rules.saved'),
                            }}
                          />
                        ) : c.status === 'PENDING_APPROVAL' ? (
                          <DecisionForm
                            id={c.id}
                            labels={{
                              reason: t('admin.rules.decisionReason'),
                              approve: t('admin.rules.approve'),
                              reject: t('admin.rules.reject'),
                              errorTitle: t('admin.error.title'),
                              done: t('admin.rules.saved'),
                            }}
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
                  {formatDate(a.createdAt, lang)} · <strong>{a.actorId}</strong> · {a.action} ·{' '}
                  {a.targetId} · « {a.reason} »
                </li>
              ))}
            </ul>
          )}
        </section>
      </main>
    </>
  );
}
