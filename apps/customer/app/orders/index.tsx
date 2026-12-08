import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { Card, EmptyNotice, ErrorNotice, Screen, StatusBadge, Text, colors, errorText, formatDateTime, formatMoney, screenStyles, spacing, useAccount } from '@yetari/ui/native';
import { api, type Order } from '../../src/api';
import { statusKind } from '../../src/status';
import { Tabs } from '../../src/Tabs';

/** My orders, newest first, paged. */
export default function Orders() {
  const { t, locale } = useAccount();
  const [items, setItems] = useState<Order[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const load = useCallback(async (from: string | null) => {
    setLoading(true);
    try {
      const page = await api.orders(from);
      setItems((prev) => (from ? [...prev, ...page.items] : page.items));
      setCursor(page.nextCursor);
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void load(null);
  }, [load]);

  return (
    <Screen title={t('common.orders')} scroll={false} nav={<Tabs active="orders" />}>
      <FlatList
        data={items}
        keyExtractor={(o) => o.id}
        contentContainerStyle={styles.list}
        refreshing={loading && !cursor}
        onRefresh={() => void load(null)}
        onEndReachedThreshold={0.5}
        onEndReached={() => cursor && !loading && void load(cursor)}
        ListHeaderComponent={error ? <ErrorNotice message={errorText(t, error)} retryLabel={t('common.retry')} onRetry={() => void load(null)} /> : undefined}
        ListEmptyComponent={loading ? undefined : <EmptyNotice message={t('customer.orders.none')} />}
        ListFooterComponent={loading && cursor ? <ActivityIndicator color={colors.brand.navy} /> : undefined}
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/orders/[id]', params: { id: item.id } })}>
            <Card style={styles.card}>
              <Text weight="semibold">
                {item.type === 'PARCEL' ? t('customer.orders.parcel') : (item.pickup?.storeName ?? t('customer.orders.order'))} · {item.number}
              </Text>
              <Text variant="bodySmall" tone="secondary">
                {formatDateTime(item.createdAt, locale)} · {formatMoney(item.amountDue, locale)}
              </Text>
              <StatusBadge kind={statusKind(item.fulfilmentStatus)} label={t(`customer.status.${item.fulfilmentStatus}`)} />
            </Card>
          </Pressable>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { ...screenStyles.content, gap: spacing[3] },
  card: { gap: spacing[2] },
});
