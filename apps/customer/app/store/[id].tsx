import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Card, Chip, EmptyNotice, ErrorNotice, Screen, StatusBadge, Text, colors, errorText, formatMoney, spacing, useAccount, useResource } from '@yetari/ui/native';
import { api, name, type Product } from '../../src/api';
import { useCart } from '../../src/cart';
import { SearchField, StoreStatus, Thumb } from '../../src/components';

/** Store page: products with search, category and stock filters, paged (§12: paginated catalogues). */
export default function StoreScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, locale } = useAccount();
  const { count, cart } = useCart();
  const store = useResource(() => api.store(id), [id]);
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [inStock, setInStock] = useState(false);
  const [items, setItems] = useState<Product[]>([]);
  const [facets, setFacets] = useState<string[]>([]);
  const [cursor, setCursor] = useState<number | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const load = useCallback(
    async (from: number | null) => {
      setLoading(true);
      try {
        const page = await api.products(id, { q: query || undefined, category: category ?? undefined, inStock, cursor: from });
        setItems((prev) => (from ? [...prev, ...page.items] : page.items));
        if (!from && !category) setFacets(page.facets.categories);
        setCursor(page.nextCursor);
        setError(null);
      } catch (e) {
        setError(e);
      } finally {
        setLoading(false);
      }
    },
    [id, query, category, inStock],
  );
  useEffect(() => {
    void load(null);
  }, [load]);

  const s = store.data;
  return (
    <Screen
      title={s?.name ?? t('customer.store.loading')}
      subtitle={s ? `${s.quartier} · ${t('customer.store.prep', { minutes: s.prepMinutes })}` : undefined}
      back={{ label: t('common.back'), onPress: () => (router.canGoBack() ? router.back() : router.replace('/')) }}
      header={<SearchField value={q} onChange={setQ} onSubmit={() => setQuery(q.trim())} placeholder={t('customer.store.searchHere')} />}
      scroll={false}
      footer={count > 0 && cart.storeId === id ? <Button label={t('customer.cart.view', { count, store: cart.storeName })} onPress={() => router.push('/cart')} /> : undefined}
    >
      <FlatList
        data={items}
        keyExtractor={(p) => p.id}
        contentContainerStyle={styles.list}
        onEndReachedThreshold={0.5}
        onEndReached={() => cursor !== null && !loading && void load(cursor)}
        refreshing={loading && cursor === null}
        onRefresh={() => {
          void store.reload();
          void load(null);
        }}
        ListHeaderComponent={
          <View style={styles.head}>
            {store.error ? <ErrorNotice message={errorText(t, store.error)} retryLabel={t('common.retry')} onRetry={store.reload} /> : null}
            {s ? (
              <Card style={styles.card}>
                <StoreStatus store={s} />
                {name({ fr: s.description.fr ?? '', en: s.description.en ?? '' }, locale) ? <Text tone="secondary">{name({ fr: s.description.fr ?? '', en: s.description.en ?? '' }, locale)}</Text> : null}
                <Text variant="bodySmall" tone="secondary">
                  {[s.deliveryEnabled ? t('customer.fulfilment.DELIVERY') : null, s.pickupEnabled ? t('customer.fulfilment.PICKUP') : null].filter(Boolean).join(' · ')}
                  {s.minimumOrder ? ` · ${t('customer.store.minimum', { amount: formatMoney(s.minimumOrder, locale) })}` : ''}
                </Text>
              </Card>
            ) : null}
            <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
              <Chip label={t('customer.filter.all')} selected={!category} onPress={() => setCategory(null)} />
              {facets.map((c) => (
                <Chip key={c} label={c} selected={category === c} onPress={() => setCategory(category === c ? null : c)} />
              ))}
              <Chip label={t('customer.filter.inStock')} selected={inStock} onPress={() => setInStock(!inStock)} />
            </ScrollView>
            {error ? <ErrorNotice message={errorText(t, error)} retryLabel={t('common.retry')} onRetry={() => void load(null)} /> : null}
          </View>
        }
        ListEmptyComponent={loading ? undefined : <EmptyNotice message={t('customer.product.none')} />}
        ListFooterComponent={loading && cursor !== null ? <ActivityIndicator color={colors.brand.navy} /> : undefined}
        renderItem={({ item }) => (
          <Pressable accessibilityRole="button" accessibilityLabel={name(item.name, locale)} onPress={() => router.push({ pathname: '/product/[id]', params: { id: item.id } })}>
            <Card style={styles.product}>
              <Thumb uri={item.photos[0]?.urls.thumb} />
              <View style={styles.info}>
                <Text weight="semibold" numberOfLines={2}>
                  {name(item.name, locale)}
                </Text>
                <Text tone="secondary">{item.variants.length > 1 ? t('customer.product.from', { price: formatMoney(item.price, locale) }) : formatMoney(item.price, locale)}</Text>
                {!item.inStock ? <StatusBadge kind="error" label={t('customer.product.outOfStock')} /> : null}
              </View>
            </Card>
          </Pressable>
        )}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  list: { padding: spacing[4], gap: spacing[3] },
  head: { gap: spacing[3] },
  card: { gap: spacing[2] },
  chips: { gap: spacing[2], paddingVertical: spacing[1] },
  product: { flexDirection: 'row', gap: spacing[3], alignItems: 'center' },
  info: { flex: 1, gap: spacing[1] },
});
