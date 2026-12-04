import { callApi } from '../../../lib/api';
import { formatDate } from '../../../lib/format';
import { ApiError } from '../../../components/ApiError';
import { getTranslator } from '../../i18n';
import { InviteFlow } from './InviteFlow';

export const dynamic = 'force-dynamic';

interface InviteView {
  displayName: string;
  destination: string;
  channel: string;
  language: string;
  positions: { nameFr: string; nameEn: string; scopeType: string; scopeId: string; scope: { fr: string; en: string } | null }[];
  accessEndsAt: string | null;
  expiresAt: string;
  legal: { kind: string; version: string; titleFr: string; titleEn: string; bodyFr: string; bodyEn: string }[];
}

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const { t, lang } = await getTranslator();
  const r = await callApi<InviteView>(`/v1/team-invites/${encodeURIComponent(token)}`);
  return (
    <main className="mx-auto flex min-h-screen max-w-xl flex-col gap-6 px-4 py-10">
      <div>
        <p className="text-brand-navy text-title font-bold">{t('admin.title')}</p>
        <h1 className="text-heading font-bold">{t('admin.invite.title')}</h1>
      </div>
      {!r.ok ? (
        <ApiError message={r.message ?? t('errors.INVITE_INVALID')} />
      ) : (
        <>
          <section className="bg-surface-card shadow-card flex flex-col gap-3 rounded-lg p-6">
            <p>{t('admin.invite.hello', { name: r.data.displayName })}</p>
            <div>
              <h2 className="text-label font-semibold">{t('admin.invite.positions')}</h2>
              <ul className="list-disc pl-5">
                {r.data.positions.map((p, i) => (
                  <li key={i}>
                    {lang === 'en' ? p.nameEn : p.nameFr} · {t(`admin.scopeType.${p.scopeType}` as Parameters<typeof t>[0])}
                    {p.scopeType === 'PLATFORM' ? '' : ` ${p.scope?.[lang] ?? p.scopeId}`}
                  </li>
                ))}
              </ul>
            </div>
            {r.data.accessEndsAt ? <p className="text-bodySmall">{t('admin.invite.endsAt', { date: formatDate(r.data.accessEndsAt, lang) })}</p> : null}
            <p className="text-text-secondary text-bodySmall">{t('admin.invite.validUntil', { date: formatDate(r.data.expiresAt, lang) })}</p>
          </section>
          <InviteFlow
            token={token}
            language={r.data.language}
            legal={r.data.legal.map((d) => ({ id: `${d.kind}@${d.version}`, title: lang === 'en' ? d.titleEn : d.titleFr, body: lang === 'en' ? d.bodyEn : d.bodyFr }))}
            labels={{
              start: t('admin.invite.start', { destination: r.data.destination }),
              codeSent: t('admin.signIn.codeSent'),
              code: t('admin.signIn.code'),
              verify: t('admin.signIn.verify'),
              enrollTitle: t('admin.invite.enrollTitle'),
              enrollHelp: t('admin.invite.enrollHelp'),
              alreadyEnrolled: t('admin.invite.alreadyEnrolled'),
              secret: t('admin.invite.secret'),
              mfaCode: t('admin.signIn.mfaCode'),
              legalTitle: t('admin.invite.legalTitle'),
              accept: t('admin.invite.accept'),
              activate: t('admin.invite.activate'),
            }}
          />
        </>
      )}
    </main>
  );
}
