import type { MessageKey } from '@yetari/i18n';
import Link from 'next/link';
import { ApiError } from '../../components/ApiError';
import { DecisionForm } from '../../components/ChangeActions';
import { Nav } from '../../components/Nav';
import { ScopePicker } from '../../components/ScopePicker';
import { adminApi } from '../../lib/api';
import { formatDate, formatValue, formatWindow } from '../../lib/format';
import { scopeOf, type ScopeParams } from '../../lib/scope';
import { loadScopeOptions } from '../../lib/scope-data';
import type { ResolvedRule, RuleChange, RuleDefinition } from '../../lib/types';
import { getTranslator } from '../i18n';

export const dynamic = 'force-dynamic';

interface Registry {
  groups: string[];
  rules: RuleDefinition[];
}

export default async function RulesPage({ searchParams }: { searchParams: Promise<ScopeParams> }) {
  const params = await searchParams;
  const { t, locale } = await getTranslator();
  const lang = locale === 'en' ? 'en' : 'fr';
  const scope = scopeOf(params);
  const [registry, resolved, pending, options] = await Promise.all([
    adminApi<Registry>('/v1/admin/rules/registry'),
    adminApi<{ values: ResolvedRule[] }>(`/v1/admin/rules/resolved?${scope.query}`),
    adminApi<RuleChange[]>('/v1/admin/rules/pending'),
    loadScopeOptions(params.city),
  ]);

  const values = new Map((resolved.ok ? resolved.data.values : []).map((r) => [r.key, r]));
  const defs = new Map((registry.ok ? registry.data.rules : []).map((d) => [d.key, d]));

  return (
    <>
      <Nav active="rules" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        <div>
          <h1 className="text-heading font-bold">{t('admin.rules.title')}</h1>
          <p className="text-text-secondary text-bodySmall">{t('admin.rules.intro')}</p>
        </div>
        <ScopePicker
          countries={options.countries}
          zones={options.zones}
          value={params}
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
        {!registry.ok || !resolved.ok ? (
          <ApiError message={`${t('admin.error.api')} ${resolved.message ?? ''}`} />
        ) : null}

        <section className="bg-surface-card shadow-card rounded-lg p-4">
          <h2 className="text-title mb-3 font-bold">{t('admin.rules.pendingTitle')}</h2>
          {pending.ok && pending.data.length > 0 ? (
            <ul className="flex flex-col gap-4">
              {pending.data.map((c) => {
                const def = defs.get(c.key);
                return (
                  <li
                    key={c.id}
                    className="border-border-subtle flex flex-col gap-2 border-b pb-3 last:border-0"
                  >
                    <p className="text-bodySmall">
                      <Link
                        href={`/rules/${encodeURIComponent(c.key)}`}
                        className="font-semibold underline"
                      >
                        {def ? def.label[lang] : c.key}
                      </Link>{' '}
                      · {c.scopeLevel} {c.scopeId === '*' ? '' : c.scopeId} ·{' '}
                      {def ? formatValue(def, c.value, lang) : String(c.value)}
                      {c.timeWindow ? ` · ${formatWindow(c.timeWindow, lang)}` : ''} ·{' '}
                      {t('admin.rules.by')} {c.createdBy} · {formatDate(c.createdAt, lang)} · «{' '}
                      {c.reason} »
                    </p>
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
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className="text-text-secondary text-bodySmall">{t('admin.rules.noPending')}</p>
          )}
        </section>

        {registry.ok
          ? registry.data.groups.map((group) => {
              const rules = registry.data.rules.filter((r) => r.group === group);
              if (rules.length === 0) return null;
              return (
                <section key={group} className="bg-surface-card shadow-card rounded-lg p-4">
                  <h2 className="text-title mb-3 font-bold">
                    {t(`admin.group.${group}` as MessageKey)}
                  </h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-bodySmall">
                      <thead>
                        <tr className="text-text-secondary border-border-subtle border-b text-left">
                          <th className="py-2 pr-4 font-semibold">{t('admin.nav.rules')}</th>
                          <th className="py-2 pr-4 font-semibold">{t('admin.rules.value')}</th>
                          <th className="py-2 pr-4 font-semibold">{t('admin.rules.source')}</th>
                          <th className="py-2 font-semibold" />
                        </tr>
                      </thead>
                      <tbody>
                        {rules.map((def) => {
                          const r = values.get(def.key);
                          const src = r?.source;
                          return (
                            <tr
                              key={def.key}
                              className="border-border-subtle border-b last:border-0"
                            >
                              <td className="py-2 pr-4">
                                <span className="font-semibold">{def.label[lang]}</span>
                                <br />
                                <code className="text-text-secondary text-caption">{def.key}</code>
                              </td>
                              <td className="py-2 pr-4">
                                {r ? formatValue(def, r.value, lang) : '—'}
                              </td>
                              <td className="text-text-secondary py-2 pr-4">
                                {!src || src.kind === 'default'
                                  ? t('admin.rules.sourceDefault')
                                  : `${src.level} v${src.version}${src.timeWindow ? ` · ${formatWindow(src.timeWindow, lang)}` : ''}`}
                              </td>
                              <td className="py-2 text-right">
                                <Link
                                  href={`/rules/${encodeURIComponent(def.key)}${scope.query ? `?${scope.query}` : ''}`}
                                  className="text-brand-navy font-semibold underline"
                                >
                                  {t('admin.rules.edit')}
                                </Link>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              );
            })
          : null}
      </main>
    </>
  );
}
