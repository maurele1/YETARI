import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import Constants from 'expo-constants';
import { Button, Card, Chip, Screen, SettingsScreen, Text, spacing, useAccount } from '@yetari/ui/native';
import { useDataSaver } from '../src/dataSaver';
import { usePlace } from '../src/place';
import { Tabs } from '../src/Tabs';

/** Settings (§2C.1 common + §2C.2 customer items available in step 1.6). */
export default function Settings() {
  const { t } = useAccount();
  const saver = useDataSaver();
  const { place } = usePlace();
  return (
    <Screen title={t('common.settings')} scroll={false} nav={<Tabs active="settings" />}>
      <SettingsScreen
        about={{ version: Constants.expoConfig?.version ?? '—', place: place?.label }}
        sections={
          <>
            <Card style={styles.card}>
              <Text variant="title">{t('customer.settings.addresses')}</Text>
              <Text tone="secondary">{place ? t('customer.place.to', { place: place.label }) : t('customer.place.none')}</Text>
              <Button variant="secondary" label={t('customer.settings.manageAddresses')} onPress={() => router.push('/address')} />
            </Card>
            <Card style={styles.card}>
              <Text variant="title">{t('customer.settings.display')}</Text>
              <View style={styles.row}>
                <Chip label={saver.on ? t('customer.settings.dataSaverOn') : t('customer.settings.dataSaverOff')} selected={saver.on} onPress={() => saver.set(!saver.on)} />
              </View>
              <Text variant="bodySmall" tone="secondary">
                {t('customer.settings.dataSaverHelp')}
              </Text>
            </Card>
          </>
        }
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[3] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
});
