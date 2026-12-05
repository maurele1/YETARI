import { getTranslator } from '../../i18n';
import { PartnerSignInForm } from './PartnerSignInForm';

export const dynamic = 'force-dynamic';

/** YETARI Partner web portal sign-in (merchant owners and staff). */
export default async function PartnerSignInPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { t } = await getTranslator();
  const { next } = await searchParams;
  return (
    <main className="mx-auto flex max-w-md flex-col gap-6 px-4 py-12">
      <div>
        <h1 className="text-heading font-bold">{t('partner.title')}</h1>
        <p className="text-text-secondary">{t('partner.portal.signInIntro')}</p>
      </div>
      <PartnerSignInForm
        next={next}
        labels={{
          channel: t('admin.signIn.channel'),
          sms: t('admin.signIn.sms'),
          whatsapp: t('admin.signIn.whatsapp'),
          phone: t('admin.signIn.phone'),
          sendCode: t('admin.signIn.sendCode'),
          codeSent: t('admin.signIn.codeSent'),
          code: t('admin.signIn.code'),
          verify: t('partner.portal.signIn'),
          resendWhatsApp: t('admin.signIn.resendWhatsApp'),
          resendSms: t('admin.signIn.resendSms'),
          restart: t('admin.signIn.restart'),
        }}
      />
    </main>
  );
}
