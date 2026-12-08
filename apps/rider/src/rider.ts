import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Platform } from 'react-native';
import { createLiveClient, type Schemas } from '@yetari/api-client';
import { apiUrl, auth } from './account';

export type RiderStatus = Schemas['RiderStatus'];
export type RiderJob = Schemas['RiderJob'];
export type RiderOffer = Schemas['RiderOffer'];
export type HandoverResult = Schemas['HandoverResult'];
type Point = Schemas['RiderLocationsInput']['points'][number];

/** Delivery riders only (§17.0); the API checks the RIDER membership on every call. */
export const rider = {
  status: () => auth.request<RiderStatus>('GET', '/v1/rider/status'),
  setAvailability: (availability: 'ONLINE' | 'OFFLINE') => auth.request<RiderStatus>('PUT', '/v1/rider/availability', { availability }),
  sendLocations: (points: Point[]) => auth.request<unknown>('POST', '/v1/rider/locations', { points }),
  accept: (offerId: string) => auth.request<RiderJob>('POST', `/v1/rider/offers/${offerId}/accept`),
  reject: (offerId: string) => auth.request<unknown>('POST', `/v1/rider/offers/${offerId}/reject`),
  job: (orderId: string) => auth.request<RiderJob>('GET', `/v1/rider/jobs/${orderId}`),
  pickup: (j: RiderJob) => auth.request<RiderJob>('POST', `/v1/rider/jobs/${j.orderId}/pickup`, { version: j.version }),
  deliver: (orderId: string, code: string) => auth.request<HandoverResult>('POST', `/v1/rider/jobs/${orderId}/deliver`, { code }),
  fail: (orderId: string, reason: string) => auth.request<RiderJob>('POST', `/v1/rider/jobs/${orderId}/fail`, { reason }),
  cashCollected: (orderId: string) => auth.request<RiderJob>('POST', `/v1/rider/jobs/${orderId}/cash-collected`),
  /** The compressed photo is sent as is (image/jpeg body). */
  proofPhoto: async (orderId: string, uri: string) => {
    const blob = await (await fetch(uri)).blob();
    return auth.request<RiderJob>('POST', `/v1/rider/jobs/${orderId}/proof-photo`, blob, { contentType: 'image/jpeg' });
  },
};

export const live = createLiveClient({ baseUrl: apiUrl, token: () => auth.accessToken() });

const QUEUE = 'yetari.rider.locationQueue';
const MAX_QUEUED = 500; // not-a-rule: API batch limit (RiderLocationsInput.points max)

/**
 * Positions are queued on the phone with the time they were taken and sent
 * in batches; on a weak network nothing is lost, and the server keeps only
 * the newest fix (§12.3).
 */
export async function queueLocation(p: Point): Promise<void> {
  let queue: Point[] = [];
  try {
    queue = JSON.parse((await AsyncStorage.getItem(QUEUE)) ?? '[]') as Point[];
  } catch {
    queue = [];
  }
  queue.push(p);
  queue = queue.slice(-MAX_QUEUED);
  try {
    await rider.sendLocations(queue);
    await AsyncStorage.removeItem(QUEUE);
  } catch {
    await AsyncStorage.setItem(QUEUE, JSON.stringify(queue)).catch(() => undefined);
  }
}

/** Opens the phone's maps app on the pin (no map inside the app, §12: small bundle). */
export function navigateTo(loc: { lat: number; lng: number }, label: string) {
  const q = `${loc.lat},${loc.lng}`;
  const url = Platform.OS === 'android' ? `geo:${q}?q=${q}(${encodeURIComponent(label)})` : `https://www.google.com/maps/search/?api=1&query=${q}`;
  void Linking.openURL(url);
}

export function call(phone: string) {
  void Linking.openURL(`tel:${phone.replace(/[^\d+]/g, '')}`);
}

export const name = (n: { fr: string; en: string }, locale: string) => (locale.startsWith('en') ? n.en : n.fr) || n.fr;
