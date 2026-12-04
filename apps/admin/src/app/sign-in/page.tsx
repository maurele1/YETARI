import { getTranslator } from '../i18n';
import { SignInForm } from './SignInForm';

export const dynamic = 'force-dynamic';

export default async function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string; reason?: string }> }) {
  const { t } = await getTranslator();
  const q = await searchParams;
  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center gap-6 px-4 py-10">
      <div>
        <p className="text-brand-navy text-title font-bold">{t('admin.title')}</p>
        <h1 className="text-heading font-bold">{t('admin.signIn.title')}</h1>
        <p className="text-text-secondary text-bodySmall">{t('admin.signIn.intro')}</p>
      </div>
      <SignInForm
        next={q.next}
        notice={q.reason === 'NOT_STAFF' ? t('errors.NOT_STAFF') : undefined}
        labels={{
          channel: t('admin.signIn.channel'),
          sms: t('admin.signIn.sms'),
          whatsapp: t('admin.signIn.whatsapp'),
          email: t('admin.signIn.email'),
          phone: t('admin.signIn.phone'),
          emailAddress: t('admin.signIn.emailAddress'),
          sendCode: t('admin.signIn.sendCode'),
          codeSent: t('admin.signIn.codeSent'),
          code: t('admin.signIn.code'),
          verify: t('admin.signIn.verify'),
          resendWhatsApp: t('admin.signIn.resendWhatsApp'),
          resendSms: t('admin.signIn.resendSms'),
          mfaTitle: t('admin.signIn.mfaTitle'),
          mfaHelp: t('admin.signIn.mfaHelp'),
          mfaCode: t('admin.signIn.mfaCode'),
          finish: t('admin.signIn.finish'),
          restart: t('admin.signIn.restart'),
        }}
      />
    </main>
  );
}
