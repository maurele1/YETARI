import { useEffect } from 'react';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { AccountGate, AccountProvider, LiveProvider, MaintenanceScreen, colors, interFonts, useAccount } from '@yetari/ui/native';
import { live } from '../src/api';
import { CartProvider } from '../src/cart';
import { DataSaverProvider } from '../src/dataSaver';
import { PlaceProvider } from '../src/place';
import { auth, country, store } from '../src/account';
import { deviceLocales } from '../src/i18n';
import { useAppGate } from '../src/useAppGate';

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  // Inter ships inside the app bundle — no network needed (§2B.2).
  const [loaded, error] = useFonts(interFonts);

  useEffect(() => {
    if (loaded || error) void SplashScreen.hideAsync();
  }, [loaded, error]);

  if (!loaded && !error) return null;

  return (
    <AccountProvider auth={auth} store={store} deviceLocales={deviceLocales} country={country}>
      <StatusBar style="light" />
      <Gated />
    </AccountProvider>
  );
}

/** Maintenance/switches first (§16.52), then language, sign-in and terms, then the app. */
function Gated() {
  const { t, locale } = useAccount();
  const { gate, reload } = useAppGate(locale);
  if (gate.kind !== 'open') {
    return (
      <MaintenanceScreen
        kind={gate.kind}
        title={gate.kind === 'maintenance' ? t('app.maintenance.title') : t('app.unavailable')}
        message={gate.kind === 'maintenance' ? gate.message : undefined}
        until={
          gate.kind === 'maintenance' && gate.expectedEndAt
            ? `${t('app.maintenance.until')} ${new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(gate.expectedEndAt))}`
            : undefined
        }
        retryLabel={t('common.retry')}
        onRetry={reload}
      />
    );
  }
  return (
    <AccountGate title={t('customer.greeting')} subtitle={t('customer.tagline')}>
      <LiveProvider client={live}>
        <DataSaverProvider>
        <PlaceProvider>
          <CartProvider>
            <Stack
              screenOptions={{
                headerShown: false,
                contentStyle: { backgroundColor: colors.surface.background },
              }}
            />
          </CartProvider>
        </PlaceProvider>
        </DataSaverProvider>
      </LiveProvider>
    </AccountGate>
  );
}
