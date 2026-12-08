import { Platform } from 'react-native';
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { queueLocation } from './rider';

export const LOCATION_TASK = 'yetari-rider-location';
export const MIN_INTERVAL_MS = 15_000; // not-a-rule: sampling floor to spare battery and data; freshness rules live on the server
export const MIN_DISTANCE_M = 25; // not-a-rule: sampling floor

/**
 * Positions keep flowing while the rider is online with the phone locked or
 * another app (navigation) in front (§12.3). Android shows a permanent
 * notification while this runs, and it stops as soon as the rider goes
 * offline. Must be defined when the app's JavaScript loads (imported by the
 * root layout).
 */
if (Platform.OS !== 'web') {
  TaskManager.defineTask<{ locations: Location.LocationObject[] }>(LOCATION_TASK, async ({ data, error }) => {
    if (error || !data) return;
    for (const pos of data.locations) {
      await queueLocation({
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
        accuracyMeters: pos.coords.accuracy == null ? null : Math.round(pos.coords.accuracy),
        at: new Date(pos.timestamp).toISOString(),
      });
    }
  });
}

/** Starts background updates if the rider allowed "all the time"; false = only while the app is open. */
export async function startBackground(notice: { title: string; body: string }): Promise<boolean> {
  if (Platform.OS === 'web') return false;
  const bg = await Location.requestBackgroundPermissionsAsync().catch(() => null);
  if (!bg?.granted) return false;
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false)) return true;
  await Location.startLocationUpdatesAsync(LOCATION_TASK, {
    accuracy: Location.Accuracy.High,
    timeInterval: MIN_INTERVAL_MS,
    distanceInterval: MIN_DISTANCE_M,
    pausesUpdatesAutomatically: false,
    showsBackgroundLocationIndicator: true,
    foregroundService: { notificationTitle: notice.title, notificationBody: notice.body, killServiceOnDestroy: false },
  });
  return true;
}

export async function stopBackground(): Promise<void> {
  if (Platform.OS === 'web') return;
  if (await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK).catch(() => false)) await Location.stopLocationUpdatesAsync(LOCATION_TASK);
}
