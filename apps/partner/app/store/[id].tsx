import { useCallback, useEffect, useState } from 'react';
import { FlatList, StyleSheet, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Card, Field, Header, Text, colors, errorText, fontFamily, radius, spacing, useAccount } from '@yetari/ui/native';
import { catalogue, formatMoney, type Product, type Variant } from '../../src/catalogue';

type Row = { product: Product; variant: Variant };

/**
 * Quick stock and price list (§16.15): search or scan, then receive stock,
 * set the counted quantity or change the price in a tap. Every change is
 * logged as a stock movement or a price-history entry by the API.
 */
export default function StoreScreen() {
  const { id, name, q: scanned } = useLocalSearchParams<{ id: string; name?: string; q?: string }>();
  const { t, locale } = useAccount();
  const [q, setQ] = useState(scanned ?? '');
  const [rows, setRows] = useState<Row[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(
    async (query: string) => {
      setLoading(true);
      try {
        const r = await catalogue.products(id, query);
        setRows(r.items.flatMap((p) => p.variants.filter((v) => !v.archived).map((v) => ({ product: p, variant: v }))));
        setError(null);
      } catch (e) {
        setError(errorText(t, e));
      } finally {
        setLoading(false);
      }
    },
    [id, t],
  );

  useEffect(() => {
    setQ(scanned ?? '');
    void load(scanned ?? '');
  }, [scanned, load]);

  /** Replace one product's rows after a change, without reloading the list. */
  const applyProduct = (p: Product) =>
    setRows((cur) => {
      const at = cur.findIndex((r) => r.product.id === p.id);
      if (at < 0) return cur;
      const fresh = p.variants.filter((v) => !v.archived).map((v) => ({ product: p, variant: v }));
      const rest = cur.filter((r) => r.product.id !== p.id);
      return [...rest.slice(0, at), ...fresh, ...rest.slice(at)];
    });

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <Header title={name ?? t('partner.portal.nav.products')}>
        <View style={styles.headerButtons}>
          <Button variant="text" label={t('common.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} style={styles.light} />
          <Button variant="secondary" label={t('partner.app.scan')} onPress={() => router.push({ pathname: '/scan', params: { storeId: id, name: name ?? '' } })} style={styles.light} />
        </View>
      </Header>
      <FlatList
        contentContainerStyle={styles.content}
        data={rows}
        keyExtractor={(r) => r.variant.id}
        refreshing={loading}
        onRefresh={() => load(q)}
        ListHeaderComponent={
          <View style={styles.search}>
            <Field label={t('partner.portal.search')} value={q} onChangeText={setQ} onSubmitEditing={() => load(q)} returnKeyType="search" autoCapitalize="none" />
            {error ? (
              <Text tone="error" accessibilityRole="alert">
                {error}
              </Text>
            ) : null}
          </View>
        }
        ListEmptyComponent={!loading ? <Text tone="secondary">{t('partner.app.noResults')}</Text> : undefined}
        renderItem={({ item }) => <VariantRow row={item} locale={locale} onChanged={applyProduct} />}
      />
    </SafeAreaView>
  );
}

function VariantRow({ row, locale, onChanged }: { row: Row; locale: string; onChanged: (p: Product) => void }) {
  const { t } = useAccount();
  const v = row.variant;
  const [qty, setQty] = useState('');
  const [price, setPrice] = useState(v.regularPrice.amountMinor);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const options = Object.values(v.options).join(' / ');

  const run = async (fn: () => Promise<Product>) => {
    setBusy(true);
    try {
      onChanged(await fn());
      setMessage({ ok: true, text: t('partner.portal.saved') });
      setQty('');
    } catch (e) {
      setMessage({ ok: false, text: errorText(t, e) });
    } finally {
      setBusy(false);
    }
  };
  const n = Number.parseInt(qty, 10);

  return (
    <Card style={styles.card}>
      <Text weight="semibold">
        {locale.startsWith('en') ? row.product.name.en : row.product.name.fr}
        {options ? ` · ${options}` : ''}
      </Text>
      <Text variant="bodySmall" tone="secondary">
        {v.sku}
        {v.barcode ? ` · ${v.barcode}` : ''} · {formatMoney(v.price, locale)}
      </Text>
      {v.trackInventory ? (
        <>
          <Text>{t('partner.portal.inStockCount', { quantity: v.stockQuantity ?? 0 })}</Text>
          <View style={styles.inline}>
            <TextInput value={qty} onChangeText={setQty} keyboardType="number-pad" placeholder={t('partner.portal.quantity')} accessibilityLabel={t('partner.portal.quantity')} style={styles.input} placeholderTextColor={colors.text.secondary} />
            <Button variant="secondary" label={t('partner.app.receive')} disabled={busy || !(n > 0)} onPress={() => run(() => catalogue.receive(v.id, n))} />
            <Button variant="secondary" label={t('partner.portal.setCount')} disabled={busy || !(n >= 0) || qty === ''} onPress={() => run(() => catalogue.count(v.id, n, t('partner.portal.quickCountReason')))} />
          </View>
        </>
      ) : (
        <Button
          variant="secondary"
          label={v.inStock ? t('partner.portal.markOut') : t('partner.portal.markIn')}
          disabled={busy}
          onPress={() => run(() => catalogue.availability(v.id, !v.inStock))}
        />
      )}
      <View style={styles.inline}>
        <TextInput value={price} onChangeText={setPrice} keyboardType="number-pad" accessibilityLabel={t('partner.portal.priceFcfa')} style={styles.input} />
        <Button
          variant="secondary"
          label={t('partner.portal.savePrice')}
          disabled={busy || !/^\d+$/.test(price) || price === v.regularPrice.amountMinor}
          onPress={() => run(() => catalogue.setPrice(v.id, price, t('partner.portal.quickPriceReason')))}
        />
      </View>
      {message ? (
        <Text variant="bodySmall" tone={message.ok ? 'success' : 'error'} accessibilityRole={message.ok ? undefined : 'alert'}>
          {message.text}
        </Text>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.brand.navy },
  content: { flexGrow: 1, padding: spacing[4], gap: spacing[3], backgroundColor: colors.surface.background },
  headerButtons: { flexDirection: 'row', gap: spacing[2], marginTop: spacing[2] },
  light: { backgroundColor: colors.surface.card },
  search: { gap: spacing[2], marginBottom: spacing[2] },
  card: { gap: spacing[2] },
  inline: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing[2] },
  input: {
    minHeight: 48,
    minWidth: 96,
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    paddingHorizontal: spacing[3],
    fontFamily: fontFamily.regular,
    color: colors.text.primary,
    backgroundColor: colors.surface.card,
  },
});
