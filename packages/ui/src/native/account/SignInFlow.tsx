import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Channel, CodeSent, LegalDoc } from '@yetari/api-client';
import { colors, spacing } from '../../tokens';
import { Button } from '../Button';
import { Card } from '../Card';
import { Header } from '../Header';
import { Text } from '../Text';
import { errorText, useAccount } from './context';
import { Field } from './Field';

type Step = 'identify' | 'code' | 'terms' | 'pin';

/**
 * Sign-in / sign-up (§10.2, §16.20): code by SMS, WhatsApp or e-mail; a new
 * account accepts the current terms and privacy policy (§16.13) before it is
 * created; PIN sign-in on a device trusted earlier.
 */
export function SignInFlow({ title, subtitle }: { title: string; subtitle?: string }) {
  const { t, auth, locale, country, setSignedIn, setLanguage } = useAccount();
  const [step, setStep] = useState<Step>('identify');
  const [channel, setChannel] = useState<Channel>('SMS');
  const [methods, setMethods] = useState<string[]>(['SMS', 'WHATSAPP', 'EMAIL']);
  const [callingCode, setCallingCode] = useState('+237');
  const [identifier, setIdentifier] = useState('');
  const [sent, setSent] = useState<CodeSent | null>(null);
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [trust, setTrust] = useState(true);
  const [legal, setLegal] = useState<LegalDoc[]>([]);
  const [accepted, setAccepted] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pinAvailable, setPinAvailable] = useState(false);

  useEffect(() => {
    auth.methods(country).then((m) => {
      setMethods(m.methods);
      setCallingCode(m.callingCode);
    }, () => undefined);
    auth.pinAvailable().then(setPinAvailable, () => undefined);
  }, [auth, country]);

  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    setError(null);
    try {
      await fn();
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const fullIdentifier = () => identifier.trim();

  const send = (ch: Channel = channel) =>
    run(async () => {
      const r = await auth.requestCode({ channel: ch, identifier: fullIdentifier(), country, language: locale });
      setChannel(ch);
      setSent(r);
      setCode('');
      setStep('code');
    });

  const verify = (withTerms: boolean) =>
    run(async () => {
      try {
        const r = await auth.verifyCode({
          challengeId: sent?.challengeId ?? '',
          code: code.trim(),
          identifier: fullIdentifier(),
          language: locale,
          trustDevice: trust,
          acceptedLegal: withTerms ? legal.map((d) => ({ kind: d.kind, version: d.version })) : undefined,
        });
        if (r.user?.preferredLanguage && r.user.preferredLanguage !== locale) await setLanguage(r.user.preferredLanguage);
        setSignedIn(true);
      } catch (e) {
        if ((e as { code?: string }).code === 'TERMS_ACCEPTANCE_REQUIRED') {
          setLegal(await auth.currentLegal());
          setStep('terms');
          return;
        }
        throw e;
      }
    });

  const signInWithPin = () =>
    run(async () => {
      await auth.pinSignIn({ pin: pin.trim(), country });
      setSignedIn(true);
    });

  const channelLabel = (c: string) => t(c === 'SMS' ? 'account.signIn.sms' : c === 'WHATSAPP' ? 'account.signIn.whatsapp' : 'account.signIn.email');

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <Header title={title} subtitle={subtitle} />
      <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <ScrollView contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
          <Card style={styles.card}>
            {step === 'identify' ? (
              <>
                <Text variant="title">{t('account.signIn.title')}</Text>
                <View style={styles.row} accessibilityRole="radiogroup">
                  {(['SMS', 'WHATSAPP', 'EMAIL'] as const)
                    .filter((c) => methods.includes(c))
                    .map((c) => (
                      <Button key={c} label={channelLabel(c)} variant={channel === c ? 'primary' : 'secondary'} onPress={() => setChannel(c)} style={styles.chip} accessibilityState={{ selected: channel === c }} />
                    ))}
                </View>
                {channel === 'EMAIL' ? (
                  <Field label={t('account.signIn.emailLabel')} value={identifier} onChangeText={setIdentifier} keyboardType="email-address" autoCapitalize="none" autoComplete="email" textContentType="emailAddress" />
                ) : (
                  <Field label={t('account.signIn.phoneLabel')} prefix={callingCode} value={identifier} onChangeText={setIdentifier} keyboardType="phone-pad" autoComplete="tel" textContentType="telephoneNumber" placeholder="6XX XX XX XX" />
                )}
                <Button label={t('account.signIn.sendCode')} loading={busy} disabled={identifier.trim().length < 3} onPress={() => void send()} />
                {pinAvailable && methods.includes('PIN') ? <Button variant="text" label={t('account.signIn.usePin')} onPress={() => setStep('pin')} /> : null}
              </>
            ) : null}

            {step === 'code' ? (
              <>
                <Text variant="title">{t('account.signIn.codeTitle')}</Text>
                <Text tone="secondary">{t('account.signIn.codeSent', { destination: sent?.destination ?? '' })}</Text>
                <Field label={t('account.signIn.codeLabel')} value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="sms-otp" textContentType="oneTimeCode" maxLength={6} />
                <View style={styles.switchRow}>
                  <Text style={styles.flex}>{t('account.signIn.trustDevice')}</Text>
                  <Switch value={trust} onValueChange={setTrust} accessibilityLabel={t('account.signIn.trustDevice')} />
                </View>
                <Button label={t('account.signIn.verify')} loading={busy} disabled={code.trim().length !== 6} onPress={() => void verify(false)} />
                {channel !== 'EMAIL' && methods.includes(channel === 'SMS' ? 'WHATSAPP' : 'SMS') ? (
                  <Button variant="text" label={t(channel === 'SMS' ? 'account.signIn.resendWhatsApp' : 'account.signIn.resendSms')} onPress={() => void send(channel === 'SMS' ? 'WHATSAPP' : 'SMS')} />
                ) : null}
                <Button variant="text" label={t('account.signIn.change')} onPress={() => setStep('identify')} />
              </>
            ) : null}

            {step === 'terms' ? (
              <>
                <Text variant="title">{t('account.terms.title')}</Text>
                <Text tone="secondary">{t('account.terms.intro')}</Text>
                {legal.map((d) => (
                  <View key={d.kind} style={styles.doc}>
                    <Pressable accessibilityRole="button" onPress={() => setOpen(open === d.kind ? null : d.kind)}>
                      <Text weight="semibold">
                        {open === d.kind ? '▾ ' : '▸ '}
                        {locale === 'en' ? d.titleEn : d.titleFr}
                      </Text>
                    </Pressable>
                    {open === d.kind ? <Text variant="bodySmall">{locale === 'en' ? d.bodyEn : d.bodyFr}</Text> : null}
                  </View>
                ))}
                <View style={styles.switchRow}>
                  <Text style={styles.flex}>{t('account.terms.accept')}</Text>
                  <Switch value={accepted} onValueChange={setAccepted} accessibilityLabel={t('account.terms.accept')} />
                </View>
                <Button label={t('account.terms.continue')} loading={busy} disabled={!accepted} onPress={() => void verify(true)} />
              </>
            ) : null}

            {step === 'pin' ? (
              <>
                <Text variant="title">{t('account.pin.signInTitle')}</Text>
                <Field label={t('account.pin.label')} value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry maxLength={6} />
                <Button label={t('account.signIn.verify')} loading={busy} disabled={pin.length < 4} onPress={() => void signInWithPin()} />
                <Button variant="text" label={t('account.pin.useCode')} onPress={() => setStep('identify')} />
              </>
            ) : null}

            {error ? (
              <Text tone="error" accessibilityRole="alert">
                {error}
              </Text>
            ) : null}
          </Card>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.brand.navy },
  flex: { flex: 1 },
  content: { flexGrow: 1, padding: spacing[4], gap: spacing[4], backgroundColor: colors.surface.background },
  card: { gap: spacing[3] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  chip: { paddingHorizontal: spacing[3] },
  switchRow: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  doc: { gap: spacing[2], borderBottomWidth: 1, borderBottomColor: colors.border.subtle, paddingBottom: spacing[2] },
});
