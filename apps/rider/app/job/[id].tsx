import { useState } from 'react';
import { Image, StyleSheet, TextInput, View } from 'react-native';
import { router, useLocalSearchParams } from 'expo-router';
import * as ImagePicker from 'expo-image-picker';
import { manipulateAsync, SaveFormat } from 'expo-image-manipulator';
import { AuthError } from '@yetari/api-client';
import { Button, Card, ErrorNotice, Field, Screen, StatusBadge, Text, colors, errorText, formatMoney, formatTime, radius, spacing, useAccount, useLive, useResource } from '@yetari/ui/native';
import { auth } from '../../src/account';
import { call, name, navigateTo, rider, type RiderJob } from '../../src/rider';

const PHOTO_WIDTH = 1024; // not-a-rule: upload size for weak data (§12); the server re-encodes to WebP
const PHOTO_QUALITY = 0.6; // not-a-rule: JPEG quality before upload

/** Address block with the two big actions a rider needs: navigate and call (§2). */
function Stop({ title, stop, who }: { title: string; stop: NonNullable<RiderJob['pickup']>; who: string }) {
  const { t, locale } = useAccount();
  return (
    <Card style={styles.card}>
      <Text weight="semibold" tone="secondary">
        {title}
      </Text>
      <Text variant="mission">{stop.storeName ?? stop.contactName}</Text>
      <Text variant="title">{stop.landmark}</Text>
      <Text tone="secondary">
        {stop.quartier} · {name(stop.zoneName, locale)}
        {stop.details ? ` · ${stop.details}` : ''}
      </Text>
      <View style={styles.pair}>
        <Button variant="secondary" size="large" label={t('rider.job.navigate')} onPress={() => navigateTo(stop.location, stop.landmark)} style={styles.flex} />
        <Button variant="secondary" size="large" label={t('rider.job.call', { who })} onPress={() => call(stop.contactPhone)} style={styles.flex} />
      </View>
    </Card>
  );
}

/**
 * Active job (§2B.4 large text and buttons): go to the store, confirm pickup,
 * go to the customer, take the delivery code, optional proof photo, cash
 * if collected at the door, or report a failure with its reason.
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

  useLive(me.data ? `user:${me.data.user.id}` : null, ['job.changed'], (h) => {
    if (h.resync || h.orderId === id) void job.reload();
  });

  const run = async (label: string, fn: () => Promise<unknown>) => {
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
      await job.reload();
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
      {atStore && j.pickup ? <Stop title={t('rider.job.pickupAt')} stop={j.pickup} who={t('rider.job.store')} /> : null}
      {atStore && s !== 'READY_FOR_PICKUP' ? (
        <StatusBadge kind="pending" label={j.estimatedReadyAt ? t('rider.job.readyAt', { time: formatTime(j.estimatedReadyAt, locale) }) : t('rider.job.notReady')} />
      ) : null}
      {(onTheWay || finished) && j.dropoff ? <Stop title={t('rider.job.deliverTo')} stop={j.dropoff} who={t('rider.job.customer')} /> : null}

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
          {failing ? (
            <Card style={styles.card}>
              <Field label={t('rider.job.failReason')} value={reason} onChangeText={setReason} multiline />
              <Button variant="secondary" label={t('rider.job.failConfirm')} disabled={reason.trim().length < 3} loading={busy === 'fail'} onPress={() => void run('fail', () => rider.fail(id, reason.trim()))} />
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

const styles = StyleSheet.create({
  card: { gap: spacing[3] },
  pair: { flexDirection: 'row', gap: spacing[2] },
  flex: { flex: 1 },
  code: { borderWidth: 1.5, borderColor: colors.brand.navy, borderRadius: radius.md, minHeight: 64, fontSize: 32, letterSpacing: 10, textAlign: 'center', color: colors.text.primary },
  photo: { height: 180, borderRadius: radius.md },
});
