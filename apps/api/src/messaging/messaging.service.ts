import { Inject, Injectable } from '@nestjs/common';
import { createTranslator, type MessageKey, type MessageParams } from '@yetari/i18n';
import {
  EMAIL_PROVIDER,
  SMS_PROVIDER,
  WHATSAPP_PROVIDER,
  type Channel,
  type EmailProvider,
  type SmsProvider,
  type WhatsAppProvider,
} from './messaging.types';

/**
 * Sends a translated message in the recipient's language (§12.8: SMS,
 * WhatsApp and e-mails follow preferredLanguage).
 */
@Injectable()
export class MessagingService {
  constructor(
    @Inject(SMS_PROVIDER) private readonly sms: SmsProvider,
    @Inject(WHATSAPP_PROVIDER) private readonly whatsapp: WhatsAppProvider,
    @Inject(EMAIL_PROVIDER) private readonly email: EmailProvider,
  ) {}

  async send(
    channel: Exclude<Channel, 'PUSH'>,
    to: string,
    template: { text: MessageKey; subject?: MessageKey },
    params: MessageParams,
    language: string,
  ): Promise<void> {
    const t = createTranslator(language);
    const body = t(template.text, params);
    if (channel === 'SMS') return this.sms.sendSms(to, body);
    if (channel === 'WHATSAPP') return this.whatsapp.sendWhatsApp(to, body);
    return this.email.sendEmail(to, template.subject ? t(template.subject, params) : 'Yetari', body);
  }
}
