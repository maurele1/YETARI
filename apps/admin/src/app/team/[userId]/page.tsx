import Link from 'next/link';
import { ApiError } from '../../../components/ApiError';
import { Nav } from '../../../components/Nav';
import { adminApi } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { canSee, getMe } from '../../../lib/me';
import { scopeChoices } from '../../../lib/team';
import type { MemberGrant, StaffRole } from '../../../lib/types';
import { getTranslator } from '../../i18n';
import { StatusPill } from '../../StatusPill';
import { field, TeamForm } from '../TeamForm';

export const dynamic = 'force-dynamic';

interface MemberDetail {
  userId: string;
  displayName: string | null;
  contact: string;
  twoStepEnabled: boolean;
  grants: MemberGrant[];
  lastSignInAt: string | null;
  devices: { id: string; app: string; deviceName: string | null; lastUsedAt: string; createdAt: string }[];
  recentActions: { action: string; targetType: string; targetId: string; reason: string; createdAt: string }[];
}

const card = 'bg-surface-card shadow-card flex flex-col gap-4 rounded-lg p-4 sm:p-6';

/** Member profile (§16.25): access, devices, recent actions; change access, suspend or remove. */
export default async function MemberPage({ params }: { params: Promise<{ userId: string }> }) {
  const { userId } = await params;
  const { t, lang } = await getTranslator();
  const me = await getMe();
  const canEdit = canSee(me, 'team.EDIT');
  const [res, roles, scopes] = await Promise.all([
    adminApi<MemberDetail>(`/v1/admin/team/members/${encodeURIComponent(userId)}`),
    adminApi<StaffRole[]>('/v1/admin/team/roles'),
    scopeChoices(lang, t('admin.scope.platform')),
  ]);
  const labels = { reason: t('admin.team.reason'), done: t('admin.team.done') };
  if (!res.ok) {
    return (
      <>
        <Nav active="team" />
        <main className="mx-auto max-w-4xl px-4 py-6">
          <ApiError message={res.message ?? t('errors.generic')} />
        </main>
      </>
    );
  }
  const m = res.data;
  const live = m.grants.filter((g) => g.status === 'ACTIVE' || g.status === 'SUSPENDED');
  const suspended = live.length > 0 && live.every((g) => g.status === 'SUSPENDED');
  return (
    <>
      <Nav active="team" />
      <main className="mx-auto flex max-w-4xl flex-col gap-6 px-4 py-6 sm:px-6">
        <Link href="/team" className="text-brand-navy text-bodySmall underline">
          {t('admin.team.back')}
        </Link>
        <section className={card}>
          <h1 className="text-heading font-bold">{m.displayName ?? m.contact}</h1>
          <p className="text-text-secondary">{m.contact}</p>
          <p className="flex flex-wrap items-center gap-2">
            <StatusPill kind={suspended ? 'error' : 'success'} label={t(suspended ? 'admin.team.suspended' : 'admin.team.active')} />
            <StatusPill kind={m.twoStepEnabled ? 'success' : 'error'} label={t(m.twoStepEnabled ? 'admin.team.twoStepOn' : 'admin.team.twoStepOff')} />
            <span className="text-bodySmall">
              {t('admin.team.lastSignIn')} : {m.lastSignInAt ? formatDate(m.lastSignInAt, lang) : '—'}
            </span>
          </p>
          <h2 className="text-title font-bold">{t('admin.team.access')}</h2>
          <ul className="list-disc pl-5">
            {live.map((g) => (
              <li key={g.membershipId}>
                {lang === 'en' ? g.nameEn : g.nameFr} · {scopes.label(g.scopeType, g.scopeId)}
                {g.endsAt ? ` · ${t('admin.team.until', { date: formatDate(g.endsAt, lang) })}` : ''}
              </li>
            ))}
          </ul>
        </section>

        {canEdit ? (
          <section className={card}>
            <h2 className="text-title font-bold">{t('admin.team.changeAccess')}</h2>
            <p className="text-text-secondary text-bodySmall">{t('admin.team.changeAccessHelp')}</p>
            <TeamForm
              op="access"
              id={m.userId}
              submit={t('admin.team.saveAccess')}
              className="flex flex-col gap-3"
              labels={{ ...labels, pending: t('admin.team.changeAwaiting') }}
            >
              <fieldset className="flex flex-col gap-1">
                <legend className="text-label font-semibold">{t('admin.team.keep')}</legend>
                {live.map((g) => (
                  <label key={g.membershipId} className="flex items-center gap-2">
                    <input type="checkbox" name="keep" value={`${g.staffRoleId}|${g.scopeType}|${g.scopeId}`} defaultChecked />
                    {lang === 'en' ? g.nameEn : g.nameFr} · {scopes.label(g.scopeType, g.scopeId)}
                  </label>
                ))}
              </fieldset>
              <div className="flex flex-wrap gap-2">
                <select name="position" aria-label={t('admin.team.addPosition')} className={field} defaultValue="">
                  <option value="">{t('admin.team.addPosition')}</option>
                  {(roles.ok ? roles.data : []).map((r) => (
                    <option key={r.id} value={r.id}>
                      {lang === 'en' ? r.nameEn : r.nameFr}
                    </option>
                  ))}
                </select>
                <select name="scope" aria-label={t('admin.scope.label')} className={field}>
                  {scopes.options.map((o) => (
                    <option key={o.value} value={o.value}>
                      {o.label}
                    </option>
                  ))}
                </select>
                <label className="flex flex-col text-caption">
                  {t('admin.team.endsAt')}
                  <input type="datetime-local" name="accessEndsAt" className={field} />
                </label>
              </div>
            </TeamForm>
            <div className="flex flex-wrap gap-3">
              {suspended ? (
                <TeamForm op="reactivate" id={m.userId} submit={t('admin.team.reactivate')} labels={labels} />
              ) : (
                <TeamForm op="suspend" id={m.userId} submit={t('admin.team.suspend')} tone="secondary" labels={labels} />
              )}
              <TeamForm op="remove" id={m.userId} submit={t('admin.team.remove')} tone="danger" labels={labels} />
            </div>
            <p className="text-text-secondary text-bodySmall">{t('admin.team.suspendHelp')}</p>
          </section>
        ) : null}

        <section className={card}>
          <h2 className="text-title font-bold">{t('admin.team.devices')}</h2>
          <ul className="text-bodySmall">
            {m.devices.map((d) => (
              <li key={d.id}>
                {d.deviceName ?? t(`admin.app.${d.app}` as Parameters<typeof t>[0])} · {formatDate(d.lastUsedAt, lang)}
              </li>
            ))}
          </ul>
          <h2 className="text-title font-bold">{t('admin.team.recentActions')}</h2>
          <ul className="text-bodySmall">
            {m.recentActions.map((a, i) => (
              <li key={i}>
                {formatDate(a.createdAt, lang)} · {a.action} · {a.reason}
              </li>
            ))}
          </ul>
        </section>
      </main>
    </>
  );
}
