import { useEffect, useState } from 'react';
import { Image, StyleSheet, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import * as Location from 'expo-location';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { AuthError } from '@yetari/api-client';
import { Button, Card, Chip, ErrorNotice, Field, Screen, StatusBadge, Text, TileMap, colors, errorText, formatMoney, formatTime, radius, spacing, useAccount, useLive, useResource, useSecondsLeft, type MapPoint } from '@yetari/ui/native';
import { auth } from '../../src/account';
import { FAIL_REASONS, mapAttribution, mapTiles, name, navigateTo, rider, type FailReason, type JobStop } from '../../src/rider';

const PHOTO_WIDTH = 1024; // not-a-rule: upload size for weak data (§12); the server re-encodes to WebP
const PHOTO_QUALITY = 0.6; // not-a-rule: JPEG quality before upload

/**
 * A stop with the two big actions a rider needs (§2, §16.23): navigate (the
 * phone's own maps app) and call through the server, which only gives the
 * number while the job is active and logs it (§16.6).
 */
function Stop({ title, stop, arrivedAt, onCall, calling, canCall }: { title: string; stop: JobStop; arrivedAt: string | null; onCall: () => void; calling: boolean; canCall: boolean }) {
  const { t, locale } = useAccount();
  return (
    <Card style={styles.card}>
      <Text weight="semibold" tone="secondary">
        {title}
      </Text>
      <Text variant="mission">{stop.name}</Text>
      <Text variant="title">{stop.landmark}</Text>
      <Text tone="secondary">
        {stop.quartier} · {name(stop.zoneName, locale)}
        {stop.details ? ` · ${stop.details}` : ''}
      </Text>
      {stop.approximate ? <Text tone="error">{t('rider.job.approximate')}</Text> : null}
      {arrivedAt ? <StatusBadge kind="success" label={t('rider.job.arrived', { time: formatTime(arrivedAt, locale) })} /> : null}
      {arrivedAt && stop.approximate ? <Text weight="semibold">{t('rider.job.arrivedApproximate')}</Text> : null}
      <View style={styles.pair}>
        <Button variant="secondary" size="large" label={t('rider.job.navigate')} onPress={() => navigateTo(stop.location, stop.landmark)} style={styles.flex} />
        {canCall ? <Button variant="secondary" size="large" label={t('rider.job.callShort')} loading={calling} onPress={onCall} style={styles.flex} /> : null}
      </View>
    </Card>
  );
}

/**
 * Active job (§2B.4 large text and buttons): go to the store, confirm pickup,
 * go to the customer, take the delivery code, optional proof photo, cash
 * if collected at the door, report a problem (unreachable recipient with the
 * wait at the door, address, incident) or a failure with its coded reason (§16.27).
 */
export default function JobScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { t, locale } = useAccount();
  const job = useResource(() => rider.job(id), [id]);
  const me = useResource(() => auth.me(), []);
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<unknown>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [photo, setPhoto] = useState<string | null>(null);
  const [failing, setFailing] = useState(false);
  const [reason, setReason] = useState('');
  const [reasonCode, setReasonCode] = useState<FailReason>('OTHER');

  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  useEffect(() => {
    void (async () => {
      const pos = (await Location.getLastKnownPositionAsync().catch(() => null)) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }).catch(() => null));
      if (pos) setHere({ lat: pos.coords.latitude, lng: pos.coords.longitude });
    })();
  }, [job.data?.version, job.data?.route?.distanceMeters]);

  useLive(me.data ? `user:${me.data.user.id}` : null, ['job.changed', 'job.location'], (h) => {
    if (h.resync || h.orderId === id) void job.reload();
  });

  const run = async (label: string, fn: () => Promise<unknown>, reload = true) => {
    setBusy(label);
    setError(null);
    setMessage(null);
    try {
      await fn();
    } catch (e) {
      if (e instanceof AuthError && e.code === 'HANDOVER_CODE_WRONG') setMessage(t('rider.job.codeWrong', { n: Number(e.details.attemptsLeft ?? 0) }));
      else setError(e);
    } finally {
      setBusy(null);
      if (reload) await job.reload();
    }
  };

  const takePhoto = () =>
    run('photo', async () => {
      const perm = await ImagePicker.requestCameraPermissionsAsync();
      if (!perm.granted) throw new AuthError(0, 'CAMERA_DENIED');
      const shot = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 1 });
      if (shot.canceled || !shot.assets[0]) return;
      const small = await manipulateAsync(shot.assets[0].uri, [{ resize: { width: PHOTO_WIDTH } }], { compress: PHOTO_QUALITY, format: SaveFormat.JPEG });
      await rider.proofPhoto(id, small.uri);
      setPhoto(small.uri);
    });

  const deliver = () =>
    run('deliver', async () => {
      const r = await rider.deliver(id, code.trim());
      setCode('');
      setMessage(r.pending ? t(`rider.job.pending.${r.pending}` as Parameters<typeof t>[0]) || t('rider.job.codeOkPending') : t('rider.job.delivered'));
    });

  const j = job.data;
  if (!j) {
    return (
      <Screen title={t('customer.store.loading')} back={{ label: t('common.back'), onPress: () => router.back() }}>
        {job.error ? <ErrorNotice message={errorText(t, job.error)} retryLabel={t('common.retry')} onRetry={job.reload} /> : null}
      </Screen>
    );
  }
  const s = j.fulfilmentStatus;
  const atStore = s === 'MERCHANT_ACCEPTED' || s === 'PREPARING' || s === 'READY_FOR_PICKUP' || s === 'PLACED';
  const onTheWay = s === 'PICKED_UP';
  const finished = s === 'DELIVERED' || s === 'FAILED' || s === 'CANCELLED';
  const needsPhoto = j.proofPhotoRequired && !j.proofPhoto;
  const target = atStore ? j.pickup : onTheWay ? j.dropoff : null;
  const reported = (kind: string) => j.issues.find((i) => i.kind === kind);
  const unreachable = reported('RECIPIENT_UNREACHABLE');
  const points: MapPoint[] = [];
  if (here && !finished) points.push({ id: 'me', ...here, mark: t('rider.map.meMark'), tone: 'navy' });
  if (target) points.push({ id: 'target', ...target.location, mark: atStore ? t('rider.map.pickupMark') : t('rider.map.dropoffMark'), tone: 'gold' });
  if (onTheWay && j.customerLive) points.push({ id: 'live', ...j.customerLive.location, mark: t('rider.map.liveMark'), tone: 'success' });
  const callStop = (to: 'PICKUP' | 'DROPOFF') => void run(`call-${to}`, () => rider.call(id, to), false);

  let primary: { key: string; label: string; onPress: () => void; disabled?: boolean } | null = null;
  if (atStore) primary = { key: 'pickup', label: t('rider.job.pickedUp'), onPress: () => void run('pickup', () => rider.pickup(j)), disabled: s !== 'READY_FOR_PICKUP' };
  else if (onTheWay && j.amountToCollect && !j.handoverVerified) primary = { key: 'deliver', label: t('rider.job.checkCode'), onPress: () => void deliver(), disabled: code.trim().length < 4 || needsPhoto };
  else if (onTheWay) primary = { key: 'deliver', label: j.handoverVerified ? t('rider.job.finish') : t('rider.job.checkCode'), onPress: () => void deliver(), disabled: (!j.handoverVerified && code.trim().length < 4) || needsPhoto };
  else if (finished) primary = { key: 'home', label: t('rider.job.backHome'), onPress: () => router.replace('/') };

  return (
    <Screen
      title={t('rider.job.title', { number: j.number })}
      subtitle={t(`rider.job.status.${s}` as Parameters<typeof t>[0])}
      back={{ label: t('common.back'), onPress: () => (router.canGoBack() ? router.back() : router.replace('/')) }}
      refreshing={job.loading}
      onRefresh={job.reload}
      footer={primary ? <Button size="large" label={primary.label} loading={busy === primary.key} disabled={primary.disabled} onPress={primary.onPress} /> : undefined}
    >
      {error ? <ErrorNotice message={errorText(t, error)} /> : null}
      {message ? (
        <Text variant="title" accessibilityLiveRegion="polite">
          {message}
        </Text>
      ) : null}
      {target && points.length > 0 ? (
        <Card style={styles.card}>
          <TileMap
            points={points}
            area={target.approximate ? (target.area?.coordinates ?? null) : null}
            line={points.some((p) => p.id === 'me') ? ['me', 'target'] : null}
            tileUrl={mapTiles}
            attribution={mapAttribution}
            accessibilityLabel={t('rider.map.label', { place: target.landmark })}
          />
          <Text variant="bodySmall" tone="secondary">
            {t('rider.map.legend')}
            {onTheWay && j.customerLive ? ` ${t('rider.map.legendLive', { time: formatTime(j.customerLive.locationAt, locale) })}` : ''}
          </Text>
          {j.route ? (
            <Text weight="semibold">
              {t(j.route.fallback ? 'rider.job.routeApprox' : 'rider.job.route', {
                km: (j.route.distanceMeters / 1000).toLocaleString(locale, { maximumFractionDigits: 1 }),
                minutes: Math.max(1, Math.round(j.route.durationSeconds / 60)),
              })}
            </Text>
          ) : null}
        </Card>
      ) : null}
      {atStore && j.pickup ? <Stop title={t('rider.job.pickupAt')} stop={j.pickup} arrivedAt={j.arrivedAtPickupAt} canCall={j.canCall} calling={busy === 'call-PICKUP'} onCall={() => callStop('PICKUP')} /> : null}
      {atStore && s !== 'READY_FOR_PICKUP' ? (
        <StatusBadge kind="pending" label={j.estimatedReadyAt ? t('rider.job.readyAt', { time: formatTime(j.estimatedReadyAt, locale) }) : t('rider.job.notReady')} />
      ) : null}
      {(onTheWay || finished) && j.dropoff ? (
        <Stop title={t('rider.job.deliverTo')} stop={j.dropoff} arrivedAt={j.arrivedAtDropoffAt} canCall={j.canCall} calling={busy === 'call-DROPOFF'} onCall={() => callStop('DROPOFF')} />
      ) : null}
      {finished && !j.dropoff ? <Text tone="secondary">{t('rider.job.placesHidden')}</Text> : null}

      <Card style={styles.card}>
        <Text weight="semibold">{t('rider.job.items')}</Text>
        {j.items.map((i, n) => (
          <Text key={n} variant="title">
            {i.quantity} × {name(i.name, locale)}
            {i.options ? ` (${i.options})` : ''}
          </Text>
        ))}
        {j.ageCheckRequired && !j.ageChecked ? <Text tone="error">{t('rider.job.ageCheck')}</Text> : null}
      </Card>

      {onTheWay ? (
        <>
          {j.amountToCollect ? (
            <Card style={styles.card}>
              <Text variant="title">{t('rider.job.collect', { amount: formatMoney(j.amountToCollect, locale) })}</Text>
              <Button variant="secondary" size="large" label={t('rider.job.cashCollected')} loading={busy === 'cash'} onPress={() => void run('cash', () => rider.cashCollected(id))} />
            </Card>
          ) : null}
          <Card style={styles.card}>
            <Text weight="semibold">{j.proofPhotoRequired ? t('rider.job.photoRequired') : t('rider.job.photoOptional')}</Text>
            {photo ? <Image source={{ uri: photo }} style={styles.photo} accessibilityLabel={t('rider.job.photoTaken')} /> : null}
            {j.proofPhoto ? <StatusBadge kind="success" label={t('rider.job.photoTaken')} /> : null}
            <Button variant="secondary" size="large" label={j.proofPhoto ? t('rider.job.photoAgain') : t('rider.job.photo')} loading={busy === 'photo'} onPress={() => void takePhoto()} />
          </Card>
          {!j.handoverVerified ? (
            <Card style={styles.card}>
              <Text weight="semibold">{t('rider.job.codeTitle')}</Text>
              <TextInput value={code} onChangeText={(v) => setCode(v.replace(/\D/g, ''))} keyboardType="number-pad" maxLength={8} style={styles.code} accessibilityLabel={t('rider.job.codeTitle')} />
              <Text variant="bodySmall" tone="secondary">
                {t('rider.job.codeHelp')}
              </Text>
            </Card>
          ) : (
            <StatusBadge kind="success" label={t('rider.job.codeOk')} />
          )}
          <Card style={styles.card}>
            <Text weight="semibold">{t('rider.issue.title')}</Text>
            {unreachable ? <WaitAtDoor dueAt={unreachable.dueAt} /> : <Button variant="secondary" size="large" label={t('rider.issue.unreachable')} loading={busy === 'unreachable'} onPress={() => void run('unreachable', () => rider.report(id, 'RECIPIENT_UNREACHABLE'))} />}
            {reported('WRONG_ADDRESS') ? <StatusBadge kind="pending" label={t('rider.issue.addressSent')} /> : <Button variant="secondary" label={t('rider.issue.address')} loading={busy === 'address'} onPress={() => void run('address', () => rider.report(id, 'WRONG_ADDRESS'))} />}
            {reported('RIDER_INCIDENT') ? <StatusBadge kind="pending" label={t('rider.issue.incidentSent')} /> : <Button variant="text" label={t('rider.issue.incident')} loading={busy === 'incident'} onPress={() => void run('incident', () => rider.report(id, 'RIDER_INCIDENT'))} />}
          </Card>
          {failing ? (
            <Card style={styles.card}>
              <Text weight="semibold">{t('rider.job.failWhy')}</Text>
              <View style={styles.chips}>
                {FAIL_REASONS.map((r) => (
                  <Chip key={r} label={t(`rider.fail.${r}`)} selected={reasonCode === r} onPress={() => setReasonCode(r)} />
                ))}
              </View>
              <Field label={t('rider.job.failReason')} value={reason} onChangeText={setReason} multiline />
              <Button variant="secondary" label={t('rider.job.failConfirm')} disabled={reason.trim().length < 3} loading={busy === 'fail'} onPress={() => void run('fail', () => rider.fail(id, reason.trim(), reasonCode))} />
              <Button variant="text" label={t('common.cancel')} onPress={() => setFailing(false)} />
            </Card>
          ) : (
            <Button variant="text" label={t('rider.job.fail')} onPress={() => setFailing(true)} />
          )}
        </>
      ) : null}
    </Screen>
  );
}

/** The wait at the door before an unreachable recipient's delivery can be failed (§16.27). */
function WaitAtDoor({ dueAt }: { dueAt: string | null }) {
  const { t } = useAccount();
  const left = useSecondsLeft(dueAt);
  if (!dueAt || left === 0) return <StatusBadge kind="pending" label={t('rider.issue.waitOver')} />;
  const m = Math.floor(left / 60); // not-a-rule: seconds per minute
  return <Text variant="title" accessibilityLiveRegion="polite">{t('rider.issue.waiting', { time: `${m}:${String(left % 60).padStart(2, '0')}` })}</Text>;
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  card: { gap: spacing[3] },
  pair: { flexDirection: 'row', gap: spacing[2] },
  flex: { flex: 1 },
  code: { borderWidth: 1.5, borderColor: colors.brand.navy, borderRadius: radius.md, minHeight: 64, fontSize: 32, letterSpacing: 10, textAlign: 'center', color: colors.text.primary },
  photo: { height: 180, borderRadius: radius.md },
});
