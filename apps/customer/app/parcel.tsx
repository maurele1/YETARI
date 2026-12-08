import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { router } from 'expo-router';
import { AuthError } from '@yetari/api-client';
import { Button, Card, Chip, ErrorNotice, Field, Screen, Text, colors, errorText, screenStyles, spacing, useAccount, usePersistentState, useResource } from '@yetari/ui/native';
import { country } from '../src/account';
import { AddressForm, addressReady, type AddressDraft } from '../src/AddressForm';
import { api, drafts, newIdempotencyKey, type AddressCheck, type Quote, type QuoteRequest } from '../src/api';
import { QuoteSummary } from '../src/QuoteSummary';
import { Tabs } from '../src/Tabs';

const SIZES = ['SMALL', 'MEDIUM', 'LARGE', 'BULKY'] as const;

interface ParcelDraft {
  fromAddressId: string | null;
  to: AddressDraft;
  contentsCategory: string | null;
  description: string;
  declaredValue: string;
  sizeClass: (typeof SIZES)[number];
  fragile: boolean;
  insured: boolean;
  complies: boolean;
  pay: 'MTN_MOMO' | 'ORANGE_MONEY';
  attemptKey: string | null;
}
const empty: ParcelDraft = { fromAddressId: null, to: {}, contentsCategory: null, description: '', declaredValue: '', sizeClass: 'SMALL', fragile: false, insured: false, complies: false, pay: 'MTN_MOMO', attemptKey: null };

/**
 * Point-to-point parcel (§16.44): pickup from a saved address, recipient and
 * their address, declared contents and value, the prohibited list to confirm,
 * then the server's quote. The recipient gets the delivery code by SMS.
 */
