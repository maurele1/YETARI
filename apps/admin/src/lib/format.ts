import type { RuleDefinition } from './types';

/** Human-readable value for tables (display only). */
export function formatValue(
  def: Pick<RuleDefinition, 'type' | 'unit'>,
  value: unknown,
  locale: 'fr' | 'en',
): string {
  if (value === null || value === undefined) return '—';
  switch (def.type) {
    case 'duration': {
      const s = Number(value);
      if (s % 3600 === 0 && s >= 3600) return `${s / 3600} h`;
      if (s % 60 === 0 && s >= 60) return `${s / 60} min`;
      return `${s} s`;
    }
    case 'percentage':
      return `${(Number(value) / 100).toLocaleString(locale)} %`;
    case 'boolean':
      return value ? (locale === 'fr' ? 'Oui' : 'Yes') : locale === 'fr' ? 'Non' : 'No';
    case 'list':
      return (value as string[]).join(', ') || '—';
    case 'money': {
      const m = value as { amountMinor: string; currency?: string | null };
      const n = m.amountMinor.replace(/\B(?=(\d{3})+(?!\d))/g, locale === 'fr' ? ' ' : ',');
      return `${n} ${m.currency === 'XAF' || m.currency === 'XOF' ? 'FCFA' : (m.currency ?? '')}`.trim();
    }
    case 'notice': {
      const n = value as { messageFr: string; messageEn: string };
      return locale === 'fr' ? n.messageFr : n.messageEn;
    }
    case 'integer':
      return `${Number(value).toLocaleString(locale)}${def.unit ? ` ${def.unit[locale]}` : ''}`;
    default:
      return String(value);
  }
}

export const DAY_LABELS = {
  fr: ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'],
  en: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
} as const;

export function formatWindow(
  w: { days: number[]; start: string; end: string } | null,
  locale: 'fr' | 'en',
): string {
  if (!w) return '—';
  return `${w.days.map((d) => DAY_LABELS[locale][d - 1]).join(', ')} ${w.start}–${w.end}`;
}

export function formatDate(iso: string, locale: 'fr' | 'en', timeZone = 'Africa/Douala'): string {
  return new Intl.DateTimeFormat(locale === 'fr' ? 'fr-CM' : 'en-GB', {
    dateStyle: 'short',
    timeStyle: 'short',
    timeZone,
  }).format(new Date(iso));
}
