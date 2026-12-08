import { useMemo, useState } from 'react';
import { Image, ScrollView, StyleSheet, View, useWindowDimensions } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { Button, Card, Chip, ErrorNotice, Screen, StatusBadge, Text, colors, errorText, formatMoney, radius, screenStyles, spacing, useAccount, useResource } from '@yetari/ui/native';
import { api, name, type Product, type Variant } from '../../src/api';
import { useCart } from '../../src/cart';
import { useDataSaver } from '../../src/dataSaver';

/** Values of each option type that exist on some variant, in first-seen order. */
function optionValues(p: Product): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  for (const ot of p.optionTypes) out[ot.key] = [...new Set(p.variants.map((v) => v.options[ot.key]).filter((x): x is string => Boolean(x)))];
  return out;
}

/** Product page: photo gallery, variant picker, options and quantity (§16.15). */
export default function ProductScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, locale } = useAccount();
  const { width } = useWindowDimensions();
  const cart = useCart();
  const product = useResource(() => api.product(id), [id]);
  const store = useResource(product.data ? () => api.store(product.data!.storeId) : null, [product.data?.storeId]);
  const [picked, setPicked] = useState<Record<string, string>>({});
  const [mods, setMods] = useState<string[]>([]);
  const [qty, setQty] = useState(1);
  const [page, setPage] = useState(0);
  const [conflict, setConflict] = useState(false);
  const saver = useDataSaver();
  const [showPhotos, setShowPhotos] = useState(false);

  const p = product.data;
  const values = useMemo(() => (p ? optionValues(p) : {}), [p]);
  const selection = useMemo(() => {
    if (!p) return {};
    const def = p.variants.find((v) => v.isDefault) ?? p.variants[0];
    return { ...(def?.options ?? {}), ...picked };
  }, [p, picked]);
  const variant: Variant | undefined = p?.variants.find((v) => p.optionTypes.every((ot) => v.options[ot.key] === selection[ot.key])) ?? (p && p.optionTypes.length === 0 ? p.variants[0] : undefined);
  const groupsOk = (p?.modifierGroups ?? []).every((g) => {
    const n = g.modifiers.filter((m) => mods.includes(m.id)).length;
    return n >= g.minSelect && n <= g.maxSelect;
  });
  const photos = variant?.photo ? [variant.photo, ...(p?.photos ?? []).filter((x) => x.id !== variant.photo?.id)] : (p?.photos ?? []);

  const toggleMod = (groupId: string, modId: string) => {
    const g = p?.modifierGroups.find((x) => x.id === groupId);
    if (!g) return;
    setMods((cur) => {
      if (cur.includes(modId)) return cur.filter((m) => m !== modId);
      const inGroup = g.modifiers.map((m) => m.id);
      const kept = g.maxSelect === 1 ? cur.filter((m) => !inGroup.includes(m)) : cur;
      return kept.filter((m) => inGroup.includes(m)).length >= g.maxSelect ? kept : [...kept, modId];
    });
  };

  const add = (replace = false) => {
    if (!p || !variant || !store.data) return;
    const options = [...p.optionTypes.map((ot) => variant.options[ot.key]), ...p.modifierGroups.flatMap((g) => g.modifiers.filter((m) => mods.includes(m.id)).map((m) => name(m.name, locale)))].filter(Boolean).join(', ');
    const ok = cart.add({ id: store.data.id, name: store.data.name }, { productId: p.id, variantId: variant.id, modifierIds: mods, quantity: qty, name: p.name, options }, replace);
    if (!ok) return setConflict(true);
    router.back();
  };

  const canAdd = Boolean(variant?.available && groupsOk && store.data?.acceptingOrders);
  return (
    <Screen
      title={p ? name(p.name, locale) : t('customer.store.loading')}
      subtitle={store.data?.name}
      back={{ label: t('common.back'), onPress: () => (router.canGoBack() ? router.back() : router.replace('/')) }}
      footer={
        conflict ? (
          <View style={styles.conflict}>
            <Text>{t('customer.cart.otherStore', { store: cart.cart.storeName })}</Text>
            <Button label={t('customer.cart.startNew')} onPress={() => add(true)} />
            <Button variant="text" label={t('common.cancel')} onPress={() => setConflict(false)} />
          </View>
        ) : (
          <Button label={variant ? t('customer.product.add', { qty }) : t('customer.product.choose')} disabled={!canAdd} onPress={() => add()} />
        )
      }
    >
      {product.error ? <ErrorNotice message={errorText(t, product.error)} retryLabel={t('common.retry')} onRetry={product.reload} /> : null}
      {photos.length > 0 && saver.on && !showPhotos ? <Button variant="secondary" label={t('customer.product.loadPhotos', { n: photos.length })} onPress={() => setShowPhotos(true)} /> : null}
      {photos.length > 0 && (!saver.on || showPhotos) ? (
        <View>
          <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false} onMomentumScrollEnd={(e) => setPage(Math.round(e.nativeEvent.contentOffset.x / (width - spacing[4] * 2)))}>
            {photos.map((m) => (
              <Image key={m.id} source={{ uri: m.urls.medium }} style={[styles.photo, { width: width - spacing[4] * 2 }]} resizeMode="cover" accessibilityIgnoresInvertColors />
            ))}
          </ScrollView>
          {photos.length > 1 ? (
            <Text variant="caption" tone="secondary" style={styles.center}>
              {t('customer.product.photo', { n: page + 1, total: photos.length })}
            </Text>
          ) : null}
        </View>
      ) : null}
      {p ? (
        <>
          <Card style={styles.card}>
            {variant ? (
              <View style={screenStyles.row}>
                <Text variant="title">{formatMoney(variant.price, locale)}</Text>
                {variant.compareAt ? (
                  <Text tone="secondary" style={styles.strike}>
                    {formatMoney(variant.compareAt, locale)}
                  </Text>
                ) : null}
              </View>
            ) : null}
            {variant && !variant.available ? <StatusBadge kind="error" label={t('customer.product.outOfStock')} /> : null}
            {!variant ? <StatusBadge kind="pending" label={t('customer.product.comboUnavailable')} /> : null}
            {name({ fr: p.description.fr ?? '', en: p.description.en ?? '' }, locale) ? <Text tone="secondary">{name({ fr: p.description.fr ?? '', en: p.description.en ?? '' }, locale)}</Text> : null}
            {p.ageRestricted ? <Text tone="error">{t('customer.product.ageRestricted')}</Text> : null}
          </Card>
          {p.optionTypes.map((ot) => (
            <View key={ot.key} style={styles.group}>
              <Text weight="semibold">{name(ot.name, locale)}</Text>
              <View style={screenStyles.wrap}>
                {(values[ot.key] ?? []).map((v) => (
                  <Chip key={v} label={v} selected={selection[ot.key] === v} onPress={() => setPicked({ ...selection, [ot.key]: v })} />
                ))}
              </View>
            </View>
          ))}
          {p.modifierGroups.map((g) => (
            <View key={g.id} style={styles.group}>
              <Text weight="semibold">
                {name(g.name, locale)} · {g.minSelect > 0 ? t('customer.product.required') : t('customer.product.optional')}
              </Text>
              <View style={screenStyles.wrap}>
                {g.modifiers.map((m) => (
                  <Chip
                    key={m.id}
                    label={m.priceDelta.amountMinor !== '0' ? `${name(m.name, locale)} +${formatMoney(m.priceDelta, locale)}` : name(m.name, locale)}
                    selected={mods.includes(m.id)}
                    onPress={() => m.inStock && toggleMod(g.id, m.id)}
                  />
                ))}
              </View>
            </View>
          ))}
          <View style={[screenStyles.row, styles.qty]}>
            <Text weight="semibold">{t('customer.product.quantity')}</Text>
            <View style={styles.stepper}>
              <Button variant="secondary" label="−" accessibilityLabel={t('customer.cart.less')} onPress={() => setQty(Math.max(1, qty - 1))} />
              <Text variant="title">{qty}</Text>
              <Button variant="secondary" label="+" accessibilityLabel={t('customer.cart.more')} onPress={() => setQty(Math.min(99, qty + 1))} />
            </View>
          </View>
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  photo: { height: 260, borderRadius: radius.lg, backgroundColor: colors.border.subtle },
  center: { textAlign: 'center', marginTop: spacing[1] },
  card: { gap: spacing[2] },
  strike: { textDecorationLine: 'line-through' },
  group: { gap: spacing[2] },
  qty: { paddingVertical: spacing[2] },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  conflict: { gap: spacing[2] },
});
