import { useEffect } from 'react';
import { Stack } from 'expo-router';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import { useFonts } from 'expo-font';
import { colors, interFonts } from '@yetari/ui/native';

void SplashScreen.preventAutoHideAsync();

export default function RootLayout() {
  // Inter ships inside the app bundle — no network needed (§2B.2).
  const [loaded, error] = useFonts(interFonts);

  useEffect(() => {
    if (loaded || error) void SplashScreen.hideAsync();
  }, [loaded, error]);

  if (!loaded && !error) return null;

  return (
    <>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerShown: false,
          contentStyle: { backgroundColor: colors.surface.background },
        }}
      />
    </>
  );
}
