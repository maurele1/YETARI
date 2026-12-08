import { useEffect, useState } from 'react';
import * as Location from 'expo-location';
import { queueLocation } from './rider';

const MIN_INTERVAL_MS = 15_000; // not-a-rule: sampling floor to spare battery and data; freshness rules live on the server
const MIN_DISTANCE_M = 25; // not-a-rule: sampling floor

/**
 * While the rider is online and the app is open, send positions (foreground
 * only in step 1.6; background tracking comes with the rider app hardening).
 */
export function useLocationSender(enabled: boolean): 'off' | 'denied' | 'on' {
  const [state, setState] = useState<'off' | 'denied' | 'on'>('off');
  useEffect(() => {
    if (!enabled) {
      setState('off');
      return;
    }
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;
    void (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;
      if (!perm.granted) return setState('denied');
      setState('on');
      sub = await Location.watchPositionAsync({ accuracy: Location.Accuracy.High, timeInterval: MIN_INTERVAL_MS, distanceInterval: MIN_DISTANCE_M }, (pos) => {
        void queueLocation({
          lat: pos.coords.latitude,
          lng: pos.coords.longitude,
          accuracyMeters: pos.coords.accuracy == null ? null : Math.round(pos.coords.accuracy),
          at: new Date(pos.timestamp).toISOString(),
        });
      });
      if (cancelled) sub.remove();
    })();
    return () => {
      cancelled = true;
      sub?.remove();
    };
  }, [enabled]);
  return state;
}
