import Link from 'next/link';
import { LogOut, Settings } from 'lucide-react';
import { signOut } from '../app/session-actions';
import { getTranslator } from '../app/i18n';
import { canSee, getMe } from '../lib/me';

type Section = 'status' | 'operations' | 'exceptions' | 'riders' | 'merchants' | 'rules' | 'pricing' | 'zones' | 'modules' | 'catalogue' | 'team' | 'settings';

/** Main menu: only what the person may open (the API still checks every call, §2A.2). */
export async function Nav({ active }: { active: Section }) {
  const { t } = await getTranslator();
  const me = await getMe();
  const links = [
    { key: 'status', href: '/', label: t('admin.nav.status'), show: true },
    { key: 'operations', href: '/operations', label: t('admin.nav.operations'), show: canSee(me, 'orders.VIEW') },
    { key: 'exceptions', href: '/exceptions', label: t('admin.nav.exceptions'), show: canSee(me, 'orders.VIEW') },
    { key: 'riders', href: '/riders', label: t('admin.nav.riders'), show: canSee(me, 'riders.VIEW') },
    { key: 'merchants', href: '/merchants', label: t('admin.nav.merchants'), show: canSee(me, 'merchants.VIEW') },
    { key: 'rules', href: '/rules?country=CM', label: t('admin.nav.rules'), show: canSee(me, 'rules.VIEW') },
    { key: 'pricing', href: '/pricing?country=CM', label: t('admin.nav.pricing'), show: canSee(me, 'pricing.VIEW') },
    { key: 'zones', href: '/zones', label: t('admin.nav.zones'), show: canSee(me, 'geo.VIEW') },
    { key: 'modules', href: '/modules?country=CM', label: t('admin.nav.modules'), show: canSee(me, 'switches.VIEW') },
    { key: 'catalogue', href: '/catalogue', label: t('admin.nav.catalogue'), show: canSee(me, 'catalogue.VIEW') },
    { key: 'team', href: '/team', label: t('admin.nav.team'), show: canSee(me, 'team.VIEW') },
  ].filter((l) => l.show);
  const name = me?.user.displayName ?? me?.user.phone ?? me?.user.email ?? '';
  return (
    <header className="bg-brand-navy text-text-onNavy">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4 sm:px-6">
        <span className="text-title font-bold">{t('admin.title')}</span>
        <nav aria-label={t('admin.nav.label')} className="flex flex-wrap gap-1">
          {links.map((l) => (
            <Link
              key={l.key}
              href={l.href}
              aria-current={active === l.key ? 'page' : undefined}
              className={`rounded-md px-3 py-2 text-label ${active === l.key ? 'border-brand-gold border-b-2 font-semibold' : ''}`}
            >
              {l.label}
            </Link>
          ))}
        </nav>
        <div className="flex items-center gap-2 text-bodySmall sm:ml-auto">
          <span className="max-w-40 truncate" title={name}>
            {name}
          </span>
          <Link
            href="/settings"
            aria-current={active === 'settings' ? 'page' : undefined}
            className="flex items-center gap-1 rounded-md px-2 py-2"
          >
            <Settings size={16} aria-hidden />
            <span>{t('admin.nav.settings')}</span>
          </Link>
          <form action={signOut}>
            <button className="flex items-center gap-1 rounded-md px-2 py-2">
              <LogOut size={16} aria-hidden />
              <span>{t('admin.nav.signOut')}</span>
            </button>
          </form>
        </div>
      </div>
    </header>
  );
}
