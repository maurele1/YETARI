import { Injectable, Logger } from '@nestjs/common';
import type { EmailProvider, OutgoingMessage, PushProvider, SmsProvider, WhatsAppProvider } from './messaging.types';

const KEEP = 200; // not-a-rule: size of the in-memory dev outbox

/**
 * Mock SMS, WhatsApp and e-mail provider for development and tests. Messages
 * stay in memory (readable through the dev-only outbox endpoint and in tests).
 * Logs show only the template and a masked destination, never the content.
 */
@Injectable()
export class MockOutbox implements SmsProvider, WhatsAppProvider, EmailProvider, PushProvider {
  private readonly logger = new Logger('MockOutbox');
  private readonly messages: (OutgoingMessage & { at: string })[] = [];

  async sendSms(to: string, body: string) {
    this.push({ channel: 'SMS', to, body, template: 'sms' });
  }
  async sendWhatsApp(to: string, body: string) {
    this.push({ channel: 'WHATSAPP', to, body, template: 'whatsapp' });
  }
  async sendEmail(to: string, subject: string, body: string) {
    this.push({ channel: 'EMAIL', to, subject, body, template: 'email' });
  }

  async sendPush(token: string, title: string, body: string, data: Record<string, string>) {
    this.push({ channel: 'PUSH', to: token, subject: title, body, template: data.kind ?? 'push' });
  }

  private push(m: OutgoingMessage) {
    this.messages.unshift({ ...m, at: new Date().toISOString() });
    this.messages.length = Math.min(this.messages.length, KEEP);
    this.logger.log(`${m.channel} to ${mask(m.to)}`);
  }

  /** Newest first. */
  list(to?: string) {
    return to ? this.messages.filter((m) => m.to === to) : [...this.messages];
  }

  /** Last 6-digit code sent to `to` (tests and local development only). */
  lastCode(to: string): string | null {
    const m = this.messages.find((x) => x.to === to);
    return m?.body.match(/\b(\d{6})\b/)?.[1] ?? null;
  }

  lastLink(to: string): string | null {
    const m = this.messages.find((x) => x.to === to);
    return m?.body.match(/https?:\/\/\S+/)?.[0] ?? null;
  }
}

export function mask(to: string): string {
  if (to.includes('@')) {
    const [user = '', domain = ''] = to.split('@');
    return `${user.slice(0, 1)}***@${domain}`;
  }
  return `${to.slice(0, 4)}****${to.slice(-2)}`;
}
