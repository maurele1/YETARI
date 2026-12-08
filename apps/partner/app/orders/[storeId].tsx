import { useCallback, useEffect, useRef, useState } from 'react';
import { FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { BellRing } from 'lucide-react-native';
import { Card, Chip, EmptyNotice, ErrorNotice, Screen, StatusBadge, Text, colors, errorText, formatMoney, formatTime, screenStyles, spacing, useAccount, useLive, useResource } from '@yetari/ui/native';
import { column, name, orders, type Column, type Order, type StoreStatus } from '../../src/orders';
import { useChime } from '../../src/useChime';

const BUSY_CHOICES = [10, 20, 30]; // not-a-rule: extra minutes the merchant can pick in one tap

/**
 * Store orders board (§5.2): new orders ring and stay highlighted until
 * opened; store controls open / busy / pause / close.
 */
export default function OrdersBoard() {
  const { storeId, name: storeName } = useLocalSearchParams<{ storeId: string; name?: string }>();
  const { t, locale } = useAccount();
  const chime = useChime();
  const [tab, setTab] = useState<Column>('new');
  const [items, setItems] = useState<Order[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [unseen, setUnseen] = useState<Set<string>>(new Set());
  const known = useRef<Set<string> | null>(null);
  const store = useResource(() => orders.store(storeId), [storeId]);
  const [statusBusy, setStatusBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const page = await orders.list(storeId);
      // Ring for orders we have not seen yet (also after a reconnect: refetch catches what hints missed).
      const fresh = page.items.filter((o) => o.fulfilmentStatus === 'PLACED' && known.current && !known.current.has(o.id));
      if (fresh.length > 0) {
        chime();
        setUnseen((u) => new Set([...u, ...fresh.map((o) => o.id)]));
      }
      known.current = new Set(page.items.map((o) => o.id));
      setItems(page.items);
      setError(null);
    } catch (e) {
      setError(e);
    } finally {
      setLoading(false);
    }
  }, [storeId, chime]);

  useEffect(() => {
    void load();
  }, [load]);
  useLive(`store:${storeId}:orders`, ['order.changed'], () => void load());

  const setStatus = async (status: StoreStatus, extra?: number) => {
    setStatusBusy(true);
    try {
      await orders.setStatus(storeId, status, extra);
      await store.reload();
    } catch (e) {
      setError(e);
    } finally {
      setStatusBusy(false);
    }
  };

  const shown = items.filter((o) => column(o) === tab);
  const count = (c: Column) => items.filter((o) => column(o) === c).length;
  const s = store.data;
  return (
    <Screen
      title={t('partner.orders.title')}
      subtitle={s?.name ?? storeName}
      back={{ label: t('common.back'), onPress: () => (router.canGoBack() ? router.back() : router.replace('/')) }}
      scroll={false}
    >
      <FlatList
        data={shown}
        keyExtractor={(o) => o.id}
        contentContainerStyle={styles.list}
        refreshing={loading}
        onRefresh={() => void load()}
        ListHeaderComponent={
          <View style={styles.head}>
            {s ? (
              <Card style={styles.card}>
                <View style={screenStyles.row}>
                  <Text weight="semibold">{t('partner.orders.storeIs')}</Text>
                  <StatusBadge kind={s.status === 'OPEN' ? 'success' : s.status === 'CLOSED' ? 'error' : 'pending'} label={t(`partner.status.${s.status}`)} />
                </View>
                <View style={screenStyles.wrap}>
                  <Chip label={t('partner.orders.open')} selected={s.status === 'OPEN'} onPress={() => !statusBusy && void setStatus('OPEN')} />
                  {BUSY_CHOICES.map((m) => (
                    <Chip key={m} label={t('partner.orders.busy', { minutes: m })} onPress={() => !statusBusy && void setStatus('BUSY', m)} selected={false} />
                  ))}
                  <Chip label={t('partner.orders.pause')} selected={s.status === 'PAUSED'} onPress={() => !statusBusy && void setStatus('PAUSED')} />
                  <Chip label={t('partner.orders.close')} selected={s.status === 'CLOSED'} onPress={() => !statusBusy && void setStatus('CLOSED')} />
                </View>
              </Card>
            ) : null}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.tabs}>
              {(['new', 'active', 'ready', 'done'] as const).map((c) => (
                <Chip key={c} label={t(`partner.orders.tab.${c}`, { n: count(c) })} selected={tab === c} onPress={() => setTab(c)} />
              ))}
            </ScrollView>
            {error ? <ErrorNotice message={errorText(t, error)} retryLabel={t('common.retry')} onRetry={() => void load()} /> : null}
          </View>
        }
        ListEmptyComponent={loading ? undefined : <EmptyNotice message={t('partner.orders.none')} />}
        renderItem={({ item }) => {
          const isNew = unseen.has(item.id);
          return (
            <Pressable
              accessibilityRole="button"
              onPress={() => {
                setUnseen((u) => new Set([...u].filter((x) => x !== item.id)));
                router.push({ pathname: '/order/[id]', params: { id: item.id } });
              }}
            >
              <Card style={[styles.card, isNew && styles.newCard]}>
                <View style={screenStyles.row}>
                  <Text variant="title">{item.number}</Text>
                  {isNew ? (
                    <View style={styles.bell}>
                      <BellRing size={18} color={colors.brand.navy} />
                      <Text weight="semibold">{t('partner.orders.new')}</Text>
                    </View>
                  ) : null}
                </View>
                <Text tone="secondary">
                  {t(`partner.fulfilment.${item.fulfilmentMethod}` as Parameters<typeof t>[0])} · {formatTime(item.createdAt, locale)} · {formatMoney(item.amountDue, locale)}
                </Text>
                <Text numberOfLines={2}>{item.items.filter((i) => i.status !== 'REMOVED').map((i) => `${i.quantity} × ${name(i.name, locale)}`).join(', ')}</Text>
                <StatusBadge kind={column(item) === 'done' && item.fulfilmentStatus !== 'CANCELLED' ? 'success' : item.fulfilmentStatus === 'CANCELLED' ? 'error' : 'pending'} label={t(`partner.order.status.${item.fulfilmentStatus}` as Parameters<typeof t>[0])} />
              </Card>
            </Pressable>
          );
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing[4], gap: spacing[3] },
  head: { gap: spacing[3] },
  card: { gap: spacing[2] },
  newCard: { borderWidth: 2, borderColor: colors.brand.navy },
  tabs: { gap: spacing[2] },
  bell: { flexDirection: 'row', alignItems: 'center', gap: spacing[1] },
});
