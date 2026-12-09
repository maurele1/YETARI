import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, EmptyNotice, ErrorNotice, Screen, StatusBadge, Text, errorText, formatMoney, formatTime, screenStyles, spacing, useAccount, useLive, useResource, useSecondsLeft } from '@yetari/ui/native';
import { auth } from '../src/account';
import { rider, type RiderOffer } from '../src/rider';
import { useLocationSender } from '../src/useLocationSender';

const km = (m: number, locale: string) => (m / 1000).toLocaleString(locale, { maximumFractionDigits: 1 });

function Offer({ offer, onDone }: { offer: RiderOffer; onDone: (accepted: boolean) => void }) {
  const { t, locale } = useAccount();
  const left = useSecondsLeft(offer.expiresAt);
  const [busy, setBusy] = useState<'accept' | 'reject' | null>(null);
  const [error, setError] = useState<unknown>(null);
  const p = offer.preview;
  const act = async (kind: 'accept' | 'reject') => {
    setBusy(kind);
    try {
      if (kind === 'accept') await rider.accept(offer.id);
      else await rider.reject(offer.id);
      onDone(kind === 'accept');
    } catch (e) {
      setError(e);
      onDone(false);
    } finally {
      setBusy(null);
    }
  };
  return (
    <Card style={styles.card} accessibilityLiveRegion="polite">
      <View style={screenStyles.row}>
        <Text variant="mission">{t('rider.offer.title')}</Text>
        <StatusBadge kind="pending" label={t('rider.offer.left', { seconds: left })} />
      </View>
      <Text variant="title">{t('rider.offer.from', { place: p.storeName ?? p.pickupArea ?? '' })}</Text>
      <Text tone="secondary">{t('rider.offer.route', { from: p.pickupArea ?? '—', to: p.dropoffArea ?? '—' })}</Text>
      {p.distanceToPickupMeters != null ? (
        <Text>{t('rider.offer.toPickup', { km: km(p.distanceToPickupMeters, locale), minutes: Math.max(1, Math.round((p.etaToPickupSeconds ?? 0) / 60)) })}</Text>
      ) : null}
      {p.tripDistanceMeters != null ? <Text>{t('rider.offer.trip', { km: km(p.tripDistanceMeters, locale) })}</Text> : null}
      <Text tone="secondary">{t('rider.offer.items', { n: p.itemCount })}</Text>
      {p.earnings ? <Text variant="title">{t('rider.offer.earnings', { amount: formatMoney(p.earnings, locale) })}</Text> : null}
      {p.amountToCollect ? <Text>{t('rider.job.collect', { amount: formatMoney(p.amountToCollect, locale) })}</Text> : null}
      {p.ageCheckRequired ? <Text tone="error">{t('rider.job.ageCheck')}</Text> : null}
      {error ? <Text tone="error">{errorText(t, error)}</Text> : null}
      <Button size="large" label={t('rider.offer.accept')} loading={busy === 'accept'} disabled={left === 0} onPress={() => void act('accept')} />
      <Button variant="secondary" label={t('rider.offer.reject')} loading={busy === 'reject'} disabled={left === 0} onPress={() => void act('reject')} />
    </Card>
  );
}

/** Rider home (§9): availability and approval, position freshness, offers with their countdown and preview (§16.23), the active job. */
export default function Home() {
  const { t, locale } = useAccount();
  const me = useResource(() => auth.me(), []);
  const status = useResource(() => rider.status(), []);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const s = status.data;
  const sending = useLocationSender(s?.availability === 'ONLINE');

  useLive(me.data ? `user:${me.data.user.id}` : null, ['offer.new', 'job.changed'], () => void status.reload());

  const toggle = async () => {
    if (!s) return;
    setBusy(true);
    setError(null);
    try {
      await rider.setAvailability(s.availability === 'ONLINE' ? 'OFFLINE' : 'ONLINE');
      await status.reload();
    } catch (e) {
      setError(e);
    } finally {
      setBusy(false);
    }
  };

  const online = s?.availability === 'ONLINE';
  const job = s?.activeJob;
  return (
    <Screen
      title={t('rider.title')}
      subtitle={t('rider.tagline')}
      header={<Button variant="secondary" label={t('common.settings')} onPress={() => router.push('/settings')} style={styles.settings} />}
      refreshing={status.loading}
      onRefresh={status.reload}
      footer={
        s && !job ? (
          s.blockedBy && !online ? undefined : online ? (
            <Button variant="secondary" size="large" label={t('rider.goOffline')} loading={busy} onPress={toggle} />
          ) : (
            <Button size="large" label={t('rider.goOnline')} loading={busy} onPress={toggle} />
          )
        ) : job ? (
          <Button size="large" label={t('rider.job.open', { number: job.number })} onPress={() => router.push({ pathname: '/job/[id]', params: { id: job.orderId } })} />
        ) : undefined
      }
    >
      {status.error ? <ErrorNotice message={errorText(t, status.error)} retryLabel={t('common.retry')} onRetry={status.reload} /> : null}
      {error ? <ErrorNotice message={errorText(t, error)} /> : null}
      {s ? (
        <Card style={styles.card}>
          <StatusBadge kind={online ? 'success' : 'pending'} label={online ? t('rider.online') : t('rider.offline')} />
          {s.blockedBy ? <Text tone="error">{t(`rider.blocked.${s.blockedBy}`)}</Text> : null}
          {online && sending === 'foreground' ? <Text tone="secondary">{t('rider.location.foregroundOnly')}</Text> : null}
          {online ? (
            <Text tone={s.stale || sending === 'denied' ? 'error' : 'secondary'}>
              {sending === 'denied'
                ? t('rider.location.denied')
                : s.locationAt
                  ? t(s.stale ? 'rider.location.stale' : 'rider.location.sent', { time: formatTime(s.locationAt, locale) })
                  : t('rider.location.none')}
            </Text>
          ) : (
            <Text tone="secondary">{t('rider.offlineHelp')}</Text>
          )}
        </Card>
      ) : null}
      {job ? (
        <Card style={styles.card}>
          <Text variant="title">{t('rider.job.current', { number: job.number })}</Text>
          <Text tone="secondary">{t(`rider.job.status.${job.fulfilmentStatus}` as Parameters<typeof t>[0])}</Text>
        </Card>
      ) : null}
      {(s?.offers ?? []).map((o) => (
        <Offer key={o.id} offer={o} onDone={(accepted) => (accepted ? router.push({ pathname: '/job/[id]', params: { id: o.orderId } }) : void status.reload())} />
      ))}
      {online && !job && (s?.offers ?? []).length === 0 ? <EmptyNotice message={t('rider.offer.none')} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[3] },
  settings: { alignSelf: 'flex-start', marginTop: spacing[2] },
});
