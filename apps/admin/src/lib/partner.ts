import { cache } from 'react';
import { partnerApi } from './api';

export interface Money {
  amountMinor: string;
  currency: string;
}
export interface I18n {
  fr: string;
  en: string;
}
export interface PartnerStore {
  id: string;
  name: string;
  status: string;
  verified: boolean;
  permissions: string[];
}
export interface PartnerMerchant {
  id: string;
  displayName: string;
  type: string;
  status: string;
  owner: boolean;
  terms: { version: string; accepted: boolean } | null;
  stores: PartnerStore[];
}
export interface Media {
  id: string;
  status: string;
  urls: { thumb: string; medium: string; large: string };
  rejectReason: string | null;
}
export interface Variant {
  id: string;
  sku: string;
  barcode: string | null;
  options: Record<string, string>;
  isDefault: boolean;
  price: Money;
  regularPrice: Money;
  compareAt: Money | null;
  available: boolean;
  sale?: { price: Money; startsAt: string; endsAt: string | null } | null;
  trackInventory?: boolean;
  inStock?: boolean;
  stockQuantity?: number;
  lowStockThreshold?: number | null;
  archived?: boolean;
}
export interface Product {
  id: string;
  storeId: string;
  name: I18n;
  description: { fr: string | null; en: string | null };
  category: string | null;
  brand: string | null;
  status: string;
  price: Money;
  inStock: boolean;
  itemClass: string | null;
  moderationStatus: string;
  unpublished: boolean;
  optionTypes: { key: string; name: I18n }[];
  variants: Variant[];
  photos: Media[];
}

/** The merchants and stores the signed-in partner belongs to, read once per request. */
export const getMyMerchants = cache(async () => {
  const r = await partnerApi<PartnerMerchant[]>('/v1/partner/merchants');
  return r.ok ? r.data : [];
});

/** The store with the caller's permissions in it (null when the caller has none). */
export async function myStore(storeId: string) {
  for (const m of await getMyMerchants()) {
    const s = m.stores.find((x) => x.id === storeId);
    if (s) return { merchant: m, store: s, can: (p: string) => m.owner || s.permissions.includes(p) };
  }
  return null;
}

export function formatMoney(m: Money | null | undefined, lang: 'fr' | 'en'): string {
  if (!m) return '—';
  const n = m.amountMinor.replace(/\B(?=(\d{3})+(?!\d))/g, lang === 'fr' ? ' ' : ',');
  return `${n} ${m.currency === 'XAF' || m.currency === 'XOF' ? 'FCFA' : m.currency}`;
}

export const optionsLabel = (o: Record<string, string>) =>
  Object.entries(o)
    .map(([, v]) => v)
    .join(' / ');

export const PERMISSIONS = ['ORDERS', 'CATALOGUE', 'STOCK', 'PRICES', 'PROMOTIONS', 'FINANCE_VIEW', 'STAFF_ADMIN'] as const;

/** Store header data for PartnerNav, or null when the caller has no access to the store. */
export async function storeNav(storeId: string) {
  const s = await myStore(storeId);
  if (!s) return null;
  return { id: s.store.id, name: s.store.name, merchantId: s.merchant.id, can: s.can, staffAdmin: s.can('STAFF_ADMIN'), merchant: s.merchant, store: s.store };
}

/** Item types a merchant can declare; which are restricted or prohibited is set in the Rules center. */
export const ITEM_CLASSES = ['ALCOHOL', 'TOBACCO', 'KNIVES', 'MEDICINES', 'ADULT', 'GAS', 'WEAPONS', 'COUNTERFEIT', 'DRUGS', 'UNLICENSED_MEDICINES', 'HAZARDOUS', 'FIREWORKS', 'LIVE_ANIMALS'] as const;

/** Time zone for date fields in the portal (pilot: Douala). Stores in other countries arrive with expansion (§15). */
export const portalTimeZone = () => process.env.PORTAL_TIME_ZONE ?? 'Africa/Douala';

function offsetMinutes(at: Date, timeZone: string): number {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }).formatToParts(at).map((p) => [p.type, p.value]));
  const asUtc = Date.UTC(Number(parts.year), Number(parts.month) - 1, Number(parts.day), Number(parts.hour), Number(parts.minute));
  return Math.round((asUtc - Math.floor(at.getTime() / 60_000) * 60_000) / 60_000);
}

/** ISO instant → "YYYY-MM-DDTHH:mm" in the portal time zone (for datetime-local fields). */
export function toLocalInput(iso: string | null | undefined): string {
  if (!iso) return '';
  const at = new Date(iso);
  return new Date(at.getTime() + offsetMinutes(at, portalTimeZone()) * 60_000).toISOString().slice(0, 16);
}

/** "YYYY-MM-DDTHH:mm" in the portal time zone → ISO instant. */
export function fromLocalInput(v: string): string {
  const guess = new Date(`${v}:00Z`);
  return new Date(guess.getTime() - offsetMinutes(guess, portalTimeZone()) * 60_000).toISOString();
}
