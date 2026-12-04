import Link from 'next/link';
import { setActor } from '../app/actions';
import { currentActor } from '../lib/api';
import { getTranslator } from '../app/i18n';

export async function Nav({ active }: { active: 'status' | 'rules' | 'modules' }) {
  const { t } = await getTranslator();
  const actor = await currentActor();
  const links = [
    { key: 'status', href: '/', label: t('admin.nav.status') },
    { key: 'rules', href: '/rules?country=CM', label: t('admin.nav.rules') },
    { key: 'modules', href: '/modules?country=CM', label: t('admin.nav.modules') },
  ] as const;
  return (
    <header className="bg-brand-navy text-text-onNavy">
      <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-3 px-4 py-4 sm:px-6">
        <span className="text-title font-bold">{t('admin.title')}</span>
        <nav aria-label="Navigation" className="flex gap-1">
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
        <form
          action={setActor}
          className="flex flex-wrap items-center gap-2 text-bodySmall sm:ml-auto"
        >
          <label htmlFor="actor">{t('admin.actor.label')}</label>
          <input
            id="actor"
            name="actor"
            defaultValue={actor}
            placeholder={t('admin.actor.placeholder')}
            className="bg-surface-card text-text-primary w-32 min-w-0 rounded-sm px-2 py-1 sm:w-40"
            required
            pattern="[a-zA-Z0-9._@-]{2,64}"
          />
          <button className="bg-brand-gold text-text-onGold rounded-sm px-3 py-1 font-semibold">
            {t('admin.actor.save')}
          </button>
        </form>
      </div>
      <p className="bg-surface-background text-text-secondary px-6 py-1 text-center text-caption">
        {t('admin.actor.notice')}
      </p>
    </header>
  );
}
