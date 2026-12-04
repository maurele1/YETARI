import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { appGate, createApiClient, type AppGate, type SwitchesSnapshot } from '@yetari/api-client';
import { locale } from './i18n';

const api = createApiClient({
  baseUrl: process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000',
  timeoutMs: 5000,
});
// Pilot country until the user's place is known (city/zone come with addresses, step 1.5).
const country = process.env.EXPO_PUBLIC_COUNTRY ?? 'CM';

/**
 * Server-driven switches (§16.52): reloaded on start and whenever the app
 * comes back to the foreground, so ops can switch the app off or announce
 * maintenance without an app update.
 */
export function useAppGate(): {
  gate: AppGate;
  snapshot: SwitchesSnapshot | null;
  reload: () => void;
} {
  const [snapshot, setSnapshot] = useState<SwitchesSnapshot | null>(null);
  const reload = useCallback(() => {
    api
      .getSwitches({ country })
      .then(setSnapshot)
      .catch(() => undefined); // keep the last snapshot on a weak network
  }, []);
  useEffect(() => {
    reload();
    const sub = AppState.addEventListener('change', (s) => s === 'active' && reload());
    return () => sub.remove();
  }, [reload]);
  return { gate: appGate(snapshot, 'customer', locale), snapshot, reload };
}
