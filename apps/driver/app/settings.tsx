import { StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Header, SettingsScreen, colors, useAccount } from '@yetari/ui/native';

export default function Settings() {
  const { t } = useAccount();
  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <Header title={t('common.settings')}>
        <Button variant="text" label={t('common.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={styles.back} />
      </Header>
      <SettingsScreen />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.brand.navy },
  back: { alignSelf: 'flex-start', backgroundColor: colors.surface.card },
});
