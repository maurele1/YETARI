import { useEffect, useState } from 'react';
import * as Location from 'expo-location';
import { api } from './api';

const INTERVAL_MS = 10_000; // not-a-rule: how often the phone takes a fix while sharing
const DISTANCE_M = 15; // not-a-rule: minimum movement between two fixes

export type ShareState = 'off' | 'starting' | 'on' | 'denied';

/**
 * While `on`, sends the customer's live position to the order so the rider
 * can find them (§16.23). Only while this screen is open; the server stops
 * sharing by itself when the order ends.
 */
export function useShareLocation(orderId: string, on: boolean): ShareState {
  const [state, setState] = useState<ShareState>('off');
  useEffect(() => {
    if (!on) {
      setState('off');
      return;
    }
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;
    setState('starting');
    void (async () => {
      const perm = await Location.requestForegroundPermissionsAsync().catch(() => null);
      if (cancelled) return;
      if (!perm?.granted) return setState('denied');
      sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: INTERVAL_MS, distanceInterval: DISTANCE_M }, (pos) => {
        setState('on');
        void api
          .shareLocation(orderId, {
            lat: pos.coords.latitude,
            lng: pos.coords.longitude,
            accuracyMeters: pos.coords.accuracy == null ? null : Math.round(pos.coords.accuracy),
            at: new Date(pos.timestamp).toISOString(),
          })
          .catch(() => undefined);
      });
      if (cancelled) sub.remove();
    })();
    return () => {
      cancelled = true;
      sub?.remove();
    };
  }, [orderId, on]);
  return state;
}
