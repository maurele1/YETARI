import { useState } from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { AuthError } from '@yetari/api-client';
import { Button, Card, Chip, ErrorNotice, Field, Screen, StatusBadge, Text, colors, errorText, formatMoney, formatTime, radius, screenStyles, spacing, useAccount, useLive, useResource } from '@yetari/ui/native';
import { catalogue, type Product } from '../../src/catalogue';
import { name, orders, type Order } from '../../src/orders';

const PREP_STEP = 5; // not-a-rule: stepper increment for the merchant's own estimate

/**
 * One order (§5.2): accept with a preparation time or reject with a reason,
 * mark ready, report a missing item with a substitute (§16.15), and for
 * pickup orders check the customer's code and record cash.
 */
export default function OrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, locale } = useAccount();
  const order = useResource(() => orders.get(id), [id]);
  const store = useResource(order.data?.storeId ? () => orders.store(order.data!.storeId!) : null, [order.data?.storeId]);
  const [prep, setPrep] = useState<number | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  // Missing item flow
  const [missingItem, setMissingItem] = useState<string | null>(null);
  const [subQuery, setSubQuery] = useState('');
  const [subResults, setSubResults] = useState<Product[]>([]);
  const [sub, setSub] = useState<{ variantId: string; label: string } | null>(null);

  useLive(`order:${id}`, ['order.changed'], (h) => {
    if (h.resync || !order.data || (h.version ?? 0) > order.data.version) void order.reload();
  });

  const o = order.data;
  const prepMinutes = prep ?? store.data?.prepMinutes ?? 0;
  const run = async (label: string, fn: (o: Order) => Promise<unknown>, after?: () => void) => {
    if (!o) return;
    setBusy(label);
    setError(null);
    setMessage(null);
    try {
      await fn(o);
      after?.();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
      await order.reload();
    }
  };

  const accept = () =>
    run('accept', async (cur) => {
      const accepted = await orders.move(cur, 'MERCHANT_ACCEPTED');
      await orders.move(accepted, 'PREPARING', { prepMinutes });
    });

  const searchSub = async () => {
    if (!o?.storeId) return;
    try {
      setSubResults((await catalogue.products(o.storeId, subQuery)).items);
    } catch (e) {
      setError(e);
    }
  };

  const handover = () =>
    run('code', async (cur) => {
      try {
        const r = await orders.handover(cur.id, code.trim());
        setMessage(r.pending ? t(`partner.order.pending.${r.pending}` as Parameters<typeof t>[0]) || t('partner.order.codeOkPending') : t('partner.order.collected'));
        setCode('');
      } catch (e) {
        if (e instanceof AuthError && e.code === 'HANDOVER_CODE_WRONG') setMessage(t('partner.order.codeWrong', { n: Number(e.details.attemptsLeft ?? 0) }));
        else throw e;
      }
    });

  if (!o) {
    return (
      <Screen title={t('customer.store.loading')} back={{ label: t('common.back'), onPress: () => router.back() }}>
        {order.error ? <ErrorNotice message={errorText(t, order.error)} retryLabel={t('common.retry')} onRetry={order.reload} /> : null}
      </Screen>
    );
  }

  const status = o.fulfilmentStatus;
  const pickup = o.fulfilmentMethod === 'PICKUP';
  const cashDue = pickup && o.paymentMethod === 'CASH' && o.paymentStatus === 'UNPAID';
  let primary: { label: string; onPress: () => void; key: string } | null = null;
  if (status === 'PLACED' && !rejecting) primary = { key: 'accept', label: t('partner.order.accept', { minutes: prepMinutes }), onPress: accept };
  else if (status === 'MERCHANT_ACCEPTED') primary = { key: 'prep', label: t('partner.order.startPrep', { minutes: prepMinutes }), onPress: () => void run('prep', (cur) => orders.move(cur, 'PREPARING', { prepMinutes })) };
  else if (status === 'PREPARING') primary = { key: 'ready', label: t('partner.order.ready'), onPress: () => void run('ready', (cur) => orders.move(cur, 'READY_FOR_PICKUP')) };
  else if (status === 'READY_FOR_PICKUP' && pickup && !o.handoverVerified) primary = { key: 'code', label: t('partner.order.checkCode'), onPress: () => void handover() };
  else if (status === 'READY_FOR_PICKUP' && pickup && cashDue) primary = { key: 'cash', label: t('partner.order.cashReceived', { amount: formatMoney(o.amountDue, locale) }), onPress: () => void run('cash', (cur) => orders.cashReceived(cur)) };

  return (
    <Screen
      title={t('partner.order.title', { number: o.number })}
      subtitle={`${t(`partner.fulfilment.${o.fulfilmentMethod}` as Parameters<typeof t>[0])} · ${formatTime(o.createdAt, locale)}`}
      back={{ label: t('common.back'), onPress: () => (router.canGoBack() ? router.back() : router.replace('/')) }}
      refreshing={order.loading}
      onRefresh={order.reload}
      footer={primary ? <Button label={primary.label} loading={busy === primary.key} disabled={(primary.key === 'code' && code.trim().length < 4) || ((primary.key === 'accept' || primary.key === 'prep') && prepMinutes < 1)} onPress={primary.onPress} /> : undefined}
    >
      <Card style={styles.card}>
        <StatusBadge kind={status === 'CANCELLED' || status === 'FAILED' ? 'error' : status === 'COLLECTED' || status === 'DELIVERED' ? 'success' : 'pending'} label={t(`partner.order.status.${status}` as Parameters<typeof t>[0])} />
        {o.estimatedReadyAt && (status === 'PREPARING' || status === 'MERCHANT_ACCEPTED') ? <Text tone="secondary">{t('partner.order.readyAt', { time: formatTime(o.estimatedReadyAt, locale) })}</Text> : null}
        {o.pendingCustomerConfirmation ? <StatusBadge kind="pending" label={t('partner.order.waitingCustomer')} /> : null}
        {o.ageCheckRequired && !o.ageChecked ? <Text tone="error">{t('partner.order.ageCheck')}</Text> : null}
      </Card>

      {(status === 'PLACED' || status === 'MERCHANT_ACCEPTED') && !rejecting ? (
        <Card style={styles.card}>
          <Text weight="semibold">{t('partner.order.prepTime')}</Text>
          <View style={styles.stepper}>
            <Button variant="secondary" label="−" accessibilityLabel={t('partner.order.prepLess')} onPress={() => setPrep(Math.max(PREP_STEP, prepMinutes - PREP_STEP))} />
            <Text variant="title">{t('partner.order.minutes', { minutes: prepMinutes })}</Text>
            <Button variant="secondary" label="+" accessibilityLabel={t('partner.order.prepMore')} onPress={() => setPrep(prepMinutes + PREP_STEP)} />
          </View>
        </Card>
      ) : null}

      <Card style={styles.card}>
        {o.items.map((i) => (
          <View key={i.id} style={styles.item}>
            <View style={screenStyles.row}>
              <Text style={[styles.flex, i.status === 'REMOVED' ? styles.strike : null]} weight="semibold">
                {i.quantity} × {name(i.name, locale)}
              </Text>
              <Text tone="secondary">{formatMoney(i.lineTotal, locale)}</Text>
            </View>
            {i.variant?.options.length ? (
              <Text variant="bodySmall" tone="secondary">
                {i.variant.options.map((x) => `${name(x.type, locale)}: ${x.value}`).join(', ')}
              </Text>
            ) : null}
            {i.options.length ? (
              <Text variant="bodySmall" tone="secondary">
                {i.options.map((x) => name(x.name, locale)).join(', ')}
              </Text>
            ) : null}
            {i.status === 'ACTIVE' && (status === 'MERCHANT_ACCEPTED' || status === 'PREPARING') && i.id && !o.changeRequests.some((c) => c.orderItemId === i.id && c.status === 'PENDING') ? (
              <Button variant="text" label={t('partner.order.markMissing')} onPress={() => setMissingItem(i.id ?? null)} />
            ) : null}
            {o.changeRequests.some((c) => c.orderItemId === i.id && c.status === 'PENDING') ? <StatusBadge kind="pending" label={t('partner.order.waitingCustomer')} /> : null}
          </View>
        ))}
        <View style={[screenStyles.row, screenStyles.divider]}>
          <Text weight="semibold">{t('customer.quote.total')}</Text>
          <Text weight="semibold">{formatMoney(o.amountDue, locale)}</Text>
        </View>
        <Text variant="bodySmall" tone="secondary">
          {t(`customer.pay.${o.paymentMethod}` as Parameters<typeof t>[0])} · {t(`customer.payment.${o.paymentStatus}` as Parameters<typeof t>[0])}
        </Text>
      </Card>

      {missingItem ? (
        <Card style={styles.card}>
          <Text weight="semibold">{t('partner.order.missingTitle', { item: name(o.items.find((i) => i.id === missingItem)?.name ?? { fr: '', en: '' }, locale) })}</Text>
          <Text tone="secondary">{t('partner.order.missingHelp')}</Text>
          <View style={styles.search}>
            <TextInput value={subQuery} onChangeText={setSubQuery} onSubmitEditing={searchSub} placeholder={t('partner.order.findSubstitute')} placeholderTextColor={colors.text.secondary} style={styles.input} accessibilityLabel={t('partner.order.findSubstitute')} returnKeyType="search" />
          </View>
          <View style={screenStyles.wrap}>
            {subResults.flatMap((p) =>
              p.variants
                .filter((v) => !v.archived && v.inStock !== false)
                .map((v) => {
                  const label = `${name(p.name, locale)}${Object.values(v.options).length ? ` (${Object.values(v.options).join(', ')})` : ''} · ${formatMoney(v.price, locale)}`;
                  return <Chip key={v.id} label={label} selected={sub?.variantId === v.id} onPress={() => setSub(sub?.variantId === v.id ? null : { variantId: v.id, label })} />;
                }),
            )}
          </View>
          <Button
            variant="secondary"
            label={sub ? t('partner.order.proposeSubstitute') : t('partner.order.missingNoSubstitute')}
            loading={busy === 'missing'}
            onPress={() =>
              void run('missing', (cur) => orders.missing(cur.id, missingItem, sub ? { variantId: sub.variantId, quantity: cur.items.find((i) => i.id === missingItem)?.quantity ?? 1 } : null), () => {
                setMissingItem(null);
                setSub(null);
                setSubResults([]);
              })
            }
          />
          <Button variant="text" label={t('common.cancel')} onPress={() => setMissingItem(null)} />
        </Card>
      ) : null}

      {status === 'READY_FOR_PICKUP' && pickup && !o.handoverVerified ? (
        <Card style={styles.card}>
          <Text weight="semibold">{t('partner.order.codeTitle')}</Text>
          <TextInput value={code} onChangeText={(v) => setCode(v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={8} style={styles.code} accessibilityLabel={t('partner.order.codeTitle')} />
        </Card>
      ) : null}
      {o.ageCheckRequired && !o.ageChecked && status === 'READY_FOR_PICKUP' && pickup ? (
        <View style={screenStyles.wrap}>
          <Chip label={t('partner.order.agePassed')} onPress={() => void run('age', (cur) => orders.ageCheck(cur.id, 'PASSED'))} />
          <Chip label={t('partner.order.ageRefused')} onPress={() => void run('age', (cur) => orders.ageCheck(cur.id, 'REFUSED'))} />
        </View>
      ) : null}

      {['PLACED', 'MERCHANT_ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'PICKED_UP'].includes(status) ? (
        <View style={screenStyles.wrap}>
          <Chip label={t('partner.order.callCustomer')} onPress={() => void run('call', (cur) => orders.call(cur.id, 'CUSTOMER'))} />
          {!pickup ? <Chip label={t('partner.order.callRider')} onPress={() => void run('call', (cur) => orders.call(cur.id, 'RIDER'))} /> : null}
        </View>
      ) : null}

      {status === 'READY_FOR_PICKUP' && pickup ? (
        <Card style={styles.card}>
          <Text tone="secondary">{t('partner.order.noShowHelp')}</Text>
          <Button variant="secondary" label={t('partner.order.noShow')} loading={busy === 'noShow'} onPress={() => void run('noShow', (cur) => orders.move(cur, 'CANCELLED', { reason: t('partner.order.noShow'), reasonCode: 'PICKUP_NO_SHOW' }))} />
        </Card>
      ) : null}
      {status === 'FAILED' && o.type !== 'FOOD' ? (
        <Card style={styles.card}>
          <Text tone="secondary">{t('partner.order.returnHelp')}</Text>
          <Button
            variant="secondary"
            label={t('partner.order.returnReceived')}
            loading={busy === 'return'}
            onPress={() =>
              void run('return', async (cur) => {
                const r = await orders.returnReceived(cur.id);
                setMessage(t('partner.order.returnDone', { n: r.unitsReturned }));
                return cur;
              })
            }
          />
        </Card>
      ) : null}

      {message ? (
        <Text weight="semibold" accessibilityLiveRegion="polite">
          {message}
        </Text>
      ) : null}
      {error ? <ErrorNotice message={errorText(t, error)} /> : null}

      {['PLACED', 'MERCHANT_ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP'].includes(status) ? (
        rejecting ? (
          <Card style={styles.card}>
            <Field label={t('partner.order.rejectReason')} value={reason} onChangeText={setReason} multiline />
            <Button variant="secondary" label={t('partner.order.rejectConfirm')} disabled={reason.trim().length < 3} loading={busy === 'reject'} onPress={() => void run('reject', (cur) => orders.move(cur, 'CANCELLED', { reason: reason.trim() }), () => setRejecting(false))} />
            <Button variant="text" label={t('common.cancel')} onPress={() => setRejecting(false)} />
          </Card>
        ) : (
          <Pressable accessibilityRole="button" onPress={() => setRejecting(true)} style={styles.reject}>
            <Text tone="error" weight="semibold">
              {status === 'PLACED' ? t('partner.order.reject') : t('partner.order.cancel')}
            </Text>
          </Pressable>
        )
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[2] },
  item: { gap: spacing[1], paddingVertical: spacing[1] },
  flex: { flex: 1 },
  strike: { textDecorationLine: 'line-through' },
  stepper: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  search: { borderWidth: 1, borderColor: colors.border.subtle, borderRadius: radius.md, paddingHorizontal: spacing[3] },
  input: { minHeight: 48, fontSize: 16, color: colors.text.primary },
  code: { borderWidth: 1.5, borderColor: colors.brand.navy, borderRadius: radius.md, minHeight: 56, fontSize: 28, letterSpacing: 8, textAlign: 'center', color: colors.text.primary },
  reject: { minHeight: 48, alignItems: 'center', justifyContent: 'center' },
});