export default function ParcelScreen() {
  const { t } = useAccount();
  const [d, setD] = usePersistentState<ParcelDraft>(drafts, 'yetari.draft.parcel', empty);
  const [check, setCheck] = useState<AddressCheck | null>(null);
  const [quote, setQuote] = useState<Quote | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);
  const saved = useResource(() => api.addresses(), []);
  const options = useResource(() => api.parcelOptions(country), []);
  const set = (patch: Partial<ParcelDraft>) => setD((x) => ({ ...x, ...patch }));
  // Any change to the form needs a fresh quote (the attempt key is not part of it).
  const formKey = JSON.stringify({ ...d, attemptKey: null });
  useEffect(() => setQuote(null), [formKey]);

  const value = d.declaredValue.replace(/\D/g, '');
  const ready = Boolean(d.fromAddressId && addressReady(d.to, check) && d.contentsCategory && value && d.complies);
  const request = (): QuoteRequest => ({
    type: 'PARCEL',
    fulfilmentMethod: 'DELIVERY',
    items: [],
    pickup: { addressId: d.fromAddressId! },
    dropoff: { ...(d.to as Required<AddressDraft>), pinSource: d.to.pinSource ?? 'GPS' } as QuoteRequest['dropoff'],
    parcel: { contentsCategory: d.contentsCategory!, description: d.description || null, declaredValueMinor: value, insured: d.insured, sizeClass: d.sizeClass, fragile: d.fragile, compliesWithRules: true, payer: 'SENDER' },
    paymentMethod: d.pay,
    tipMinor: '0',
    ageConfirmed: false,
    missingItemDefault: 'REMOVE',
  });

  const go = async () => {
    setBusy(true);
    setError(null);
    try {
      if (!quote) {
        const q = await api.quote(request());
        set({ attemptKey: newIdempotencyKey() });
        setQuote(q);
        return;
      }
      const key = d.attemptKey ?? newIdempotencyKey();
      const o = await api.order(quote.id, key);
      setD(empty);
      router.replace({ pathname: '/orders/[id]', params: { id: o.id } });
    } catch (e) {
      const fresh = e instanceof AuthError ? (e.details.quote as Quote | undefined) : undefined;
      if (fresh) setQuote(fresh);
      else setError(e);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Screen
      title={t('customer.parcel.title')}
      subtitle={t('customer.parcel.subtitle')}
      nav={<Tabs active="parcel" />}
      footer={<Button label={quote ? t('customer.parcel.send') : t('customer.cart.seeTotal')} disabled={!ready} loading={busy} onPress={go} />}
    >
      <Text variant="title">{t('customer.parcel.from')}</Text>
      {(saved.data ?? []).filter((a) => a.inZone).length === 0 ? (
        <Card style={styles.card}>
          <Text tone="secondary">{t('customer.parcel.needAddress')}</Text>
          <Button variant="secondary" label={t('customer.address.new')} onPress={() => router.push('/address')} />
        </Card>
      ) : (
        <View style={screenStyles.wrap}>
          {(saved.data ?? [])
            .filter((a) => a.inZone)
            .map((a) => (
              <Chip key={a.id} label={a.label ? `${a.label} · ${a.quartier}` : a.quartier} selected={d.fromAddressId === a.id} onPress={() => set({ fromAddressId: a.id })} />
            ))}
        </View>
      )}

      <Text variant="title">{t('customer.parcel.to')}</Text>
      <AddressForm draft={d.to} onChange={(to) => set({ to })} check={check} onCheck={setCheck} />
      <Text variant="bodySmall" tone="secondary">
        {t('customer.parcel.recipientHelp')}
      </Text>

      <Text variant="title">{t('customer.parcel.contents')}</Text>
      <View style={screenStyles.wrap}>
        {(options.data?.contentCategories ?? []).map((c) => (
          <Chip key={c} label={t(`customer.parcel.category.${c}` as Parameters<typeof t>[0]) || c} selected={d.contentsCategory === c} onPress={() => set({ contentsCategory: c })} />
        ))}
      </View>
      <Field label={t('customer.parcel.description')} value={d.description} onChangeText={(v) => set({ description: v })} />
      <Field label={t('customer.parcel.value')} value={d.declaredValue} onChangeText={(v) => set({ declaredValue: v.replace(/\D/g, '') })} keyboardType="number-pad" />
      <Text weight="semibold">{t('customer.parcel.size')}</Text>
      <View style={screenStyles.wrap}>
        {SIZES.map((s) => (
          <Chip key={s} label={t(`customer.parcel.sizeClass.${s}`)} selected={d.sizeClass === s} onPress={() => set({ sizeClass: s })} />
        ))}
      </View>
      <View style={screenStyles.wrap}>
        <Chip label={t('customer.parcel.fragile')} selected={d.fragile} onPress={() => set({ fragile: !d.fragile })} />
        <Chip label={t('customer.parcel.insured')} selected={d.insured} onPress={() => set({ insured: !d.insured })} />
      </View>
      <View style={screenStyles.wrap}>
        {(['MTN_MOMO', 'ORANGE_MONEY'] as const).map((m) => (
          <Chip key={m} label={t(`customer.pay.${m}`)} selected={d.pay === m} onPress={() => set({ pay: m })} />
        ))}
      </View>

      <Card style={styles.card}>
        <Text weight="semibold">{t('customer.parcel.prohibited')}</Text>
        <Text tone="secondary">{(options.data?.prohibitedContents ?? []).map((p) => t(`customer.parcel.banned.${p}` as Parameters<typeof t>[0]) || p).join(' · ')}</Text>
        <Pressable accessibilityRole="checkbox" accessibilityState={{ checked: d.complies }} onPress={() => set({ complies: !d.complies })} style={styles.check}>
          <View style={[styles.box, d.complies && styles.boxOn]} />
          <Text style={styles.flex}>{t('customer.parcel.complies')}</Text>
        </Pressable>
      </Card>

      {error ? <ErrorNotice message={errorText(t, error)} /> : null}
      {options.error ? <ErrorNotice message={errorText(t, options.error)} retryLabel={t('common.retry')} onRetry={options.reload} /> : null}
      {quote ? <QuoteSummary quote={quote} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[2] },
  check: { flexDirection: 'row', alignItems: 'center', gap: spacing[3], minHeight: 48 },
  box: { width: 24, height: 24, borderRadius: 4, borderWidth: 2, borderColor: colors.brand.navy },
  boxOn: { backgroundColor: colors.brand.navy },
  flex: { flex: 1 },
});
