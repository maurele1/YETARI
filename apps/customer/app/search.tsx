import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Card, EmptyNotice, ErrorNotice, Screen, Text, errorText, formatMoney, spacing, useAccount, useResource } from '@yetari/ui/native';
import { api, name } from '../src/api';
import { SearchField, StoreCard, Thumb } from '../src/components';
import { usePlace } from '../src/place';

/** Search stores and items in the customer's city, accent-insensitive (§16.9). */
export default function SearchScreen() {
  const params = useLocalSearchParams<{ q?: string }>();
  const { t, locale } = useAccount();
  const { place } = usePlace();
  const [q, setQ] = useState(params.q ?? '');
  const [query, setQuery] = useState(params.q ?? '');
  const result = useResource(place && query.length >= 2 ? () => api.search(place.cityId, query) : null, [place?.cityId, query]);
  const r = result.data;

  return (
    <Screen
      title={t('customer.search.title')}
      back={{ label: t('common.back'), onPress: () => (router.canGoBack() ? router.back() : router.replace('/')) }}
      header={<SearchField value={q} onChange={setQ} onSubmit={() => setQuery(q.trim())} placeholder={t('customer.search.placeholder')} />}
      refreshing={result.loading}
      onRefresh={result.reload}
    >
      {result.error ? <ErrorNotice message={errorText(t, result.error)} retryLabel={t('common.retry')} onRetry={result.reload} /> : null}
      {r && r.stores.length === 0 && r.products.length === 0 ? <EmptyNotice message={t('customer.search.none', { q: query })} /> : null}
      {r && r.stores.length > 0 ? <Text variant="title">{t('customer.search.stores')}</Text> : null}
      {r?.stores.map((s) => <StoreCard key={s.id} store={s} onPress={() => router.push({ pathname: '/store/[id]', params: { id: s.id } })} />)}
      {r && r.products.length > 0 ? <Text variant="title">{t('customer.search.products')}</Text> : null}
      {r?.products.map((p) => (
        <Pressable key={p.id} accessibilityRole="button" onPress={() => router.push({ pathname: '/product/[id]', params: { id: p.id } })}>
          <Card style={styles.row}>
            <Thumb uri={p.photo} size={56} />
            <View style={styles.flex}>
              <Text weight="semibold">{name(p.name, locale)}</Text>
              <Text variant="bodySmall" tone="secondary">
                {p.storeName}
                {p.price ? ` · ${formatMoney(p.price, locale)}` : ''}
              </Text>
            </View>
          </Card>
        </Pressable>
      ))}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  flex: { flex: 1, gap: spacing[1] },
});
