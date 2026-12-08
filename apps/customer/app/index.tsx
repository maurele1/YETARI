import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, ScrollView, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, Chip, EmptyNotice, ErrorNotice, Screen, Text, colors, errorText, spacing, useAccount, useResource } from '@yetari/ui/native';
import { api, name, type StoreSummary } from '../src/api';
import { useCart } from '../src/cart';
import { SearchField, StoreCard } from '../src/components';
import { usePlace } from '../src/place';
import { Tabs } from '../src/Tabs';

type Way = 'ALL' | 'DELIVERY' | 'PICKUP';

/** Browse stores by category, with filters, favourites and search (§2B.3, §16.9). */
export default function Home() {
  const { t, locale } = useAccount();
  const { place, ready } = usePlace();
  const { count, cart } = useCart();
  const [category, setCategory] = useState<string | null>(null);
  const [way, setWay] = useState<Way>('ALL');
  const [onlyFavourites, setOnlyFavourites] = useState(false);
  const [q, setQ] = useState('');
  const [stores, setStores] = useState<StoreSummary[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const categories = useResource(() => api.categories(), []);
  const favourites = useResource(place ? () => api.favourites(place.cityId) : null, [place?.cityId]);
  const favIds = new Set((favourites.data ?? []).map((s) => s.id));

  const load = useCallback(
    async (from: string | null) => {
      if (!place) return;
      setLoading(true);
      try {
        const page = await api.stores({ city: place.cityId, category: category ?? undefined, fulfilment: way === 'ALL' ? undefined : way, cursor: from });
        setStores((prev) => (from ? [...prev, ...page.items] : page.items));
        setCursor(page.nextCursor);
        setError(null);
      } catch (e) {
        setError(e);
      } finally {
        setLoading(false);
      }
    },
    [place, category, way],
  );

  useEffect(() => {
    void load(null);
  }, [load]);

  const toggleFavourite = async (s: StoreSummary) => {
    try {
      await api.setFavourite(s.id, !favIds.has(s.id));
      await favourites.reload();
    } catch (e) {
      setError(e);
    }
  };

  const shown = onlyFavourites ? stores.filter((s) => favIds.has(s.id)) : stores;
  const header = (
    <>
      <Text variant="bodySmall" tone="onNavy">
        {place ? t('customer.place.to', { place: place.label }) : t('customer.place.none')}
      </Text>
      {place ? <Button variant="secondary" label={t('customer.place.change')} onPress={() => router.push('/address')} style={styles.placeButton} /> : null}
      <SearchField value={q} onChange={setQ} placeholder={t('customer.search.placeholder')} onSubmit={() => q.trim().length >= 2 && router.push({ pathname: '/search', params: { q: q.trim() } })} />
    </>
  );

  return (
    <Screen
      title={t('customer.greeting')}
      subtitle={t('customer.tagline')}
      header={header}
      scroll={false}
      footer={count > 0 ? <Button label={t('customer.cart.view', { count, store: cart.storeName })} onPress={() => router.push('/cart')} /> : undefined}
      nav={<Tabs active="home" />}
    >
      {!ready ? null : !place ? (
        <View style={styles.pad}>
          <Card style={styles.card}>
            <Text variant="title">{t('customer.place.title')}</Text>
            <Text tone="secondary">{t('customer.place.help')}</Text>
            <Button label={t('customer.place.choose')} onPress={() => router.push('/address')} />
          </Card>
        </View>
      ) : (
        <FlatList
          data={shown}
          keyExtractor={(s) => s.id}
          contentContainerStyle={styles.list}
          onEndReachedThreshold={0.5}
          onEndReached={() => cursor && !loading && !onlyFavourites && void load(cursor)}
          refreshing={loading && !cursor}
          onRefresh={() => void load(null)}
          ListHeaderComponent={
            <View style={styles.filters}>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                <Chip label={t('customer.filter.all')} selected={!category} onPress={() => setCategory(null)} />
                {(categories.data ?? [])
                  .filter((c) => c.active)
                  .map((c) => (
                    <Chip key={c.key} label={name(c.name, locale)} selected={category === c.key} onPress={() => setCategory(category === c.key ? null : c.key)} />
                  ))}
              </ScrollView>
              <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chips}>
                {(['ALL', 'DELIVERY', 'PICKUP'] as const).map((w) => (
                  <Chip key={w} label={w === 'ALL' ? t('customer.filter.anyWay') : t(`customer.fulfilment.${w}`)} selected={way === w} onPress={() => setWay(w)} />
                ))}
                <Chip label={t('customer.filter.favourites')} selected={onlyFavourites} onPress={() => setOnlyFavourites(!onlyFavourites)} />
              </ScrollView>
              {error ? <ErrorNotice message={errorText(t, error)} retryLabel={t('common.retry')} onRetry={() => void load(null)} /> : null}
            </View>
          }
          ListEmptyComponent={loading ? undefined : <EmptyNotice message={onlyFavourites ? t('customer.favourite.none') : t('customer.store.none')} />}
          ListFooterComponent={loading && cursor ? <ActivityIndicator color={colors.brand.navy} /> : undefined}
          renderItem={({ item }) => (
            <StoreCard store={item} favourite={favIds.has(item.id)} onFavourite={() => void toggleFavourite(item)} onPress={() => router.push({ pathname: '/store/[id]', params: { id: item.id } })} />
          )}
        />
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  pad: { padding: spacing[4] },
  card: { gap: spacing[2] },
  list: { padding: spacing[4], gap: spacing[3] },
  filters: { gap: spacing[2], marginBottom: spacing[1] },
  chips: { gap: spacing[2], paddingVertical: spacing[1] },
  placeButton: { alignSelf: 'flex-start', marginTop: spacing[1], minHeight: 40, paddingVertical: spacing[1] },
});
