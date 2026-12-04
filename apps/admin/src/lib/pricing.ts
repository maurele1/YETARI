import type { AuditEntry, I18nText, ScopeLevel, TimeWindow } from './types';

/** Pricing center shapes (§16.38), as the API returns them. */
export type PriceField =
  | { kind: 'money'; name: string; label: I18nText; optional?: boolean; min: string; max: string; guardMin: string; guardMax: string }
  | { kind: 'bps'; name: string; label: I18nText; optional?: boolean; min: number; max: number; guardMin: number; guardMax: number }
  | { kind: 'integer'; name: string; label: I18nText; optional?: boolean; min: number; max: number; unit: I18nText }
  | { kind: 'enum'; name: string; label: I18nText; optional?: boolean; options: string[] }
  | { kind: 'bands'; name: string; label: I18nText; optional?: boolean; maxBands: number; guardMax: string };

export type PriceValue = Record<string, unknown>;

export interface PriceType {
  key: string;
  group: string;
  label: I18nText;
  description: I18nText;
  fields: PriceField[];
  default: PriceValue | null;
  scopes: ScopeLevel[];
  services: string[];
  permission: string;
  alwaysSecondApproval: boolean;
  allowTimeWindows?: boolean;
}

export interface PriceRegistry {
  groups: string[];
  types: PriceType[];
  modes: string[];
  matrixServices: string[];
  anyService: string;
}

export type PriceSource =
  | { kind: 'default' }
  | { kind: 'override'; changeId: string; version: number; level: ScopeLevel; scopeId: string; service: string; windowKey: string };

export interface PriceChange {
  id: string;
  priceType: string;
  scopeLevel: ScopeLevel;
  scopeId: string;
  service: string;
  timeWindow: TimeWindow | null;
  value: PriceValue | null;
  currency: string;
  version: number;
  status: 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED';
  effectiveFrom: string;
  effectiveTo: string | null;
  reason: string;
  createdBy: string;
  decidedBy: string | null;
  guardOverride: boolean;
  rollbackOfId: string | null;
  createdAt: string;
}

export interface PriceDetail {
  definition: PriceType;
  scope: { level: ScopeLevel; scopeId: string; currency: string };
  resolved: { key: string; value: PriceValue | null; source: PriceSource };
  history: PriceChange[];
  audit: AuditEntry[];
  canEdit: boolean;
  canApprove: boolean;
}

export interface MatrixVersionSummary {
  id: string;
  cityId: string;
  service: string;
  version: number;
  status: PriceChange['status'];
  effectiveFrom: string;
  reason: string;
  createdBy: string;
  decidedBy: string | null;
  rollbackOfId: string | null;
  createdAt: string;
}

export interface MatrixCell {
  originZoneId: string;
  destinationZoneId: string;
  amountMinor: string;
}

export interface MatrixGrid {
  zones: Array<{ id: string; slug: string; nameFr: string; nameEn: string }>;
  current: { id: string; version: number; effectiveFrom: string; cells: MatrixCell[] } | null;
  pending: { id: string; version: number; createdBy: string; reason: string; cells: MatrixCell[] } | null;
  history: MatrixVersionSummary[];
  missing: Array<{ originZoneId: string; destinationZoneId: string }>;
  canEdit: boolean;
  canApprove: boolean;
}

export interface Pending {
  prices: PriceChange[];
  matrices: Array<MatrixVersionSummary & { _count: { cells: number } }>;
}

/** The price scope from ?country=&city=&zone= (prices have no platform level). */
export function priceScope(p: { country?: string; city?: string; zone?: string }): { level: ScopeLevel; id: string; query: string } {
  const q = new URLSearchParams();
  if (p.country) q.set('country', p.country);
  if (p.city) q.set('city', p.city);
  if (p.zone) q.set('zone', p.zone);
  const query = q.toString();
  if (p.zone) return { level: 'ZONE', id: p.zone, query };
  if (p.city) return { level: 'CITY', id: p.city, query };
  return { level: 'COUNTRY', id: p.country ?? 'CM', query: query || 'country=CM' };
}

export function formatMinor(amount: string | null | undefined, currency: string, locale: 'fr' | 'en'): string {
  if (amount === null || amount === undefined || amount === '') return '—';
  const negative = amount.startsWith('-');
  const digits = negative ? amount.slice(1) : amount;
  const n = digits.replace(/\B(?=(\d{3})+(?!\d))/g, locale === 'fr' ? ' ' : ',');
  const unit = currency === 'XAF' || currency === 'XOF' ? 'FCFA' : currency;
  return `${negative ? '−' : ''}${n} ${unit}`;
}

const pct = (bps: unknown, locale: 'fr' | 'en') => `${(Number(bps) / 100).toLocaleString(locale)} %`;

/** One-line summary of a price value for tables (display only; the API holds the truth). */
export function formatPrice(def: PriceType, value: PriceValue | null, currency: string, locale: 'fr' | 'en'): string {
  if (!value) return locale === 'fr' ? 'Non appliqué' : 'Not applied';
  return def.fields
    .map((f) => {
      const v = value[f.name];
      if (v === null || v === undefined) return null;
      let shown: string;
      switch (f.kind) {
        case 'money':
          shown = formatMinor(String(v), currency, locale);
          break;
        case 'bps':
          shown = pct(v, locale);
          break;
        case 'bands':
          shown = (v as Array<{ upToMeters: number; amountMinor: string }>).map((b) => `≤${b.upToMeters / 1000} km: ${formatMinor(b.amountMinor, currency, locale)}`).join(' · ');
          break;
        case 'integer':
          shown = `${String(v)} ${f.unit[locale]}`;
          break;
        default:
          shown = String(v);
      }
      return `${f.label[locale]} ${shown}`;
    })
    .filter(Boolean)
    .join(' · ');
}

export function formatSource(src: PriceSource, locale: 'fr' | 'en'): string {
  if (src.kind === 'default') return locale === 'fr' ? 'Valeur par défaut' : 'Default value';
  return `${src.level} v${src.version}${src.service !== '*' ? ` · ${src.service}` : ''}`;
}
