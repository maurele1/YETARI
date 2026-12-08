import { useEffect, useState } from 'react';
import * as Location from 'expo-location';
import { useAccount } from '@yetari/ui/native';
import { MIN_DISTANCE_M, MIN_INTERVAL_MS, startBackground, stopBackground } from './backgroundLocation';
import { queueLocation } from './rider';

export type SenderState = 'off' | 'denied' | 'foreground' | 'background';

/**
 * While the rider is online, send positions (§12.3): in the background with
 * a visible notification when the rider allows it, otherwise while the app is
 * open. Going offline stops everything.
 */
export function useLocationSender(enabled: boolean): SenderState {
  const { t } = useAccount();
  const [state, setState] = useState<SenderState>('off');
  useEffect(() => {
    let sub: Location.LocationSubscription | null = null;
    let cancelled = false;
    if (!enabled) {
      setState('off');
      void stopBackground();
      return;
    }
    void (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (cancelled) return;
      if (!perm.granted) return setState('denied');
      if (await startBackground({ title: t('rider.location.serviceTitle'), body: t('rider.location.serviceBody') }).catch(() => false)) {
        if (!cancelled) setState('background');
        return;
      }
      setState('foreground');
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
  }, [enabled, t]);
  return state;
}
