import { StyleSheet } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import { Button, Card, Screen, SettingsScreen, Text, spacing, useAccount } from '@yetari/ui/native';
import { useChime } from '../src/useChime';

/** Settings (§2C.1 common + §2C.5 items available in step 1.6). */
export default function Settings() {
  const { t } = useAccount();
  const chime = useChime();
  return (
    <Screen title={t('common.settings')} back={{ label: t('common.back'), onPress: () => (router.canGoBack() ? router.back() : router.replace('/')) }} scroll={false}>
      <SettingsScreen
        about={{ version: Constants.expoConfig?.version ?? '—' }}
        sections={
          <Card style={styles.card}>
            <Text variant="title">{t('partner.settings.alerts')}</Text>
            <Text tone="secondary">{t('partner.settings.alertsHelp')}</Text>
            <Button variant="secondary" label={t('partner.settings.testSound')} onPress={chime} />
          </Card>
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({ card: { gap: spacing[3] } });
