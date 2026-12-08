import { Image, Pressable, StyleSheet, TextInput, View } from 'react-native';
import { Heart, Search } from 'lucide-react-native';
import { Card, StatusBadge, Text, colors, radius, spacing, touchTarget, useAccount } from '@yetari/ui/native';
import type { StoreSummary } from './api';
import { useDataSaver } from './dataSaver';

/** Store status always as icon + text (§2B.2). */
export function StoreStatus({ store }: { store: Pick<StoreSummary, 'openNow' | 'acceptingOrders' | 'status'> }) {
  const { t } = useAccount();
  if (!store.openNow) return <StatusBadge kind="error" label={t('customer.store.closed')} />;
  if (!store.acceptingOrders) return <StatusBadge kind="pending" label={t('customer.store.paused')} />;
  if (store.status === 'BUSY') return <StatusBadge kind="pending" label={t('customer.store.busy')} />;
  return <StatusBadge kind="success" label={t('customer.store.open')} />;
}

export function StoreCard({ store, favourite, onPress, onFavourite }: { store: StoreSummary; favourite?: boolean; onPress: () => void; onFavourite?: () => void }) {
  const { t } = useAccount();
  const ways = [store.deliveryEnabled ? t('customer.fulfilment.DELIVERY') : null, store.pickupEnabled ? t('customer.fulfilment.PICKUP') : null].filter(Boolean).join(' · ');
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={store.name} onPress={onPress}>
      <Card style={styles.store}>
        <View style={styles.row}>
          <Text variant="title" style={styles.flex} numberOfLines={2}>
            {store.name}
          </Text>
          {onFavourite ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={favourite ? t('customer.favourite.remove') : t('customer.favourite.add')}
              accessibilityState={{ selected: !!favourite }}
              onPress={onFavourite}
              hitSlop={8}
              style={styles.heart}
            >
              <Heart size={22} color={colors.brand.navy} fill={favourite ? colors.brand.navy : 'transparent'} />
            </Pressable>
          ) : null}
        </View>
        <Text tone="secondary" variant="bodySmall">
          {store.quartier} · {t('customer.store.prep', { minutes: store.prepMinutes })}
        </Text>
        <View style={styles.row}>
          <StoreStatus store={store} />
          <Text variant="bodySmall" tone="secondary">
            {ways}
          </Text>
        </View>
      </Card>
    </Pressable>
  );
}

export function SearchField({ value, onChange, onSubmit, placeholder }: { value: string; onChange: (v: string) => void; onSubmit: () => void; placeholder: string }) {
  return (
    <View style={styles.search}>
      <Search size={18} color={colors.text.secondary} />
      <TextInput
        value={value}
        onChangeText={onChange}
        onSubmitEditing={onSubmit}
        placeholder={placeholder}
        placeholderTextColor={colors.text.secondary}
        returnKeyType="search"
        accessibilityLabel={placeholder}
        style={styles.input}
      />
    </View>
  );
}

/** Compressed thumbnails only in lists (§12: small images on weak data). */
export function Thumb({ uri, size = 64 }: { uri: string | null | undefined; size?: number }) {
  const saver = useDataSaver();
  if (!uri || saver.on) return <View style={[styles.thumb, { width: size, height: size }]} />;
  return <Image source={{ uri }} style={[styles.thumb, { width: size, height: size }]} accessibilityIgnoresInvertColors />;
}

export const styles = StyleSheet.create({
  store: { gap: spacing[2] },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing[2] },
  flex: { flex: 1 },
  heart: { minWidth: touchTarget.min, minHeight: touchTarget.min, alignItems: 'center', justifyContent: 'center' },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    backgroundColor: colors.surface.card,
    borderRadius: radius.md,
    paddingHorizontal: spacing[3],
    minHeight: touchTarget.min,
    marginTop: spacing[2],
  },
  input: { flex: 1, fontSize: 16, color: colors.text.primary, paddingVertical: spacing[2] },
  thumb: { borderRadius: radius.sm, backgroundColor: colors.border.subtle },
});
