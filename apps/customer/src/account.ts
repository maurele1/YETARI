import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { createAuthClient, type KeyValueStore } from '@yetari/api-client';

/**
 * Session storage: the phone's secure storage (Android Keystore / iOS
 * Keychain). The web build has no secure storage, so it uses the browser's
 * storage for the session (light web ordering only).
 */
export const store: KeyValueStore =
  Platform.OS === 'web'
    ? {
        get: async (k) => globalThis.localStorage?.getItem(k) ?? null,
        set: async (k, v) => globalThis.localStorage?.setItem(k, v),
        remove: async (k) => globalThis.localStorage?.removeItem(k),
      }
    : {
        get: (k) => SecureStore.getItemAsync(k),
        set: (k, v) => SecureStore.setItemAsync(k, v),
        remove: (k) => SecureStore.deleteItemAsync(k),
      };

export const apiUrl = process.env.EXPO_PUBLIC_API_URL ?? 'http://localhost:4000';
// Pilot country until the person's place is known (addresses arrive in step 1.5).
export const country = process.env.EXPO_PUBLIC_COUNTRY ?? 'CM';

export const auth = createAuthClient({ baseUrl: apiUrl, app: 'customer', store });
