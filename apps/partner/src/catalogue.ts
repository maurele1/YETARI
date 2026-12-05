import { auth } from './account';

export interface Money {
  amountMinor: string;
  currency: string;
}
export interface Variant {
  id: string;
  sku: string;
  barcode: string | null;
  options: Record<string, string>;
  price: Money;
  regularPrice: Money;
  trackInventory?: boolean;
  inStock?: boolean;
  stockQuantity?: number;
  archived?: boolean;
}
export interface Product {
  id: string;
  name: { fr: string; en: string };
  status: string;
  variants: Variant[];
}
export interface MyStore {
  id: string;
  name: string;
  status: string;
  permissions: string[];
}
export interface MyMerchant {
  id: string;
  displayName: string;
  owner: boolean;
  stores: MyStore[];
}

/** YETARI Partner catalogue calls (§16.15); the API checks each store permission. */
export const catalogue = {
  merchants: () => auth.request<MyMerchant[]>('GET', '/v1/partner/merchants'),
  products: (storeId: string, q: string) =>
    auth.request<{ items: Product[]; nextCursor: number | null; total: number }>('GET', `/v1/partner/stores/${storeId}/products?${new URLSearchParams({ ...(q ? { q } : {}), limit: '50' })}`),
  lookup: (storeId: string, code: string) => auth.request<{ variantId: string; product: Product }>('GET', `/v1/partner/stores/${storeId}/lookup?code=${encodeURIComponent(code)}`),
  receive: (variantId: string, units: number) => auth.request<Product>('POST', `/v1/partner/variants/${variantId}/stock`, { kind: 'RECEIVED', units }),
  count: (variantId: string, quantity: number, reason: string) => auth.request<Product>('POST', `/v1/partner/variants/${variantId}/stock`, { kind: 'COUNT', quantity, reason }),
  setPrice: (variantId: string, priceMinor: string, reason: string) => auth.request<Product>('PUT', `/v1/partner/variants/${variantId}/price`, { priceMinor, reason }),
  availability: (variantId: string, inStock: boolean) => auth.request<Product>('PUT', `/v1/partner/variants/${variantId}/availability`, { inStock }),
};

export function formatMoney(m: Money, locale: string): string {
  const n = m.amountMinor.replace(/\B(?=(\d{3})+(?!\d))/g, locale.startsWith('fr') ? ' ' : ',');
  return `${n} ${m.currency === 'XAF' || m.currency === 'XOF' ? 'FCFA' : m.currency}`;
}
