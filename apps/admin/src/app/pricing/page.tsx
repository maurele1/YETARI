import type { MessageKey } from '@yetari/i18n';
import Link from 'next/link';
import { ApiError } from '../../components/ApiError';
import { DecisionForm } from '../../components/ChangeActions';
import { Nav } from '../../components/Nav';
import { ScopePicker } from '../../components/ScopePicker';
import { adminApi } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { formatPrice, formatSource, priceScope, type Pending, type PriceDetail, type PriceRegistry } from '../../lib/pricing';
import type { ScopeParams } from '../../lib/scope';
import { loadScopeOptions } from '../../lib/scope-data';
import { getTranslator } from '../i18n';

export const dynamic = 'force-dynamic';

/** Pricing center (§16.38): every price, at the chosen place, with its source and pending approvals. */
export default async function PricingPage({ searchParams }: { searchParams: Promise<ScopeParams> }) {
  const params = await searchParams;
  const { t, lang } = await getTranslator();
  const scope = priceScope(params);
  const [registry, pending, options] = await Promise.all([
    adminApi<PriceRegistry>('/v1/admin/pricing/registry'),
    adminApi<Pending>('/v1/admin/pricing/pending'),
    loadScopeOptions(params.city),
  ]);
  const types = registry.ok ? registry.data.types : [];
  const details = await Promise.all(
    types.map((d) =>
      d.scopes.includes(scope.level)
        ? adminApi<PriceDetail>(`/v1/admin/pricing/types/${encodeURIComponent(d.key)}?level=${scope.level}&scopeId=${encodeURIComponent(scope.id)}`)
        : Promise.resolve(null),
    ),
  );
  const byKey = new Map(types.map((d, i) => [d.key, details[i]]));
  const defs = new Map(types.map((d) => [d.key, d]));
  const decisionLabels = {
    reason: t('admin.rules.decisionReason'),
    approve: t('admin.rules.approve'),
    reject: t('admin.rules.reject'),
    errorTitle: t('admin.error.title'),
    done: t('admin.rules.saved'),
  };
  const withScope = (path: string) => `${path}${scope.query ? `?${scope.query}` : ''}`;

  return (
    <>
      <Nav active="pricing" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-heading font-bold">{t('admin.pricing.title')}</h1>
            <p className="text-text-secondary text-bodySmall">{t('admin.pricing.intro')}</p>
          </div>
          <Link href={withScope('/pricing/matrix')} className="text-brand-navy text-bodySmall font-semibold underline">
            {t('admin.pricing.matrixLink')}
          </Link>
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
        {!registry.ok ? <ApiError message={registry.message ?? t('errors.generic')} /> : null}

        <section className="bg-surface-card shadow-card rounded-lg p-4">
          <h2 className="text-title mb-3 font-bold">{t('admin.rules.pendingTitle')}</h2>
          {pending.ok && pending.data.prices.length + pending.data.matrices.length > 0 ? (
            <ul className="flex flex-col gap-4">
              {pending.data.prices.map((c) => {
                const def = defs.get(c.priceType);
                return (
                  <li key={c.id} className="border-border-subtle flex flex-col gap-2 border-b pb-3 last:border-0">
                    <p className="text-bodySmall">
                      <Link href={`/pricing/${encodeURIComponent(c.priceType)}`} className="font-semibold underline">
                        {def ? def.label[lang] : c.priceType}
                      </Link>{' '}
                      · {c.scopeLevel} {c.scopeId} {c.service !== '*' ? `· ${c.service}` : ''} · {def ? formatPrice(def, c.value, c.currency, lang) : ''} · {t('admin.rules.by')} {c.createdBy} · {formatDate(c.createdAt, lang)} · « {c.reason} »
                      {c.guardOverride ? ` · ${t('admin.pricing.guardOverride')}` : ''}
                    </p>
                    <DecisionForm id={c.id} kind="price" labels={decisionLabels} />
                  </li>
                );
              })}
              {pending.data.matrices.map((m) => (
                <li key={m.id} className="border-border-subtle flex flex-col gap-2 border-b pb-3 last:border-0">
                  <p className="text-bodySmall">
                    <Link href={`/pricing/matrix?city=${m.cityId}&service=${m.service}`} className="font-semibold underline">
                      {t('admin.pricing.matrixTitle')} · {m.service} v{m.version}
                    </Link>{' '}
                    · {m._count.cells} {t('admin.pricing.cells')} · {t('admin.rules.by')} {m.createdBy} · « {m.reason} »
                  </p>
                  <DecisionForm id={m.id} kind="matrix" labels={decisionLabels} />
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-text-secondary text-bodySmall">{t('admin.rules.noPending')}</p>
          )}
        </section>

        {registry.ok
          ? registry.data.groups.map((group) => {
              const rows = types.filter((d) => d.group === group);
              if (rows.length === 0) return null;
              return (
                <section key={group} className="bg-surface-card shadow-card rounded-lg p-4">
                  <h2 className="text-title mb-3 font-bold">{t(`admin.pricing.group.${group}` as MessageKey)}</h2>
                  <div className="overflow-x-auto">
                    <table className="w-full text-bodySmall">
                      <thead>
                        <tr className="text-text-secondary border-border-subtle border-b text-left">
                          <th className="py-2 pr-4 font-semibold">{t('admin.pricing.price')}</th>
                          <th className="py-2 pr-4 font-semibold">{t('admin.rules.value')}</th>
                          <th className="py-2 pr-4 font-semibold">{t('admin.rules.source')}</th>
                          <th className="py-2 font-semibold" />
                        </tr>
                      </thead>
                      <tbody>
                        {rows.map((def) => {
                          const d = byKey.get(def.key);
                          return (
                            <tr key={def.key} className="border-border-subtle border-b align-top last:border-0">
                              <td className="py-2 pr-4">
                                <span className="font-semibold">{def.label[lang]}</span>
                                {def.alwaysSecondApproval ? <span className="text-text-secondary"> · {t('admin.rules.secondApproval')}</span> : null}
                                <br />
                                <code className="text-text-secondary text-caption">{def.key}</code>
                              </td>
                              <td className="py-2 pr-4">
                                {d?.ok ? formatPrice(def, d.data.resolved.value, d.data.scope.currency, lang) : d ? '—' : t('admin.pricing.notAtThisLevel')}
                              </td>
                              <td className="text-text-secondary py-2 pr-4">{d?.ok ? formatSource(d.data.resolved.source, lang) : ''}</td>
                              <td className="py-2 text-right">
                                <Link href={withScope(`/pricing/${encodeURIComponent(def.key)}`)} className="text-brand-navy font-semibold underline">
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
