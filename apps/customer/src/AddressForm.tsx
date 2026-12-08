import { useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import * as Location from 'expo-location';
import { Button, Card, Field, StatusBadge, Text, errorText, spacing, useAccount } from '@yetari/ui/native';
import { api, name, type AddressCheck, type AddressInput } from './api';

export type AddressDraft = Partial<Omit<AddressInput, 'location'>> & { location?: { lat: number; lng: number } | null };

export const addressReady = (d: AddressDraft, check: AddressCheck | null): d is AddressInput =>
  Boolean(d.location && check?.inZone && d.landmark?.trim() && d.quartier?.trim() && d.contactName?.trim() && d.contactPhone?.trim());

/**
 * GPS pin + landmark + quartier (§2): "use my location" shows its accuracy,
 * the zone is checked with the server, and out-of-zone places are refused
 * with a clear message. No map in step 1.6 (light bundles on low-end phones).
 */
export function AddressForm({ draft, onChange, check, onCheck }: { draft: AddressDraft; onChange: (d: AddressDraft) => void; check: AddressCheck | null; onCheck: (c: AddressCheck | null) => void }) {
  const { t, locale } = useAccount();
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const set = (patch: AddressDraft) => onChange({ ...draft, ...patch });

  // A draft restored after a restart keeps its pin: check its zone again.
  useEffect(() => {
    if (draft.location && !check) api.checkAddress(draft.location, draft.accuracyMeters ?? null).then(onCheck, () => undefined);
  }, [draft.location?.lat, draft.location?.lng]);

  const locate = async () => {
    setLocating(true);
    setError(null);
    try {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) {
        setError(t('customer.address.locationDenied'));
        return;
      }
      const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
      const location = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      const accuracyMeters = pos.coords.accuracy == null ? null : Math.round(pos.coords.accuracy);
      onChange({ ...draft, location, accuracyMeters, pinSource: 'GPS' });
      const c = await api.checkAddress(location, accuracyMeters);
      onCheck(c);
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setLocating(false);
    }
  };

  return (
    <View style={styles.form}>
      <Card style={styles.card}>
        <Button variant="secondary" label={draft.location ? t('customer.address.relocate') : t('customer.address.useLocation')} loading={locating} onPress={locate} />
        {draft.location ? (
          <Text variant="bodySmall" tone="secondary">
            {draft.accuracyMeters != null ? t('customer.address.accuracy', { meters: draft.accuracyMeters }) : t('customer.address.pinSet')}
          </Text>
        ) : null}
        {check ? (
          check.inZone && check.zone ? (
            <StatusBadge kind="success" label={t('customer.address.inZone', { zone: name(check.zone.name, locale) })} />
          ) : (
            <StatusBadge kind="error" label={t('customer.address.outOfZone')} />
          )
        ) : null}
        {check?.lowAccuracy ? <Text tone="error">{t('customer.address.lowAccuracy')}</Text> : null}
        {error ? (
          <Text tone="error" accessibilityRole="alert">
            {error}
          </Text>
        ) : null}
      </Card>
      <Field label={t('customer.address.landmark')} placeholder={t('customer.address.landmarkHint')} value={draft.landmark ?? ''} onChangeText={(v) => set({ landmark: v })} multiline />
      <Field label={t('customer.address.quartier')} value={draft.quartier ?? ''} onChangeText={(v) => set({ quartier: v })} />
      <Field label={t('customer.address.details')} value={draft.details ?? ''} onChangeText={(v) => set({ details: v })} />
      <Field label={t('customer.address.contactName')} value={draft.contactName ?? ''} onChangeText={(v) => set({ contactName: v })} autoComplete="name" />
      <Field label={t('customer.address.contactPhone')} value={draft.contactPhone ?? ''} onChangeText={(v) => set({ contactPhone: v })} keyboardType="phone-pad" autoComplete="tel" />
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: spacing[3] },
  card: { gap: spacing[2] },
});
