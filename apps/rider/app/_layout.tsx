import { useEffect } from 'react';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { MaintenanceScreen, colors, interFonts } from '@yetari/ui/native';
import { locale, t } from '../src/i18n';
import { useAppGate } from '../src/useAppGate';

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  // Inter ships inside the app bundle — no network needed (§2B.2).
  const [loaded, error] = useFonts(interFonts);
  const { gate, reload } = useAppGate();

  useEffect(() => {
    if (loaded || error) void SplashScreen.hideAsync();
  }, [loaded, error]);

  if (!loaded && !error) return null;

  return (
    <>
      <StatusBar style="light" />
      {gate.kind === 'open' ? (
        <Stack
          screenOptions={{
            headerShown: false,
            contentStyle: { backgroundColor: colors.surface.background },
          }}
        />
      ) : (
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
      )}
    </>
  );
}
