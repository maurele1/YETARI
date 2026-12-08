export interface MoneyValue {
  amountMinor: string;
  currency: string;
}

/** Display only: amounts arrive from the API as integer minor units (§4); XAF/XOF show as FCFA. */
export function formatMoney(m: MoneyValue, locale: string): string {
  const neg = m.amountMinor.startsWith('-');
  const digits = neg ? m.amountMinor.slice(1) : m.amountMinor;
  const n = digits.replace(/\B(?=(\d{3})+(?!\d))/g, locale.startsWith('fr') ? ' ' : ',');
  return `${neg ? '−' : ''}${n} ${m.currency === 'XAF' || m.currency === 'XOF' ? 'FCFA' : m.currency}`;
}

/** Display only: time of day in the person's language. */
export function formatTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

export function formatDateTime(iso: string, locale: string): string {
  return new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));
}
