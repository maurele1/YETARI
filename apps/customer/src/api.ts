import AsyncStorage from '@react-native-async-storage/async-storage';
import { createLiveClient, newIdempotencyKey, type Schemas } from '@yetari/api-client';
import type { DraftStorage } from '@yetari/ui/native';
import { apiUrl, auth } from './account';

export type StoreSummary = Schemas['StoreSummary'];
export type StoreDetail = Schemas['StoreDetail'];
export type Product = Schemas['Product'];
export type Variant = Schemas['Variant'];
export type Category = Schemas['StoreCategory'];
export type Address = Schemas['Address'];
export type AddressInput = Schemas['AddressInput'];
export type AddressCheck = Schemas['AddressCheck'];
export type Quote = Schemas['Quote'];
export type QuoteRequest = Schemas['QuoteRequest'];
export type Order = Schemas['Order'];
export type Tracking = Schemas['Tracking'];
export type HandoverCode = Schemas['HandoverCode'];
export type SearchResult = Schemas['SearchResult'];
export type Reorder = Schemas['Reorder'];
export type ChangeRequest = Schemas['ChangeRequest'];
export type CancellationPreview = Schemas['CancellationPreview'];

const qs = (p: Record<string, string | number | undefined | null>) => {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(p)) if (v !== undefined && v !== null && v !== '') q.set(k, String(v));
  return q.toString();
};

/** Customer calls; prices, fees and totals always come from the API (§2A.4). */
export const api = {
  categories: () => auth.request<Category[]>('GET', '/v1/catalogue/categories'),
  stores: (p: { city: string; category?: string; fulfilment?: 'DELIVERY' | 'PICKUP'; cursor?: string | null }) =>
    auth.request<{ items: StoreSummary[]; nextCursor: string | null }>('GET', `/v1/catalogue/stores?${qs({ ...p, limit: 20 })}`),
  store: (id: string) => auth.request<StoreDetail>('GET', `/v1/catalogue/stores/${id}`),
  products: (storeId: string, p: { q?: string; category?: string; inStock?: boolean; sort?: string; cursor?: number | null }) =>
    auth.request<Schemas['ProductList']>('GET', `/v1/catalogue/stores/${storeId}/products?${qs({ q: p.q, category: p.category, inStock: p.inStock ? 'true' : undefined, sort: p.sort, cursor: p.cursor, limit: 20 })}`),
  product: (id: string) => auth.request<Product>('GET', `/v1/catalogue/products/${id}`),
  search: (city: string, q: string) => auth.request<SearchResult>('GET', `/v1/catalogue/search?${qs({ city, q })}`),
  favourites: (city: string) => auth.request<StoreSummary[]>('GET', `/v1/me/favourites?${qs({ city })}`),
  setFavourite: (storeId: string, on: boolean) => auth.request<unknown>(on ? 'PUT' : 'DELETE', `/v1/me/favourites/${storeId}`),
  addresses: () => auth.request<Address[]>('GET', '/v1/me/addresses'),
  saveAddress: (a: AddressInput) => auth.request<Address>('POST', '/v1/me/addresses', a),
  checkAddress: (location: { lat: number; lng: number }, accuracyMeters: number | null) => auth.request<AddressCheck>('POST', '/v1/addresses/check', { location, accuracyMeters }),
  quote: (r: QuoteRequest) => auth.request<Quote>('POST', '/v1/quotes', r),
  /** The key is kept with the draft and reused on every retry of the same attempt (§6). */
  order: (quoteId: string, key: string) => auth.request<Order>('POST', '/v1/orders', { quoteId }, { headers: { 'Idempotency-Key': key } }),
  orders: (cursor?: string | null) => auth.request<{ items: Order[]; nextCursor: string | null }>('GET', `/v1/orders?${qs({ cursor, limit: 20 })}`),
  get: (id: string) => auth.request<Order>('GET', `/v1/orders/${id}`),
  tracking: (id: string) => auth.request<Tracking>('GET', `/v1/orders/${id}/tracking`),
  handoverCode: (id: string) => auth.request<HandoverCode>('GET', `/v1/orders/${id}/handover-code`),
  cancel: (o: Order, reason?: string) => auth.request<Order>('POST', `/v1/orders/${o.id}/transitions`, { machine: 'FULFILMENT', to: 'CANCELLED', as: 'CUSTOMER', reason, version: o.version }),
  /** What cancelling now would cost, from the server's policy (§16.26); shown before confirming. */
  cancellationPreview: (id: string) => auth.request<CancellationPreview>('GET', `/v1/orders/${id}/cancellation`),
  /** No rider found: keep waiting or cancel for free (§16.27). */
  noRider: (id: string, choice: 'WAIT' | 'CANCEL') => auth.request<Order>('POST', `/v1/orders/${id}/no-rider`, { choice }),
  answer: (orderId: string, crId: string, choice: 'SUBSTITUTE' | 'REMOVE' | 'CANCEL') => auth.request<Order>('POST', `/v1/orders/${orderId}/change-requests/${crId}/answer`, { choice }),
  reorder: (id: string) => auth.request<Reorder>('GET', `/v1/orders/${id}/reorder`),
  parcelOptions: (country: string) => auth.request<Schemas['ParcelOptions']>('GET', `/v1/parcels/options?${qs({ country })}`),
  /** The number to dial comes from the server while the order is active; each request is logged (§16.6). */
  call: (orderId: string, to: 'PICKUP' | 'RIDER') => auth.request<Schemas['CallResult']>('POST', `/v1/orders/${orderId}/call`, { to, as: 'CUSTOMER' }),
  shareLocation: (orderId: string, p: Schemas['LiveLocationInput']) => auth.request<unknown>('PUT', `/v1/orders/${orderId}/live-location`, p),
  stopSharing: (orderId: string) => auth.request<unknown>('DELETE', `/v1/orders/${orderId}/live-location`),
  /** Development builds only: the API refuses it elsewhere (payments arrive in Phase 2). */
  devPay: (id: string) => auth.request<Order>('POST', `/v1/dev/orders/${id}/pay`),
};

export { newIdempotencyKey };

/** Drafts (cart, parcel form, new address) survive restarts and crashes (§12). */
export const drafts: DraftStorage = AsyncStorage;

/** Live hints for the orders the customer follows. */
export const live = createLiveClient({ baseUrl: apiUrl, token: () => auth.accessToken() });

export const name = (n: { fr: string; en: string }, locale: string) => (locale.startsWith('en') ? n.en : n.fr) || n.fr;

/** Map tiles (MapsProvider choice pending, §16.22); OpenStreetMap until a provider is chosen. */
export const mapTiles = process.env.EXPO_PUBLIC_MAP_TILE_URL ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const mapAttribution = process.env.EXPO_PUBLIC_MAP_ATTRIBUTION ?? '© OpenStreetMap';
