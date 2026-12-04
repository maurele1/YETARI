import { ApiError } from '../../components/ApiError';
import { ModuleForm } from '../../components/ChangeActions';
import { Nav } from '../../components/Nav';
import { ScopePicker } from '../../components/ScopePicker';
import { adminApi } from '../../lib/api';
import { scopeOf, type ScopeParams } from '../../lib/scope';
import { loadScopeOptions } from '../../lib/scope-data';
import type { ModuleRow } from '../../lib/types';
import { getTranslator } from '../i18n';
import { StatusPill } from '../StatusPill';

export const dynamic = 'force-dynamic';

export default async function ModulesPage({
  searchParams,
}: {
  searchParams: Promise<ScopeParams>;
}) {
  const params = await searchParams;
  const { t, locale } = await getTranslator();
  const lang = locale === 'en' ? 'en' : 'fr';
  const scope = scopeOf(params);
  const [res, options] = await Promise.all([
    adminApi<{ modules: ModuleRow[] }>(`/v1/admin/modules${scope.query ? `?${scope.query}` : ''}`),
    loadScopeOptions(params.city),
  ]);
  const names = new Map((res.ok ? res.data.modules : []).map((m) => [m.id, m.name[lang]]));
  const nameOf = (id: string) => names.get(id) ?? id;

  return (
    <>
      <Nav active="modules" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        <div>
          <h1 className="text-heading font-bold">{t('admin.modules.title')}</h1>
          <p className="text-text-secondary text-bodySmall">{t('admin.modules.intro')}</p>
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
        {!res.ok ? <ApiError message={`${t('admin.error.api')} ${res.message ?? ''}`} /> : null}
        {res.ok ? (
          <section className="bg-surface-card shadow-card overflow-x-auto rounded-lg p-4">
            <table className="w-full text-bodySmall">
              <thead>
                <tr className="text-text-secondary border-border-subtle border-b text-left">
                  <th className="py-2 pr-3 font-semibold">{t('admin.nav.modules')}</th>
                  <th className="py-2 pr-3 font-semibold">{t('admin.modules.state')}</th>
                  <th className="py-2 pr-3 font-semibold">{t('admin.modules.dependsOn')}</th>
                  <th className="py-2 font-semibold">{t('admin.rules.edit')}</th>
                </tr>
              </thead>
              <tbody>
                {res.data.modules.map((m) => {
                  const s = m.status;
                  const deps = [
                    ...m.dependsOn.map(nameOf),
                    ...(m.dependsOnAnyOf ?? []).map((g) => g.map(nameOf).join(' / ')),
                  ];
                  return (
                    <tr
                      key={m.id}
                      className="border-border-subtle border-b align-top last:border-0"
                    >
                      <td className="py-2 pr-3">
                        <span className="font-semibold">{m.name[lang]}</span>
                        <br />
                        <code className="text-text-secondary text-caption">{m.id}</code>
                        <p className="text-text-secondary text-caption">
                          {t('admin.modules.whenOff')} : {m.whenOff[lang]}
                        </p>
                      </td>
                      <td className="py-2 pr-3">
                        <div className="flex flex-col items-start gap-1">
                          {s.draining ? (
                            <StatusPill kind="pending" label={t('admin.modules.draining')} />
                          ) : s.available ? (
                            <StatusPill kind="success" label={t('admin.modules.available')} />
                          ) : (
                            <StatusPill kind="error" label={t('admin.modules.unavailable')} />
                          )}
                          <span className="text-caption">
                            {s.state}
                            {s.source.kind === 'override'
                              ? ` · ${s.source.level} v${s.source.version}`
                              : ''}
                          </span>
                          {s.blockedBy.length > 0 ? (
                            <span className="text-status-error text-caption">
                              {t('admin.modules.blockedBy')} : {s.blockedBy.map(nameOf).join(', ')}
                            </span>
                          ) : null}
                        </div>
                      </td>
                      <td className="py-2 pr-3">{deps.length > 0 ? deps.join(', ') : '—'}</td>
                      <td className="py-2">
                        <ModuleForm
                          id={m.id}
                          scopeLevel={scope.level}
                          scopeId={scope.id}
                          current={s.state}
                          labels={{
                            inherit: t('admin.modules.inherit'),
                            reason: t('admin.rules.reason'),
                            apply: t('admin.modules.apply'),
                            errorTitle: t('admin.error.title'),
                            done: t('admin.rules.saved'),
                            affected: t('admin.modules.affected'),
                          }}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </section>
        ) : null}
      </main>
    </>
  );
}
