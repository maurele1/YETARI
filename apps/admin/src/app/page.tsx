import { createApiClient } from '@yetari/api-client';
import type { HealthResponse } from '@yetari/shared-types';
import { getTranslator } from './i18n';
import { StatusPill } from './StatusPill';

export const dynamic = 'force-dynamic';

async function loadHealth(): Promise<HealthResponse | null> {
  try {
    return await createApiClient({
      baseUrl: process.env.API_URL ?? 'http://localhost:4000',
      timeoutMs: 3000,
    }).getHealth();
  } catch {
    return null;
  }
}

export default async function Home() {
  const { t } = await getTranslator();
  const health = await loadHealth();
  const rows = [
    { key: 'api', label: t('health.api'), up: health !== null },
    { key: 'database', label: t('health.database'), up: health?.checks.database === 'up' },
    { key: 'redis', label: t('health.redis'), up: health?.checks.redis === 'up' },
  ];

  return (
    <main>
      <header className="bg-brand-navy text-text-onNavy px-6 py-5">
        <h1 className="text-heading font-bold">{t('admin.title')}</h1>
        <p className="text-bodySmall">{t('admin.tagline')}</p>
      </header>
      <section className="mx-auto max-w-3xl p-6">
        <div className="bg-surface-card shadow-card rounded-lg p-6">
          <h2 className="text-title font-bold mb-4">{t('health.title')}</h2>
          <table className="w-full">
            <tbody>
              {rows.map((r) => (
                <tr key={r.key} className="border-border-subtle border-b last:border-0">
                  <td className="py-3">{r.label}</td>
                  <td className="py-3 text-right">
                    <StatusPill
                      kind={r.up ? 'success' : 'error'}
                      label={r.up ? t('health.ok') : t('health.down')}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
