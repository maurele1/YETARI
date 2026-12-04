import Link from 'next/link';
import { ApiError } from '../../components/ApiError';
import { Nav } from '../../components/Nav';
import { adminApi } from '../../lib/api';
import { formatDate } from '../../lib/format';
import { canSee, getMe } from '../../lib/me';
import { scopeChoices } from '../../lib/team';
import type { AccessChange, StaffRole, TeamInvite, TeamMember } from '../../lib/types';
import { getTranslator } from '../i18n';
import { StatusPill } from '../StatusPill';
import { field, TeamForm } from './TeamForm';

export const dynamic = 'force-dynamic';

const card = 'bg-surface-card shadow-card flex flex-col gap-4 rounded-lg p-4 sm:p-6';

/** Team page (§16.25): members, invitations, confirmations waiting for an Owner. */
export default async function TeamPage() {
  const { t, lang } = await getTranslator();
  const me = await getMe();
  const canEdit = canSee(me, 'team.EDIT');
  const canApprove = canSee(me, 'team.APPROVE');
  const [members, invites, roles, changes, scopes] = await Promise.all([
    adminApi<TeamMember[]>('/v1/admin/team/members'),
    adminApi<TeamInvite[]>('/v1/admin/team/invites'),
    adminApi<StaffRole[]>('/v1/admin/team/roles'),
    canApprove ? adminApi<AccessChange[]>('/v1/admin/team/access-changes') : Promise.resolve(null),
    scopeChoices(lang, t('admin.scope.platform')),
  ]);
  const roleList = roles.ok ? roles.data : [];
  const roleName = (id: string) => {
    const r = roleList.find((x) => x.id === id);
    return r ? (lang === 'en' ? r.nameEn : r.nameFr) : id;
  };
  const memberName = new Map((members.ok ? members.data : []).map((m) => [m.userId, m.displayName ?? m.contact]));
  const labels = { reason: t('admin.team.reason'), done: t('admin.team.done') };

  return (
    <>
      <Nav active="team" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-heading font-bold">{t('admin.team.title')}</h1>
            <p className="text-text-secondary text-bodySmall">{t('admin.team.intro')}</p>
          </div>
          <div className="flex gap-3 text-bodySmall">
            <Link className="text-brand-navy underline" href="/team/roles">
              {t('admin.team.roles')}
            </Link>
            <Link className="text-brand-navy underline" href="/team/review">
              {t('admin.team.review')}
            </Link>
          </div>
        </div>

        {canEdit ? (
          <section className={card}>
            <h2 className="text-title font-bold">{t('admin.team.inviteTitle')}</h2>
            <p className="text-text-secondary text-bodySmall">{t('admin.team.inviteHelp')}</p>
            <TeamForm op="invite" submit={t('admin.team.sendInvite')} labels={{ ...labels, done: t('admin.team.inviteSent'), pending: t('admin.team.inviteAwaiting') }}>
              <input name="displayName" required minLength={2} maxLength={80} placeholder={t('admin.team.name')} aria-label={t('admin.team.name')} className={field} />
              <input name="contact" required maxLength={254} placeholder={t('admin.team.contact')} aria-label={t('admin.team.contact')} className={field} />
              <select name="position" required aria-label={t('admin.team.position')} className={field}>
                {roleList.map((r) => (
                  <option key={r.id} value={r.id}>
                    {lang === 'en' ? r.nameEn : r.nameFr}
                    {r.requiresOwnerConfirmation ? ` (${t('admin.team.sensitive')})` : ''}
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
              <select name="language" aria-label={t('admin.settings.language')} className={field} defaultValue="fr">
                <option value="fr">Français</option>
                <option value="en">English</option>
              </select>
              <label className="flex flex-col text-caption">
                {t('admin.team.endsAt')}
                <input type="datetime-local" name="accessEndsAt" className={field} />
              </label>
            </TeamForm>
          </section>
        ) : null}

        {changes?.ok && changes.data.length > 0 ? (
          <section className={card}>
            <h2 className="text-title font-bold">{t('admin.team.changesTitle')}</h2>
            <ul className="flex flex-col gap-3">
              {changes.data.map((c) => (
                <li key={c.id} className="border-border-subtle flex flex-col gap-2 border-b pb-3 last:border-0">
                  <p>
                    <strong>{memberName.get(c.targetUserId) ?? c.targetUserId}</strong> →{' '}
                    {c.payload.grants.map((g) => `${roleName(g.staffRoleId)} (${scopes.label(g.scopeType, g.scopeId)})`).join(', ')}
                  </p>
                  <p className="text-text-secondary text-bodySmall">
                    {t('admin.team.requestedBy', { name: memberName.get(c.requestedBy) ?? c.requestedBy })} · {c.reason} · {formatDate(c.createdAt, lang)}
                  </p>
                  <div className="flex flex-wrap gap-3">
                    <TeamForm op="approveChange" id={c.id} submit={t('admin.rules.approve')} labels={labels} />
                    <TeamForm op="rejectChange" id={c.id} submit={t('admin.rules.reject')} tone="secondary" labels={labels} />
                  </div>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        <section className={card}>
          <h2 className="text-title font-bold">{t('admin.team.invitesTitle')}</h2>
          {!invites.ok ? <ApiError message={invites.message ?? t('errors.generic')} /> : null}
          {invites.ok && invites.data.length === 0 ? <p className="text-text-secondary">{t('admin.team.noInvites')}</p> : null}
          <ul className="flex flex-col gap-3">
            {(invites.ok ? invites.data : []).map((i) => (
              <li key={i.id} className="border-border-subtle flex flex-col gap-2 border-b pb-3 last:border-0">
                <p className="flex flex-wrap items-center gap-2">
                  <strong>{i.displayName}</strong>
                  <span className="text-text-secondary text-bodySmall">{i.destination}</span>
                  <StatusPill
                    kind={i.status === 'SENT' ? 'success' : 'pending'}
                    label={t(i.status === 'SENT' ? 'admin.team.inviteStatusSent' : 'admin.team.inviteStatusAwaiting')}
                  />
                </p>
                <p className="text-bodySmall">
                  {i.grants.map((g) => `${roleName(g.staffRoleId)} (${scopes.label(g.scopeType, g.scopeId)})`).join(', ')} ·{' '}
                  {t('admin.team.expires', { date: formatDate(i.expiresAt, lang) })}
                </p>
                {canEdit ? (
                  <div className="flex flex-wrap gap-3">
                    {i.status === 'AWAITING_OWNER_CONFIRMATION' && canApprove ? (
                      <TeamForm op="confirmInvite" id={i.id} submit={t('admin.team.confirm')} labels={labels} />
                    ) : null}
                    <TeamForm op="revokeInvite" id={i.id} submit={t('admin.team.revoke')} tone="secondary" labels={labels} />
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </section>

        <section className={`${card} overflow-x-auto`}>
          <h2 className="text-title font-bold">{t('admin.team.membersTitle')}</h2>
          {!members.ok ? <ApiError message={members.message ?? t('errors.generic')} /> : null}
          <table className="w-full text-bodySmall">
            <thead>
              <tr className="text-text-secondary border-border-subtle border-b text-left">
                <th className="py-2 pr-3 font-semibold">{t('admin.team.name')}</th>
                <th className="py-2 pr-3 font-semibold">{t('admin.team.position')}</th>
                <th className="py-2 pr-3 font-semibold">{t('admin.rules.status')}</th>
                <th className="py-2 pr-3 font-semibold">{t('admin.team.lastSignIn')}</th>
              </tr>
            </thead>
            <tbody>
              {(members.ok ? members.data : []).map((m) => (
                <tr key={m.userId} className="border-border-subtle border-b last:border-0">
                  <td className="py-2 pr-3">
                    <Link href={`/team/${m.userId}`} className="text-brand-navy font-semibold underline">
                      {m.displayName ?? m.contact}
                    </Link>
                    <div className="text-text-secondary">{m.contact}</div>
                  </td>
                  <td className="py-2 pr-3">
                    {m.grants.map((g) => (
                      <div key={g.membershipId}>
                        {lang === 'en' ? g.nameEn : g.nameFr} · {scopes.label(g.scopeType, g.scopeId)}
                        {g.endsAt ? ` · ${t('admin.team.until', { date: formatDate(g.endsAt, lang) })}` : ''}
                      </div>
                    ))}
                  </td>
                  <td className="py-2 pr-3">
                    <StatusPill kind={m.status === 'ACTIVE' ? 'success' : 'error'} label={t(m.status === 'ACTIVE' ? 'admin.team.active' : 'admin.team.suspended')} />
                  </td>
                  <td className="py-2 pr-3">{m.lastSignInAt ? formatDate(m.lastSignInAt, lang) : '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      </main>
    </>
  );
}
