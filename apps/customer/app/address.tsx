import { useState } from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { router } from 'expo-router';
import { Button, Card, ErrorNotice, Field, Screen, Text, colors, errorText, spacing, useAccount, usePersistentState, useResource } from '@yetari/ui/native';
import { AddressForm, addressReady, type AddressDraft } from '../src/AddressForm';
import { api, drafts, type Address, type AddressCheck } from '../src/api';
import { usePlace } from '../src/place';

/** Choose a saved address or add one; the city decides which stores show. */
export default function AddressScreen() {
  const { t } = useAccount();
  const { setPlace } = usePlace();
  const saved = useResource(() => api.addresses(), []);
  const [draft, setDraft] = usePersistentState<AddressDraft>(drafts, 'yetari.draft.address', {});
  const [check, setCheck] = useState<AddressCheck | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<unknown>(null);

  const choose = (a: Address) => {
    if (!a.cityId || !a.inZone) return;
    setPlace({ cityId: a.cityId, zoneName: null, addressId: a.id, label: a.label || a.landmark });
    back();
  };
  const back = () => (router.canGoBack() ? router.back() : router.replace('/'));

  const save = async () => {
    if (!addressReady(draft, check)) return;
    setSaving(true);
    try {
      const a = await api.saveAddress({ ...draft, pinSource: draft.pinSource ?? 'GPS' });
      setDraft({});
      choose(a);
    } catch (e) {
      setError(e);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Screen
      title={t('customer.address.title')}
      back={{ label: t('common.back'), onPress: back }}
      refreshing={saved.loading}
      onRefresh={saved.reload}
      footer={<Button label={t('customer.address.save')} disabled={!addressReady(draft, check)} loading={saving} onPress={save} />}
    >
      {saved.error ? <ErrorNotice message={errorText(t, saved.error)} retryLabel={t('common.retry')} onRetry={saved.reload} /> : null}
      {(saved.data ?? []).length > 0 ? (
        <Card style={styles.card}>
          <Text variant="title">{t('customer.address.saved')}</Text>
          {(saved.data ?? []).map((a) => (
            <Pressable key={a.id} accessibilityRole="button" onPress={() => choose(a)} disabled={!a.inZone} style={styles.row}>
              <Text weight="semibold">{a.label || a.quartier}</Text>
              <Text variant="bodySmall" tone={a.inZone ? 'secondary' : 'error'}>
                {a.inZone ? a.landmark : t('customer.address.outOfZone')}
              </Text>
            </Pressable>
          ))}
        </Card>
      ) : null}
      <Text variant="title">{t('customer.address.new')}</Text>
      <Field label={t('customer.address.label')} placeholder={t('customer.address.labelHint')} value={draft.label ?? ''} onChangeText={(v) => setDraft({ ...draft, label: v })} />
      <AddressForm draft={draft} onChange={setDraft} check={check} onCheck={setCheck} />
      {error ? <ErrorNotice message={errorText(t, error)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[2] },
  row: { minHeight: 48, justifyContent: 'center', borderTopWidth: 1, borderTopColor: colors.border.subtle, paddingTop: spacing[2] },
});
