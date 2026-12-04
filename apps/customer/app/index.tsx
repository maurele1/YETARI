import { ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Card, Header, StatusBadge, Text, colors, spacing } from '@yetari/ui/native';
import { useApiHealth } from '../src/useApiHealth';
import { t } from '../src/i18n';

export default function Home() {
  const health = useApiHealth();
  const badge =
    health === 'checking'
      ? { kind: 'pending' as const, label: t('health.checking') }
      : health === 'up'
        ? { kind: 'success' as const, label: t('health.ok') }
        : { kind: 'error' as const, label: t('health.down') };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <Header title={t('customer.greeting')} subtitle={t('customer.tagline')} />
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
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
});
