import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { AuthError } from '@yetari/api-client';
import { Button, Card, Chip, EmptyNotice, ErrorNotice, Screen, Text, errorText, screenStyles, spacing, useAccount, useResource } from '@yetari/ui/native';
import { api, name, newIdempotencyKey, type Quote, type QuoteRequest } from '../src/api';
import { useCart } from '../src/cart';
import { usePlace } from '../src/place';
import { QuoteSummary } from '../src/QuoteSummary';

type Pay = QuoteRequest['paymentMethod'];

/** Basket → server quote → order (one store per order, §2A.13; repeat-safe, §6). */
export default function CartScreen() {
  const { t, locale } = useAccount();
  const { cart, setQuantity, update, clear } = useCart();
  const { place } = usePlace();
  const store = useResource(cart.storeId ? () => api.store(cart.storeId!) : null, [cart.storeId]);
  const [pay, setPay] = useState<Pay>('MTN_MOMO');
  const [ageConfirmed, setAgeConfirmed] = useState(false);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const [notice, setNotice] = useState<string | null>(null);
  // Shown once the server says an item needs it (§16.48).
  const [ageNeeded, setAgeNeeded] = useState(false);

  const s = store.data;
  const way = s && !s.deliveryEnabled ? 'PICKUP' : s && !s.pickupEnabled ? 'DELIVERY' : cart.fulfilment;
  // Cash only when the customer goes to the store (§7.9); deliveries are paid online.
  const methods: Pay[] = way === 'PICKUP' ? ['MTN_MOMO', 'ORANGE_MONEY', 'CASH'] : ['MTN_MOMO', 'ORANGE_MONEY'];
  useEffect(() => {
    if (!methods.includes(pay)) setPay('MTN_MOMO');
  }, [way]);
  // Any change to the basket or choices needs a fresh quote.
  useEffect(() => setQuote(null), [cart.lines, way, pay, ageConfirmed, cart.missingItemDefault, place?.addressId]);

  const request = (): QuoteRequest => ({
    type: s?.merchantType === 'RESTAURANT' ? 'FOOD' : s?.merchantType === 'GROCERY' ? 'GROCERY' : s?.merchantType === 'PHARMACY' ? 'PHARMACY' : 'SHOP',
    fulfilmentMethod: way,
    storeId: cart.storeId ?? undefined,
    items: cart.lines.map((l) => ({ productId: l.productId, variantId: l.variantId, quantity: l.quantity, modifierIds: l.modifierIds })),
    dropoff: way === 'DELIVERY' && place?.addressId ? { addressId: place.addressId } : undefined,
    paymentMethod: pay,
    tipMinor: '0',
    ageConfirmed,
    missingItemDefault: cart.missingItemDefault,
  });

  const getQuote = async () => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      setQuote(await api.quote(request()));
      update({ attemptKey: newIdempotencyKey() });
    } catch (e) {
      if (e instanceof AuthError && e.code === 'AGE_CONFIRMATION_REQUIRED') setAgeNeeded(true);
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const place_ = async () => {
    if (!quote) return;
    const key = cart.attemptKey ?? newIdempotencyKey();
    if (!cart.attemptKey) update({ attemptKey: key });
    setBusy(true);
    setError(null);
    try {
      const order = await api.order(quote.id, key);
      clear();
      router.replace({ pathname: '/orders/[id]', params: { id: order.id } });
    } catch (e) {
      // Price or stock moved: show the new quote and ask again (§16.7).
      const fresh = e instanceof AuthError ? (e.details.quote as Quote | undefined) : undefined;
      if (fresh) {
        setQuote(fresh);
        update({ attemptKey: newIdempotencyKey() });
        setNotice(t('customer.quote.changed'));
      } else setError(e);
    } finally {
      setBusy(false);
    }
  };

  const needsAddress = way === 'DELIVERY' && !place?.addressId;
  return (
    <Screen
      title={t('customer.cart.title')}
      subtitle={cart.storeName || undefined}
      back={{ label: t('common.back'), onPress: () => (router.canGoBack() ? router.back() : router.replace('/')) }}
      footer={
        cart.lines.length === 0 ? undefined : needsAddress ? (
          <Button label={t('customer.place.choose')} onPress={() => router.push('/address')} />
        ) : quote ? (
          <Button label={t('customer.cart.place')} loading={busy} onPress={place_} />
        ) : (
          <Button label={t('customer.cart.seeTotal')} loading={busy} onPress={getQuote} />
        )
      }
    >
      {cart.lines.length === 0 ? <EmptyNotice message={t('customer.cart.empty')} /> : null}
      {cart.lines.map((l) => (
        <Card key={l.key} style={styles.line}>
          <View style={styles.flex}>
            <Text weight="semibold">{name(l.name, locale)}</Text>
            {l.options ? (
              <Text variant="bodySmall" tone="secondary">
                {l.options}
              </Text>
            ) : null}
          </View>
          <View style={styles.stepper}>
            <Button variant="secondary" label="−" accessibilityLabel={t('customer.cart.less')} onPress={() => setQuantity(l.key, l.quantity - 1)} />
            <Text variant="title">{l.quantity}</Text>
            <Button variant="secondary" label="+" accessibilityLabel={t('customer.cart.more')} onPress={() => setQuantity(l.key, l.quantity + 1)} />
          </View>
        </Card>
      ))}
      {cart.lines.length > 0 ? (
        <>
          {s && s.deliveryEnabled && s.pickupEnabled ? (
            <View style={styles.group}>
              <Text weight="semibold">{t('customer.cart.how')}</Text>
              <View style={screenStyles.wrap}>
                {(['DELIVERY', 'PICKUP'] as const).map((w) => (
                  <Chip key={w} label={t(`customer.fulfilment.${w}`)} selected={way === w} onPress={() => update({ fulfilment: w })} />
                ))}
              </View>
            </View>
          ) : null}
          {way === 'DELIVERY' ? (
            <Card style={styles.group}>
              <Text weight="semibold">{t('customer.cart.deliverTo')}</Text>
              <Text tone="secondary">{place?.addressId ? place.label : t('customer.place.none')}</Text>
              <Button variant="text" label={t('customer.place.change')} onPress={() => router.push('/address')} />
            </Card>
          ) : (
            <Text tone="secondary">{t('customer.cart.pickupHelp')}</Text>
          )}
          <View style={styles.group}>
            <Text weight="semibold">{t('customer.cart.payWith')}</Text>
            <View style={screenStyles.wrap}>
              {methods.map((m) => (
                <Chip key={m} label={t(`customer.pay.${m}`)} selected={pay === m} onPress={() => setPay(m)} />
              ))}
            </View>
          </View>
          <View style={styles.group}>
            <Text weight="semibold">{t('customer.cart.missing')}</Text>
            <View style={screenStyles.wrap}>
              {(['REMOVE', 'SUBSTITUTE', 'CANCEL'] as const).map((m) => (
                <Chip key={m} label={t(`customer.missing.${m}`)} selected={cart.missingItemDefault === m} onPress={() => update({ missingItemDefault: m })} />
              ))}
            </View>
          </View>
          {ageNeeded ? <Chip label={t('customer.cart.ageConfirm')} selected={ageConfirmed} onPress={() => setAgeConfirmed(!ageConfirmed)} /> : null}
        </>
      ) : null}
      {notice ? <Text tone="error">{notice}</Text> : null}
      {error ? <ErrorNotice message={errorText(t, error)} /> : null}
      {quote ? <QuoteSummary quote={quote} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  flex: { flex: 1, gap: spacing[1] },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  group: { gap: spacing[2] },
});
