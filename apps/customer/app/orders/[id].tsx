import { useEffect, useState } from 'react';
import { Image, Linking, StyleSheet, Switch, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import { CircleCheck, Circle } from 'lucide-react-native';
import { Button, Card, ErrorNotice, Screen, StatusBadge, Text, TileMap, colors, errorText, formatMoney, formatTime, radius, screenStyles, spacing, useAccount, useLive, useResource, type MapPoint } from '@yetari/ui/native';
import { auth } from '../../src/account';
import { api, mapAttribution, mapTiles, name, type CancellationPreview, type HandoverCode } from '../../src/api';
import { useCart } from '../../src/cart';
import { finished, parcelSteps, statusKind, steps } from '../../src/status';
import { useShareLocation } from '../../src/useShareLocation';

const RIDER_REFRESH_MS = 20_000; // not-a-rule: how often the rider's position is refreshed on screen

/** Order tracking: status steps, exceptions and the customer's choices, cancellation with its fee shown first, rider approaching on a map, live location sharing, calls, delivery code, changes to approve, reorder (§5, §10.3, §12.1, §16.6, §16.9, §16.23, §16.26, §16.27). */
export default function OrderScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, locale } = useAccount();
  const cart = useCart();
  const order = useResource(() => api.get(id), [id]);
  const tracking = useResource(() => api.tracking(id), [id]);
  const [code, setCode] = useState<HandoverCode | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [unavailable, setUnavailable] = useState<string[]>([]);
  const [token, setToken] = useState<string | null>(null);
  const [preview, setPreview] = useState<CancellationPreview | null>(null);

  // Hints only: refetch when the order version moved, and after a reconnect (§12.4).
  useLive(`order:${id}`, ['order.changed'], (h) => {
    if (h.resync || !order.data || (h.version ?? 0) > order.data.version) {
      void order.reload();
      void tracking.reload();
    }
  });

  const o = order.data;
  const tr = tracking.data;
  const [wantShare, setWantShare] = useState<boolean | null>(null);
  const riderActive = !!tr?.rider && !finished(tr.fulfilmentStatus);
  const sharing = useShareLocation(id, riderActive && (wantShare ?? tr?.sharingLocation ?? false));
  const toggleShare = (v: boolean) => {
    setWantShare(v);
    if (!v) void api.stopSharing(id).then(() => tracking.reload()).catch(() => undefined);
  };

  // The rider's position moves without the order changing: refresh it while a rider holds the job.
  useEffect(() => {
    if (!riderActive) return;
    const timer = setInterval(() => void tracking.reload(), RIDER_REFRESH_MS);
    return () => clearInterval(timer);
  }, [riderActive, tracking.reload]);

  useEffect(() => {
    if (o?.proofPhoto) void auth.accessToken().then(setToken);
  }, [o?.proofPhoto]);

  const run = async (label: string, fn: () => Promise<unknown>) => {
    setBusy(label);
    setError(null);
    try {
      await fn();
      await Promise.all([order.reload(), tracking.reload()]);
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const reorder = async () => {
    setBusy('reorder');
    try {
      const r = await api.reorder(id);
      const storeName = o?.pickup?.storeName ?? '';
      r.items.forEach((it, i) => cart.add({ id: r.storeId, name: storeName }, { productId: it.productId, variantId: it.variantId ?? undefined, modifierIds: it.modifierIds, quantity: it.quantity, name: it.name, options: '' }, i === 0));
      setUnavailable(r.unavailable.map((u) => name(u.name, locale)));
      if (r.items.length > 0) router.push('/cart');
    } catch (e) {
      setError(e);
    } finally {
      setBusy(null);
    }
  };

  const callTo = (to: 'PICKUP' | 'RIDER') =>
    run(`call-${to}`, async () => {
      const r = await api.call(id, to);
      await Linking.openURL(`tel:${r.dial.replace(/[^\d+]/g, '')}`);
    });
  const status = tr?.fulfilmentStatus ?? o?.fulfilmentStatus ?? 'CREATED';
  const list = o?.type === 'PARCEL' ? parcelSteps : steps(o?.fulfilmentMethod ?? 'DELIVERY');
  const reached = list.indexOf(status);
  const pending = (o?.changeRequests ?? []).filter((c) => c.status === 'PENDING');
  const awaitingPayment = o && o.paymentStatus !== 'SUCCEEDED' && o.paymentMethod !== 'CASH' && !finished(status);
  const done = finished(status);

  return (
    <Screen
      title={o ? t('customer.order.title', { number: o.number }) : t('customer.store.loading')}
      subtitle={o?.pickup?.storeName}
      back={{ label: t('common.back'), onPress: () => (router.canGoBack() ? router.back() : router.replace('/orders')) }}
      refreshing={order.loading}
      onRefresh={() => {
        void order.reload();
        void tracking.reload();
      }}
      footer={
        done && o && o.type !== 'PARCEL' ? (
          <Button label={t('customer.order.reorder')} loading={busy === 'reorder'} onPress={reorder} />
        ) : !done && o && !code ? (
          <Button label={o.fulfilmentMethod === 'PICKUP' ? t('customer.code.showPickup') : t('customer.code.show')} onPress={() => void run('code', async () => setCode(await api.handoverCode(id)))} loading={busy === 'code'} />
        ) : undefined
      }
    >
      {order.error ? <ErrorNotice message={errorText(t, order.error)} retryLabel={t('common.retry')} onRetry={order.reload} /> : null}
      {error ? <ErrorNotice message={errorText(t, error)} /> : null}
      {o ? (
        <>
          <Card style={styles.card}>
            <StatusBadge kind={statusKind(status)} label={t(`customer.status.${status}` as Parameters<typeof t>[0])} />
            {tr?.estimatedReadyAt && !done ? <Text tone="secondary">{t('customer.order.readyAt', { time: formatTime(tr.estimatedReadyAt, locale) })}</Text> : null}
            {list.map((st, i) => (
              <View key={st} style={styles.step}>
                {i <= reached ? <CircleCheck size={20} color={colors.status.success} /> : <Circle size={20} color={colors.text.secondary} />}
                <Text tone={i <= reached ? 'primary' : 'secondary'}>{t(`customer.status.${st}` as Parameters<typeof t>[0])}</Text>
              </View>
            ))}
          </Card>

          {awaitingPayment ? (
            <Card style={styles.card}>
              <StatusBadge kind="pending" label={t(`customer.payment.${o.paymentStatus}` as Parameters<typeof t>[0])} />
              <Text tone="secondary">{t('customer.payment.help')}</Text>
              {__DEV__ ? <Button variant="secondary" label={t('customer.payment.devSimulate')} loading={busy === 'pay'} onPress={() => void run('pay', () => api.devPay(id))} /> : null}
            </Card>
          ) : null}

          {tr?.issue ? (
            <Card style={styles.card} accessibilityLiveRegion="polite">
              <StatusBadge kind="pending" label={t(`customer.issue.${tr.issue.kind}.title` as Parameters<typeof t>[0])} />
              <Text>{t(`customer.issue.${tr.issue.kind}.body` as Parameters<typeof t>[0])}</Text>
              {tr.issue.kind === 'NO_RIDER_FOUND' ? (
                <>
                  {tr.issue.data?.customerChoice === 'WAIT' ? <Text tone="secondary">{t('customer.noRider.waiting')}</Text> : <Button variant="secondary" label={t('customer.noRider.wait')} loading={busy === 'wait'} onPress={() => void run('wait', () => api.noRider(id, 'WAIT'))} />}
                  <Button variant="text" label={t('customer.noRider.cancel')} loading={busy === 'noRider'} onPress={() => void run('noRider', () => api.noRider(id, 'CANCEL'))} />
                </>
              ) : null}
            </Card>
          ) : null}

          {tr?.cancellation ? (
            <Card style={styles.card}>
              <Text weight="semibold">{t(tr.cancellation.kind === 'FAILED' ? 'customer.cancelled.failedTitle' : 'customer.cancelled.title')}</Text>
              {BigInt(tr.cancellation.fee.amountMinor) > 0n ? <Text>{t('customer.cancelled.fee', { amount: formatMoney(tr.cancellation.fee, locale) })}</Text> : null}
              {BigInt(tr.cancellation.refund.amountMinor) > 0n ? <Text>{t('customer.cancelled.refund', { amount: formatMoney(tr.cancellation.refund, locale) })}</Text> : null}
              {tr.cancellation.fault === 'MERCHANT' ? <Button variant="secondary" label={t('customer.cancelled.otherStores')} onPress={() => router.replace('/')} /> : null}
            </Card>
          ) : null}

          {code ? (
            <Card style={styles.card} accessibilityLiveRegion="polite">
              <Text weight="semibold">{code.kind === 'PICKUP' ? t('customer.code.pickupTitle') : t('customer.code.title')}</Text>
              <Text variant="display" style={styles.code} accessibilityLabel={code.code.split('').join(' ')}>
                {code.code}
              </Text>
              <Text tone="secondary">{code.used ? t('customer.code.used') : code.kind === 'PICKUP' ? t('customer.code.pickupHelp') : t('customer.code.help')}</Text>
            </Card>
          ) : null}

          {tr?.rider ? (
            <Card style={styles.card}>
              <Text weight="semibold">{t('customer.order.rider', { name: tr.rider.firstName ?? t('customer.order.riderUnnamed') })}</Text>
              {riderActive && (tr.rider.location || o.dropoff) ? (
                <TileMap
                  points={[
                    ...(tr.rider.location ? [{ id: 'rider', ...tr.rider.location, mark: t('customer.map.riderMark'), tone: (tr.rider.stale ? 'pending' : 'navy') as MapPoint['tone'] }] : []),
                    ...(o.dropoff ? [{ id: 'home', ...o.dropoff.location, mark: t('customer.map.homeMark'), tone: 'gold' as const }] : []),
                  ]}
                  line={tr.rider.location && o.dropoff ? ['rider', 'home'] : null}
                  tileUrl={mapTiles}
                  attribution={mapAttribution}
                  accessibilityLabel={t('customer.map.label')}
                />
              ) : null}
              <Text tone={tr.rider.stale ? 'error' : 'secondary'}>
                {tr.rider.locationAt ? t(tr.rider.stale ? 'customer.order.riderStale' : 'customer.order.riderSeen', { time: formatTime(tr.rider.locationAt, locale) }) : t('customer.order.riderNoPosition')}
              </Text>
              {tr.arrivedAt && !done ? <StatusBadge kind="success" label={t('customer.order.riderArrived', { time: formatTime(tr.arrivedAt, locale) })} /> : null}
              {riderActive ? (
                <>
                  <View style={screenStyles.row}>
                    <Text style={styles.flex}>{t('customer.share.label')}</Text>
                    <Switch value={sharing !== 'off' && sharing !== 'denied'} onValueChange={toggleShare} accessibilityLabel={t('customer.share.label')} />
                  </View>
                  <Text variant="bodySmall" tone={sharing === 'denied' ? 'error' : 'secondary'}>
                    {sharing === 'denied' ? t('customer.share.denied') : sharing === 'on' ? t('customer.share.on') : t('customer.share.help')}
                  </Text>
                  <Button variant="secondary" label={t('customer.order.callRider')} loading={busy === 'call-RIDER'} onPress={() => void callTo('RIDER')} />
                </>
              ) : null}
            </Card>
          ) : null}

          {pending.map((c) => {
            const item = o.items.find((i) => i.id === c.orderItemId);
            return (
              <Card key={c.id} style={styles.card}>
                <Text weight="semibold">{t('customer.change.title', { item: item ? name(item.name, locale) : '' })}</Text>
                {c.substitute ? (
                  <Text>
                    {t('customer.change.substitute', { item: name(c.substitute.name, locale), price: formatMoney(c.substitute.lineTotal, locale) })}
                  </Text>
                ) : (
                  <Text>{t('customer.change.noSubstitute')}</Text>
                )}
                <Text variant="bodySmall" tone="secondary">
                  {t('customer.change.default', { time: formatTime(c.expiresAt, locale), action: t(`customer.missing.${c.defaultAction}`) })}
                </Text>
                {c.substitute ? <Button variant="secondary" label={t('customer.change.accept')} loading={busy === `${c.id}S`} onPress={() => void run(`${c.id}S`, () => api.answer(id, c.id, 'SUBSTITUTE'))} /> : null}
                <Button variant="secondary" label={t('customer.change.remove')} loading={busy === `${c.id}R`} onPress={() => void run(`${c.id}R`, () => api.answer(id, c.id, 'REMOVE'))} />
                <Button variant="text" label={t('customer.change.cancel')} loading={busy === `${c.id}C`} onPress={() => void run(`${c.id}C`, () => api.answer(id, c.id, 'CANCEL'))} />
              </Card>
            );
          })}

          <Card style={styles.card}>
            {o.items.map((i) => (
              <View key={i.id ?? i.productId} style={screenStyles.row}>
                <Text style={[styles.flex, i.status === 'REMOVED' ? styles.strike : null]}>
                  {i.quantity} × {name(i.name, locale)}
                  {i.status === 'SUBSTITUTED' ? ` (${t('customer.order.replaced')})` : ''}
                  {choices(i, locale) ? (
                    <Text variant="bodySmall" tone="secondary">
                      {'\n'}
                      {choices(i, locale)}
                    </Text>
                  ) : null}
                </Text>
                <Text tone="secondary">{formatMoney(i.lineTotal, locale)}</Text>
              </View>
            ))}
            <View style={[screenStyles.row, screenStyles.divider]}>
              <Text weight="semibold">{t('customer.quote.total')}</Text>
              <Text weight="semibold">{formatMoney(o.amountDue, locale)}</Text>
            </View>
            <Text variant="bodySmall" tone="secondary">
              {t(`customer.pay.${o.paymentMethod}` as Parameters<typeof t>[0])}
            </Text>
          </Card>

          {o.proofPhoto && token ? (
            <Card style={styles.card}>
              <Text weight="semibold">{t('customer.order.proof')}</Text>
              <Image source={{ uri: `${auth.baseUrl}/v1/orders/${id}/proof-photo`, headers: { authorization: `Bearer ${token}` } }} style={styles.proof} resizeMode="cover" accessibilityLabel={t('customer.order.proof')} />
            </Card>
          ) : null}

          {unavailable.length > 0 ? <Text tone="error">{t('customer.order.unavailable', { items: unavailable.join(', ') })}</Text> : null}
          {preview ? (
            <Card style={styles.card} accessibilityLiveRegion="polite">
              {preview.allowed ? (
                <>
                  <Text weight="semibold">{t('customer.cancel.confirmTitle')}</Text>
                  <Text>{BigInt(preview.fee.amountMinor) > 0n ? t('customer.cancel.withFee', { fee: formatMoney(preview.fee, locale), refund: formatMoney(preview.refund, locale) }) : t('customer.cancel.free', { refund: formatMoney(preview.refund, locale) })}</Text>
                  <Button label={t('customer.cancel.confirm')} loading={busy === 'cancel'} onPress={() => void run('cancel', async () => { await api.cancel(o); setPreview(null); })} />
                </>
              ) : (
                <Text>{t('customer.cancel.notAllowed')}</Text>
              )}
              <Button variant="text" label={t('customer.cancel.keep')} onPress={() => setPreview(null)} />
            </Card>
          ) : !done && status !== 'PICKED_UP' ? (
            <Button variant="text" label={t('customer.order.cancel')} loading={busy === 'preview'} onPress={() => void run('preview', async () => setPreview(await api.cancellationPreview(id)))} />
          ) : null}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[2] },
  step: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], minHeight: 28 },
  code: { letterSpacing: 8, textAlign: 'center' },
  flex: { flex: 1 },
  strike: { textDecorationLine: 'line-through' },
  proof: { height: 220, borderRadius: radius.md, backgroundColor: colors.border.subtle },
});

/** The variant and options the customer chose, as one short line. */
function choices(i: { variant?: { options: Array<{ value: string }> } | null; options: Array<{ name: { fr: string; en: string } }> }, locale: string): string {
  return [...(i.variant?.options.map((v) => v.value) ?? []), ...i.options.map((m) => name(m.name, locale))].join(' · ');
}
