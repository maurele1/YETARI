import { useCallback, useEffect, useState } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router } from 'expo-router';
import { Button, Card, Header, StatusBadge, Text, colors, errorText, spacing, useAccount } from '@yetari/ui/native';
import { catalogue, type MyMerchant } from '../src/catalogue';

/** My stores; tap one for the quick stock and price list (§16.15). */
export default function Home() {
  const { t } = useAccount();
  const [merchants, setMerchants] = useState<MyMerchant[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setMerchants(await catalogue.merchants());
      setError(null);
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setLoading(false);
    }
  }, [t]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <Header title={t('partner.title')} subtitle={t('partner.tagline')}>
        <Button variant="secondary" label={t('common.settings')} onPress={() => router.push('/settings')} style={styles.settings} />
      </Header>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={loading} onRefresh={load} />}>
        {error ? (
          <Card style={styles.card}>
            <Text tone="error" accessibilityRole="alert">
              {error}
            </Text>
            <Button variant="secondary" label={t('common.retry')} onPress={load} />
          </Card>
        ) : null}
        {merchants && merchants.length === 0 ? <Text tone="secondary">{t('partner.portal.noStore')}</Text> : null}
        {merchants?.map((m) => (
          <Card key={m.id} style={styles.card}>
            <Text variant="title">{m.displayName}</Text>
            {m.stores.map((s) => (
              <View key={s.id} style={styles.store}>
                <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/orders/[storeId]', params: { storeId: s.id, name: s.name } })} style={styles.row}>
                  <Text weight="semibold">{s.name}</Text>
                  <StatusBadge kind={s.status === 'OPEN' ? 'success' : s.status === 'CLOSED' ? 'error' : 'pending'} label={t(`partner.status.${s.status}` as Parameters<typeof t>[0])} />
                </Pressable>
                <View style={styles.actions}>
                  <Button variant="secondary" label={t('partner.orders.title')} onPress={() => router.push({ pathname: '/orders/[storeId]', params: { storeId: s.id, name: s.name } })} style={styles.flex} />
                  <Button variant="secondary" label={t('partner.app.stock')} onPress={() => router.push({ pathname: '/store/[id]', params: { id: s.id, name: s.name } })} style={styles.flex} />
                </View>
              </View>
            ))}
          </Card>
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.brand.navy },
  content: { flexGrow: 1, padding: spacing[4], gap: spacing[4], backgroundColor: colors.surface.background },
  card: { gap: spacing[3] },
  settings: { alignSelf: 'flex-start', backgroundColor: colors.surface.card, marginTop: spacing[2] },
  store: { gap: spacing[2] },
  actions: { flexDirection: 'row', gap: spacing[2] },
  flex: { flex: 1 },
  row: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 48, borderTopWidth: 1, borderTopColor: colors.border.subtle, paddingTop: spacing[2] },
});
