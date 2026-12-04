import Link from 'next/link';
import { ApiError } from '../../../components/ApiError';
import { Nav } from '../../../components/Nav';
import { adminApi } from '../../../lib/api';
import { canSee, getMe } from '../../../lib/me';
import type { PermissionGroup, StaffRole } from '../../../lib/types';
import { getTranslator } from '../../i18n';
import { field, TeamForm } from '../TeamForm';

export const dynamic = 'force-dynamic';

const card = 'bg-surface-card shadow-card flex flex-col gap-4 rounded-lg p-4 sm:p-6';

/** Positions and custom roles (§16.25): permissions from the catalogue, money limits, Owner confirmation. */
export default async function RolesPage({ searchParams }: { searchParams: Promise<{ edit?: string }> }) {
  const { edit } = await searchParams;
  const { t, lang } = await getTranslator();
  const me = await getMe();
  const canEdit = canSee(me, 'team.EDIT');
  const [roles, catalogue] = await Promise.all([
    adminApi<StaffRole[]>('/v1/admin/team/roles'),
    adminApi<PermissionGroup[]>('/v1/admin/team/permissions'),
  ]);
  const list = roles.ok ? roles.data : [];
  const editing = list.find((r) => r.id === edit && r.key !== 'owner');
  const actionLabel = (a: string) => t(`admin.permission.${a}` as Parameters<typeof t>[0]);
  return (
    <>
      <Nav active="team" />
      <main className="mx-auto flex max-w-6xl flex-col gap-6 px-4 py-6 sm:px-6">
        <Link href="/team" className="text-brand-navy text-bodySmall underline">
          {t('admin.team.back')}
        </Link>
        <h1 className="text-heading font-bold">{t('admin.team.roles')}</h1>
        {!roles.ok ? <ApiError message={roles.message ?? t('errors.generic')} /> : null}
        <section className={card}>
          <ul className="flex flex-col gap-2">
            {list.map((r) => (
              <li key={r.id} className="border-border-subtle flex flex-wrap items-center justify-between gap-2 border-b pb-2 last:border-0">
                <span>
                  <strong>{lang === 'en' ? r.nameEn : r.nameFr}</strong>
                  <span className="text-text-secondary text-bodySmall">
                    {' '}
                    · {r.permissions.includes('*') ? t('admin.team.allPermissions') : t('admin.team.permissionCount', { count: r.permissions.length })}
                    {r.requiresOwnerConfirmation ? ` · ${t('admin.team.sensitive')}` : ''}
                    {r.isTemplate ? '' : ` · ${t('admin.team.custom')}`}
                  </span>
                </span>
                {canEdit && r.key !== 'owner' ? (
                  <Link className="text-brand-navy text-bodySmall underline" href={`/team/roles?edit=${r.id}`}>
                    {t('admin.rules.edit')}
                  </Link>
                ) : null}
              </li>
            ))}
          </ul>
        </section>
        {canEdit && catalogue.ok ? (
          <section className={card} id="form">
            <h2 className="text-title font-bold">{editing ? t('admin.team.editRole') : t('admin.team.newRole')}</h2>
            <TeamForm key={editing?.id ?? 'new'} op="role" id={editing?.id} submit={t('admin.rules.submit')} className="flex flex-col gap-4" labels={{ reason: t('admin.team.reason'), done: t('admin.team.done') }}>
              <div className="flex flex-wrap gap-2">
                <input name="nameFr" required minLength={2} maxLength={80} defaultValue={editing?.nameFr} placeholder={t('admin.team.nameFr')} aria-label={t('admin.team.nameFr')} className={field} />
                <input name="nameEn" required minLength={2} maxLength={80} defaultValue={editing?.nameEn} placeholder={t('admin.team.nameEn')} aria-label={t('admin.team.nameEn')} className={field} />
                <label className="flex flex-col text-caption">
                  {t('admin.team.refundLimit')}
                  <input name="refundLimit" inputMode="numeric" pattern="\d*" defaultValue={editing?.moneyLimits?.refunds?.XAF ?? ''} className={field} />
                </label>
                <label className="flex items-center gap-2 text-bodySmall">
                  <input type="checkbox" name="requiresOwnerConfirmation" defaultChecked={editing?.requiresOwnerConfirmation} />
                  {t('admin.team.ownerConfirmation')}
                </label>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                {catalogue.data.map((g) => (
                  <fieldset key={g.module} className="border-border-subtle rounded-md border p-2">
                    <legend className="text-label px-1 font-semibold">{g.label[lang]}</legend>
                    <div className="flex flex-wrap gap-x-3 gap-y-1">
                      {g.actions.map((a) => {
                        const perm = `${g.module}.${a}`;
                        return (
                          <label key={perm} className="flex items-center gap-1 text-bodySmall">
                            <input type="checkbox" name="permissions" value={perm} defaultChecked={editing?.permissions.includes(perm)} />
                            {actionLabel(a)}
                          </label>
                        );
                      })}
                    </div>
                  </fieldset>
                ))}
              </div>
            </TeamForm>
          </section>
        ) : null}
      </main>
    </>
  );
}
