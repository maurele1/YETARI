import { partnerApi } from '../../../lib/api';
import { getTranslator } from '../../i18n';
import { acceptPartnerLegal } from './actions';

export const dynamic = 'force-dynamic';

interface LegalStatus {
  pending: string[];
  current: { kind: string; version: string; titleFr: string; titleEn: string; bodyFr: string; bodyEn: string }[];
}

/** New versions of the terms must be accepted before continuing (§16.13). */
export default async function PartnerLegalPage() {
  const { t, lang } = await getTranslator();
  const r = await partnerApi<LegalStatus>('/v1/me/legal');
  const docs = r.ok ? r.data.current.filter((d) => r.data.pending.includes(`${d.kind}@${d.version}`)) : [];
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-4 py-10">
      <h1 className="text-heading font-bold">{t('admin.legal.title')}</h1>
      <p className="text-text-secondary">{t('admin.legal.intro')}</p>
      <form action={acceptPartnerLegal} className="bg-surface-card shadow-card flex flex-col gap-4 rounded-lg p-6">
        {docs.map((d) => (
          <details key={d.kind} open className="border-border-subtle rounded-md border p-3">
            <summary className="cursor-pointer font-semibold">
              {lang === 'en' ? d.titleEn : d.titleFr} ({d.version})
            </summary>
            <div className="text-bodySmall mt-2 max-h-80 overflow-y-auto whitespace-pre-wrap">{lang === 'en' ? d.bodyEn : d.bodyFr}</div>
            <input type="hidden" name="doc" value={`${d.kind}@${d.version}`} />
          </details>
        ))}
        <label className="flex items-start gap-2">
          <input type="checkbox" required className="mt-1" />
          <span>{t('admin.invite.accept')}</span>
        </label>
        <button className="bg-brand-gold text-text-onGold rounded-md px-4 py-2 font-semibold">{t('admin.legal.continue')}</button>
      </form>
    </main>
  );
}
