import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Button, Card, Header, StatusBadge, Text, colors, spacing, useAccount } from '@yetari/ui/native';
import { useApiHealth } from '../src/useApiHealth';

export default function Home() {
  const { t } = useAccount();
  const health = useApiHealth();
  const badge =
    health === 'checking'
      ? { kind: 'pending' as const, label: t('health.checking') }
      : health === 'up'
        ? { kind: 'success' as const, label: t('health.ok') }
        : { kind: 'error' as const, label: t('health.down') };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <Header title={t('customer.greeting')} subtitle={t('customer.tagline')}>
        <Button variant="secondary" label={t('common.settings')} onPress={() => router.push('/settings')} style={styles.settings} />
      </Header>
      <ScrollView contentContainerStyle={styles.content}>
        <Card style={styles.card}>
          <Text variant="title">{t('health.title')}</Text>
          <View style={styles.row}>
            <Text tone="secondary">{t('health.api')}</Text>
            <StatusBadge kind={badge.kind} label={badge.label} />
          </View>
        </Card>
        <Button label={t('customer.order')} size="default" onPress={() => undefined} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.brand.navy },
  content: {
    flexGrow: 1,
    padding: spacing[4],
    gap: spacing[4],
    backgroundColor: colors.surface.background,
  },
  card: { gap: spacing[3] },
  settings: { alignSelf: 'flex-start', backgroundColor: colors.surface.card, marginTop: spacing[2] },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
