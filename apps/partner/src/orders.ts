import { Linking } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { createLiveClient, type Schemas } from '@yetari/api-client';
import type { DraftStorage } from '@yetari/ui/native';
import { apiUrl, auth } from './account';

export type Order = Schemas['Order'];
export type StoreStatus = Schemas['StoreStatusInput']['status'];

/** Merchant order work (§5.2, §16.15); the API checks the store permission on every call. */
export const orders = {
  list: (storeId: string, cursor?: string | null) => auth.request<{ items: Order[]; nextCursor: string | null }>('GET', `/v1/partner/stores/${storeId}/orders?limit=30${cursor ? `&cursor=${cursor}` : ''}`),
  get: (id: string) => auth.request<Order>('GET', `/v1/orders/${id}`),
  store: (id: string) => auth.request<Schemas['StoreDetail']>('GET', `/v1/partner/stores/${id}`),
  setStatus: (id: string, status: StoreStatus, busyExtraMinutes?: number) => auth.request<Schemas['StoreStatusResult']>('POST', `/v1/partner/stores/${id}/status`, { status, busyExtraMinutes, reason: null }),
  move: (o: Order, to: string, extra: { reason?: string; reasonCode?: string; prepMinutes?: number } = {}) =>
    auth.request<Order>('POST', `/v1/orders/${o.id}/transitions`, { machine: 'FULFILMENT', to, as: 'MERCHANT', version: o.version, ...extra }),
  /** Goods of a failed delivery are back in the store (§16.27): tracked stock returns. */
  returnReceived: (orderId: string) => auth.request<{ orderId: string; unitsReturned: number }>('POST', `/v1/orders/${orderId}/return-received`),
  /** Cash paid at the counter (pickup, §7.9). */
  cashReceived: (o: Order) => auth.request<Order>('POST', `/v1/orders/${o.id}/transitions`, { machine: 'PAYMENT', to: 'SUCCEEDED', as: 'MERCHANT', version: o.version }),
  missing: (orderId: string, orderItemId: string, substitute: { variantId: string; quantity: number } | null, note?: string) =>
    auth.request<Schemas['ChangeRequest']>('POST', `/v1/orders/${orderId}/missing-items`, { orderItemId, substitute, note: note || null }),
  handover: (orderId: string, code: string) => auth.request<Schemas['HandoverResult']>('POST', `/v1/orders/${orderId}/handover`, { code, as: 'MERCHANT' }),
  /** The number comes from the server while the order is active; each request is logged (§16.6). */
  call: async (orderId: string, to: 'CUSTOMER' | 'RIDER') => {
    const r = await auth.request<Schemas['CallResult']>('POST', `/v1/orders/${orderId}/call`, { to, as: 'MERCHANT' });
    await Linking.openURL(`tel:${r.dial.replace(/[^\d+]/g, '')}`);
  },
  ageCheck: (orderId: string, result: 'PASSED' | 'REFUSED') => auth.request<Order>('POST', `/v1/orders/${orderId}/age-check`, { result, as: 'MERCHANT' }),
};

export const drafts: DraftStorage = AsyncStorage;
export const live = createLiveClient({ baseUrl: apiUrl, token: () => auth.accessToken() });
export const name = (n: { fr: string; en: string }, locale: string) => (locale.startsWith('en') ? n.en : n.fr) || n.fr;

/** Which board column an order belongs to. */
export type Column = 'new' | 'active' | 'ready' | 'done';
export function column(o: Order): Column {
  if (o.fulfilmentStatus === 'PLACED') return 'new';
  if (o.fulfilmentStatus === 'MERCHANT_ACCEPTED' || o.fulfilmentStatus === 'PREPARING') return 'active';
  if (o.fulfilmentStatus === 'READY_FOR_PICKUP') return 'ready';
  return 'done';
}
