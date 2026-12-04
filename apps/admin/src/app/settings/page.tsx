import { languageName, supportedLocales } from '@yetari/i18n';
import { Nav } from '../../components/Nav';
import { ApiError } from '../../components/ApiError';
import { adminApi } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { getMe } from '../../lib/me';
import { getTranslator } from '../i18n';
import { StatusPill } from '../StatusPill';
import { endSession, logoutEverywhere } from './actions';
import { LanguageForm } from './LanguageForm';

export const dynamic = 'force-dynamic';

interface SessionRow {
  id: string;
  app: string;
  deviceName: string | null;
  method: string;
  createdAt: string;
  lastUsedAt: string;
  current: boolean;
}

const card = 'bg-surface-card shadow-card flex flex-col gap-4 rounded-lg p-6';

/** "Mes paramètres" (§2C.1): language, sessions and devices, log out everywhere. */
export default async function SettingsPage() {
  const { t, lang } = await getTranslator();
  const me = await getMe();
  const [sessions, legal] = await Promise.all([
    adminApi<SessionRow[]>('/v1/me/sessions'),
    adminApi<{ accepted: { kind: string; version: string; acceptedAt: string }[] }>('/v1/me/legal'),
  ]);
  return (
    <>
      <Nav active="settings" />
      <main className="mx-auto flex max-w-3xl flex-col gap-6 px-4 py-6 sm:px-6">
        <h1 className="text-heading font-bold">{t('admin.settings.title')}</h1>

        <section className={card}>
          <h2 className="text-title font-bold">{t('admin.settings.languageTitle')}</h2>
          <LanguageForm
            key={me?.user.preferredLanguage ?? lang}
            current={me?.user.preferredLanguage ?? lang}
            options={supportedLocales.map((code) => ({ code, name: languageName(code) }))}
            labels={{ language: t('admin.settings.language'), save: t('admin.settings.save'), saved: t('admin.settings.languageSaved') }}
          />
        </section>

        <section className={card}>
          <h2 className="text-title font-bold">{t('admin.settings.securityTitle')}</h2>
          <p className="flex items-center gap-2">
            {t('admin.settings.twoStep')}
            <StatusPill kind={me?.user.twoStepEnabled ? 'success' : 'error'} label={me?.user.twoStepEnabled ? t('admin.settings.on') : t('admin.settings.off')} />
          </p>
          <h3 className="text-label font-semibold">{t('admin.settings.sessions')}</h3>
          {!sessions.ok ? <ApiError message={sessions.message ?? t('errors.generic')} /> : null}
          <ul className="flex flex-col gap-2">
            {(sessions.ok ? sessions.data : []).map((s) => (
              <li key={s.id} className="border-border-subtle flex flex-wrap items-center justify-between gap-2 border-b pb-2 last:border-0">
                <span>
                  <strong>{t(`admin.app.${s.app}` as Parameters<typeof t>[0])}</strong>
                  <span className="text-text-secondary text-bodySmall">
                    {s.deviceName ? ` · ${s.deviceName}` : ''} · {t('admin.settings.lastUsed', { date: formatDate(s.lastUsedAt, lang) })}
                  </span>
                </span>
                {s.current ? (
                  <StatusPill kind="success" label={t('admin.settings.thisDevice')} />
                ) : (
                  <form action={endSession}>
                    <input type="hidden" name="id" value={s.id} />
                    <button className="border-brand-navy text-brand-navy rounded-md border px-3 py-1 text-bodySmall">{t('admin.settings.endSession')}</button>
                  </form>
                )}
              </li>
            ))}
          </ul>
          <form action={logoutEverywhere}>
            <button className="bg-brand-navy text-text-onNavy rounded-md px-4 py-2 font-semibold">{t('admin.settings.logoutAll')}</button>
          </form>
          <p className="text-text-secondary text-bodySmall">{t('admin.settings.logoutAllHelp')}</p>
        </section>

        <section className={card}>
          <h2 className="text-title font-bold">{t('admin.settings.legalTitle')}</h2>
          <ul className="text-bodySmall">
            {(legal.ok ? legal.data.accepted : []).map((a) => (
              <li key={`${a.kind}@${a.version}`}>
                {t(`admin.legal.kind.${a.kind}` as Parameters<typeof t>[0])} · {a.version} · {formatDate(a.acceptedAt, lang)}
              </li>
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}
