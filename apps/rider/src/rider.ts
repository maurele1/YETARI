import AsyncStorage from '@react-native-async-storage/async-storage';
import { Linking, Platform } from 'react-native';
import { createLiveClient, type Schemas } from '@yetari/api-client';
import { apiUrl, auth } from './account';

/** Coded failure reasons (§16.26): they decide who pays. */
export const FAIL_REASONS = ['RECIPIENT_UNREACHABLE', 'REFUSED_AT_DOOR', 'WRONG_ADDRESS', 'INCIDENT', 'OTHER'] as const; // not-a-rule: the API's vocabulary
export type FailReason = (typeof FAIL_REASONS)[number];

export type RiderStatus = Schemas['RiderStatus'];
export type RiderJob = Schemas['RiderJob'];
export type RiderOffer = Schemas['RiderOffer'];
export type HandoverResult = Schemas['HandoverResult'];
export type JobStop = Schemas['JobStop'];
type CallResult = Schemas['CallResult'];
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
  fail: (orderId: string, reason: string, reasonCode: FailReason) => auth.request<RiderJob>('POST', `/v1/rider/jobs/${orderId}/fail`, { reason, reasonCode }),
  /** Report a problem from the job screen (§16.27); an unreachable recipient starts the wait at the door. */
  report: (orderId: string, kind: 'RECIPIENT_UNREACHABLE' | 'WRONG_ADDRESS' | 'RIDER_INCIDENT', note?: string) => auth.request<unknown>('POST', `/v1/rider/jobs/${orderId}/issues`, { kind, note: note ?? null }),
  cashCollected: (orderId: string) => auth.request<RiderJob>('POST', `/v1/rider/jobs/${orderId}/cash-collected`),
  /** Asks the server for the number to dial; it is only given while the job is active, and the request is logged (§16.6). */
  call: async (orderId: string, to: 'PICKUP' | 'DROPOFF') => {
    const r = await auth.request<CallResult>('POST', `/v1/orders/${orderId}/call`, { to, as: 'RIDER' });
    await Linking.openURL(`tel:${r.dial.replace(/[^\d+]/g, '')}`);
  },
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

/** Opens the phone's maps app (Google Maps or Waze, the rider's choice) on the pin (§16.23). */
export function navigateTo(loc: { lat: number; lng: number }, label: string) {
  const q = `${loc.lat},${loc.lng}`;
  const url = Platform.OS === 'android' ? `geo:${q}?q=${q}(${encodeURIComponent(label)})` : `https://www.google.com/maps/search/?api=1&query=${q}`;
  void Linking.openURL(url);
}

/** Map tiles (MapsProvider choice pending, §16.22); OpenStreetMap until a provider is chosen. */
export const mapTiles = process.env.EXPO_PUBLIC_MAP_TILE_URL ?? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png';
export const mapAttribution = process.env.EXPO_PUBLIC_MAP_ATTRIBUTION ?? '© OpenStreetMap';

export const name = (n: { fr: string; en: string }, locale: string) => (locale.startsWith('en') ? n.en : n.fr) || n.fr;
