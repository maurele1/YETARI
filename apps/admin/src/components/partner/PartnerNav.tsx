import Link from 'next/link';
import { LogOut } from 'lucide-react';
import { partnerSignOut } from '../../app/partner/actions';
import { getTranslator } from '../../app/i18n';

/** Partner portal header; `store` adds the store's sections. Hidden links protect nothing: the API checks every call. */
export async function PartnerNav({ store, active }: { store?: { id: string; name: string; can: (p: string) => boolean; merchantId: string; staffAdmin: boolean }; active?: string }) {
  const { t } = await getTranslator();
  const links = store
    ? [
        { key: 'products', href: `/partner/stores/${store.id}`, label: t('partner.portal.nav.products'), show: true },
        { key: 'settings', href: `/partner/stores/${store.id}/settings`, label: t('partner.portal.nav.store'), show: store.can('CATALOGUE') },
        { key: 'import', href: `/partner/stores/${store.id}/import`, label: t('partner.portal.nav.import'), show: store.can('CATALOGUE') },
        { key: 'bulk', href: `/partner/stores/${store.id}/bulk`, label: t('partner.portal.nav.bulk'), show: store.can('PRICES') || store.can('FINANCE_VIEW') },
        { key: 'staff', href: `/partner/merchants/${store.merchantId}/staff`, label: t('partner.portal.nav.staff'), show: store.staffAdmin },
      ].filter((l) => l.show)
    : [];
  return (
    <header className="bg-brand-navy text-text-onNavy">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4 sm:px-6">
        <Link href="/partner" className="text-title font-bold">
          {t('partner.title')}
        </Link>
        {store ? <span className="text-label font-semibold">{store.name}</span> : null}
        <nav aria-label={t('admin.nav.label')} className="flex flex-wrap gap-1">
          {links.map((l) => (
            <Link key={l.key} href={l.href} aria-current={active === l.key ? 'page' : undefined} className={`rounded-md px-3 py-2 text-label ${active === l.key ? 'border-brand-gold border-b-2 font-semibold' : ''}`}>
              {l.label}
            </Link>
          ))}
        </nav>
        <form action={partnerSignOut} className="sm:ml-auto">
          <button className="flex items-center gap-1 rounded-md px-2 py-2 text-bodySmall">
            <LogOut size={16} aria-hidden />
            <span>{t('admin.nav.signOut')}</span>
          </button>
        </form>
      </div>
    </header>
  );
}
