import { useEffect, useState } from 'react';
import { Linking, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import * as Location from 'expo-location';
import { Button, Card, Screen, SettingsScreen, StatusBadge, Text, spacing, useAccount } from '@yetari/ui/native';

/** Settings (§2C.1 common + §2C.3 items available in step 1.6). */
export default function Settings() {
  const { t } = useAccount();
  const [granted, setGranted] = useState<boolean | null>(null);
  useEffect(() => {
    void Location.getForegroundPermissionsAsync().then((p) => setGranted(p.granted), () => setGranted(false));
  }, []);
  return (
    <Screen title={t('common.settings')} back={{ label: t('common.back'), onPress: () => (router.canGoBack() ? router.back() : router.replace('/')) }} scroll={false}>
      <SettingsScreen
        about={{ version: Constants.expoConfig?.version ?? '—' }}
        sections={
          <Card style={styles.card}>
            <Text variant="title">{t('rider.settings.location')}</Text>
            {granted === null ? null : <StatusBadge kind={granted ? 'success' : 'error'} label={granted ? t('rider.settings.locationOn') : t('rider.settings.locationOff')} />}
            <Text tone="secondary">{t('rider.settings.locationHelp')}</Text>
            <Button variant="secondary" label={t('rider.settings.openPhoneSettings')} onPress={() => void Linking.openSettings()} />
          </Card>
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ card: { gap: spacing[3] } });
