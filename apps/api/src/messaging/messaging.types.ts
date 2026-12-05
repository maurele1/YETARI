export type Channel = 'SMS' | 'WHATSAPP' | 'EMAIL' | 'PUSH';

export interface OutgoingMessage {
  channel: Channel;
  to: string;
  /** E-mail only. */
  subject?: string;
  body: string;
  /** Template key, for logs and the dev outbox (never the rendered body in logs). */
  template: string;
}

/** Provider interfaces (§11): real SMS aggregator, WhatsApp BSP and e-mail service plug in here. */
export interface SmsProvider {
  sendSms(to: string, body: string): Promise<void>;
}
export interface WhatsAppProvider {
  /** Approved template messages only in production (§16.34). */
  sendWhatsApp(to: string, body: string): Promise<void>;
}
export interface EmailProvider {
  sendEmail(to: string, subject: string, body: string): Promise<void>;
}

/** Push to a phone (Expo push tokens, §11). Data is a small hint; apps refetch from REST. */
export interface PushProvider {
  sendPush(token: string, title: string, body: string, data: Record<string, string>): Promise<void>;
}

export const SMS_PROVIDER = Symbol('SMS_PROVIDER');
export const PUSH_PROVIDER = Symbol('PUSH_PROVIDER');
export const WHATSAPP_PROVIDER = Symbol('WHATSAPP_PROVIDER');
export const EMAIL_PROVIDER = Symbol('EMAIL_PROVIDER');
