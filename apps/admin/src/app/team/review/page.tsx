import Link from 'next/link';
import { ApiError } from '../../../components/ApiError';
import { Nav } from '../../../components/Nav';
import { adminApi } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { scopeChoices } from '../../../lib/team';
import type { TeamMember } from '../../../lib/types';
import { getTranslator } from '../../i18n';
import { StatusPill } from '../../StatusPill';

export const dynamic = 'force-dynamic';

/** Monthly access review (§16.25): who has what, last use, unused access to remove. */
export default async function ReviewPage() {
  const { t, lang } = await getTranslator();
  const [r, scopes] = await Promise.all([
    adminApi<{ generatedAt: string; unusedAfterDays: number; members: TeamMember[] }>('/v1/admin/team/access-review'),
    scopeChoices(lang, t('admin.scope.platform')),
  ]);
  return (
    <>
      <Nav active="team" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        <Link href="/team" className="text-brand-navy text-bodySmall underline">
          {t('admin.team.back')}
        </Link>
        <h1 className="text-heading font-bold">{t('admin.team.review')}</h1>
        {!r.ok ? <ApiError message={r.message ?? t('errors.generic')} /> : null}
        {r.ok ? (
          <section className="bg-surface-card shadow-card overflow-x-auto rounded-lg p-4">
            <p className="text-text-secondary text-bodySmall mb-3">
              {t('admin.team.reviewIntro', { days: r.data.unusedAfterDays, date: formatDate(r.data.generatedAt, lang) })}
            </p>
            <table className="w-full text-bodySmall">
              <thead>
                <tr className="text-text-secondary border-border-subtle border-b text-left">
                  <th className="py-2 pr-3 font-semibold">{t('admin.team.name')}</th>
                  <th className="py-2 pr-3 font-semibold">{t('admin.team.position')}</th>
                  <th className="py-2 pr-3 font-semibold">{t('admin.team.lastSignIn')}</th>
                  <th className="py-2 pr-3 font-semibold">{t('admin.team.usage')}</th>
                </tr>
              </thead>
              <tbody>
                {r.data.members.map((m) => (
                  <tr key={m.userId} className="border-border-subtle border-b last:border-0">
                    <td className="py-2 pr-3">
                      <Link href={`/team/${m.userId}`} className="text-brand-navy underline">
                        {m.displayName ?? m.contact}
                      </Link>
                    </td>
                    <td className="py-2 pr-3">
                      {m.grants.map((g) => (
                        <div key={g.membershipId}>
                          {lang === 'en' ? g.nameEn : g.nameFr} · {scopes.label(g.scopeType, g.scopeId)}
                        </div>
                      ))}
                    </td>
                    <td className="py-2 pr-3">{m.lastSignInAt ? formatDate(m.lastSignInAt, lang) : '—'}</td>
                    <td className="py-2 pr-3">
                      <StatusPill kind={m.unused ? 'error' : 'success'} label={t(m.unused ? 'admin.team.unused' : 'admin.team.inUse')} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        ) : null}
      </main>
    </>
  );
}
