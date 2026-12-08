import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import type { CodeSent, LegalRef, SessionRow } from '@yetari/api-client';
import { languageName, supportedLocales } from '@yetari/i18n';
import { colors, spacing } from '../../tokens';
import { Button } from '../Button';
import { Card } from '../Card';
import { StatusBadge } from '../StatusBadge';
import { Text } from '../Text';
import { errorText, useAccount } from './context';
import { Field } from './Field';

/**
 * Settings (§2C.1, §12.8, §16.20): profile, language (immediate, saved on the
 * server), notifications and marketing consent, signed-in devices, sign out
 * everywhere, PIN for this device (after a fresh code), accepted legal texts,
 * about, sign out. Each app adds its own sections (§2C.2–2C.5) through
 * `sections`.
 */
export function SettingsScreen({ sections, about }: { sections?: ReactNode; about?: { version: string; place?: string | null } } = {}) {
  const { t, auth, locale, setLanguage, setSignedIn } = useAccount();
  const [sessions, setSessions] = useState<SessionRow[] | null>(null);
  const [accepted, setAccepted] = useState<(LegalRef & { acceptedAt: string })[]>([]);
  const [pinSet, setPinSet] = useState(false);
  const [profile, setProfile] = useState<{ displayName: string; phone: string | null; email: string | null; marketingConsent: boolean } | null>(null);
  const [nameDraft, setNameDraft] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const [stepUp, setStepUp] = useState<CodeSent | null>(null);
  const [code, setCode] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const fmt = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));

  const load = useCallback(async () => {
    try {
      const [s, legal, me] = await Promise.all([auth.sessions(), auth.legalStatus(), auth.me()]);
      setSessions(s);
      setAccepted(legal.accepted);
      setPinSet(me.user.pinSet);
      setProfile({ displayName: me.user.displayName ?? '', phone: me.user.phone, email: me.user.email, marketingConsent: me.user.marketingConsent });
      setNameDraft(me.user.displayName ?? '');
    } catch (e) {
      setError(errorText(t, e));
    }
  }, [auth, t]);

  useEffect(() => {
    void load();
  }, [load]);

  const run = async (fn: () => Promise<void>, doneText?: string) => {
    setBusy(true);
    setError(null);
    setDone(null);
    try {
      await fn();
      if (doneText) setDone(doneText);
    } catch (e) {
      setError(errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const savePin = () =>
    run(async () => {
      try {
        await auth.setPin(pin);
      } catch (e) {
        if ((e as { code?: string }).code !== 'STEP_UP_REQUIRED') throw e;
        // A recent code is required: send one, then retry after it is verified.
        setStepUp(await auth.stepUpRequest());
        return;
      }
      setPin('');
      setPinSet(true);
    }, t('account.pin.saved'));

  const confirmStepUp = () =>
    run(async () => {
      await auth.stepUpVerify(stepUp?.challengeId ?? '', code.trim());
      setStepUp(null);
      setCode('');
      await auth.setPin(pin);
      setPin('');
      setPinSet(true);
    }, t('account.pin.saved'));

  return (
    <ScrollView contentContainerStyle={styles.content}>
      {profile ? (
        <Card style={styles.card}>
          <Text variant="title">{t('account.settings.profile')}</Text>
          <Field label={t('account.settings.name')} value={nameDraft} onChangeText={setNameDraft} autoComplete="name" maxLength={80} />
          {nameDraft.trim() && nameDraft.trim() !== profile.displayName ? (
            <Button variant="secondary" label={t('account.settings.saveName')} loading={busy} onPress={() => void run(async () => { await auth.updateMe({ displayName: nameDraft.trim() }); setProfile({ ...profile, displayName: nameDraft.trim() }); }, t('account.settings.saved'))} />
          ) : null}
          {profile.phone ? <Text tone="secondary">{t('account.settings.phone', { phone: profile.phone })}</Text> : null}
          {profile.email ? <Text tone="secondary">{t('account.settings.email', { email: profile.email })}</Text> : null}
        </Card>
      ) : null}

      <Card style={styles.card}>
        <Text variant="title">{t('account.settings.language')}</Text>
        <View style={styles.row}>
          {supportedLocales.map((code) => (
            <Button key={code} label={languageName(code)} variant={code === locale ? 'primary' : 'secondary'} onPress={() => void setLanguage(code)} style={styles.chip} />
          ))}
        </View>
      </Card>

      {sections}

      {profile ? (
        <Card style={styles.card}>
          <Text variant="title">{t('account.settings.notifications')}</Text>
          <Text tone="secondary">{t('account.settings.notificationsEssential')}</Text>
          <View style={styles.row}>
            <Button variant={profile.marketingConsent ? 'secondary' : 'text'} label={profile.marketingConsent ? t('account.settings.marketingOn') : t('account.settings.marketingOff')} accessibilityState={{ checked: profile.marketingConsent }} accessibilityRole="switch" onPress={() => void run(async () => { await auth.updateMe({ marketingConsent: !profile.marketingConsent }); setProfile({ ...profile, marketingConsent: !profile.marketingConsent }); })} />
          </View>
        </Card>
      ) : null}

      <Card style={styles.card}>
        <Text variant="title">{t('account.settings.security')}</Text>
        <Text weight="semibold">{t('account.settings.devices')}</Text>
        {(sessions ?? []).map((s) => (
          <View key={s.id} style={styles.session}>
            <View style={styles.flex}>
              <Text>{s.deviceName ?? t('account.settings.unnamedDevice')}</Text>
              <Text variant="bodySmall" tone="secondary">
                {t('account.settings.lastUsed', { date: fmt(s.lastUsedAt) })}
              </Text>
            </View>
            {s.current ? (
              <StatusBadge kind="success" label={t('account.settings.thisDevice')} />
            ) : (
              <Button variant="secondary" label={t('account.settings.endSession')} onPress={() => void run(async () => { await auth.endSession(s.id); await load(); })} />
            )}
          </View>
        ))}
        <Button variant="secondary" label={t('account.settings.signOutEverywhere')} loading={busy} onPress={() => void run(async () => { await auth.signOutEverywhere(); setSignedIn(false); })} />
        <Text variant="bodySmall" tone="secondary">
          {t('account.settings.signOutEverywhereHelp')}
        </Text>
      </Card>

      <Card style={styles.card}>
        <Text variant="title">{t('account.pin.title')}</Text>
        <Text tone="secondary">{t(pinSet ? 'account.pin.isSet' : 'account.pin.help')}</Text>
        {stepUp ? (
          <>
            <Text>{t('account.signIn.codeSent', { destination: stepUp.destination })}</Text>
            <Field label={t('account.signIn.codeLabel')} value={code} onChangeText={setCode} keyboardType="number-pad" autoComplete="sms-otp" maxLength={6} />
            <Button label={t('account.signIn.verify')} loading={busy} disabled={code.length !== 6} onPress={() => void confirmStepUp()} />
          </>
        ) : (
          <>
            <Field label={t('account.pin.newLabel')} value={pin} onChangeText={setPin} keyboardType="number-pad" secureTextEntry maxLength={6} />
            <Button label={t('account.pin.save')} loading={busy} disabled={pin.length < 4} onPress={() => void savePin()} />
          </>
        )}
      </Card>

      <Card style={styles.card}>
        <Text variant="title">{t('account.settings.legal')}</Text>
        {accepted.map((a) => (
          <Text key={`${a.kind}@${a.version}`} variant="bodySmall">
            {t(`account.legal.${a.kind}` as Parameters<typeof t>[0])} · {a.version} · {fmt(a.acceptedAt)}
          </Text>
        ))}
      </Card>

      {about ? (
        <Card style={styles.card}>
          <Text variant="title">{t('account.settings.about')}</Text>
          <Text variant="bodySmall">{t('account.settings.version', { version: about.version })}</Text>
          {about.place ? <Text variant="bodySmall">{t('account.settings.place', { place: about.place })}</Text> : null}
        </Card>
      ) : null}

      {done ? <Text tone="success" accessibilityRole="alert">{done}</Text> : null}
      {error ? <Text tone="error" accessibilityRole="alert">{error}</Text> : null}
      <Button variant="secondary" label={t('account.settings.signOut')} onPress={() => void auth.signOut().then(() => setSignedIn(false))} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  content: { flexGrow: 1, padding: spacing[4], gap: spacing[4], backgroundColor: colors.surface.background },
  card: { gap: spacing[3] },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing[2] },
  chip: { paddingHorizontal: spacing[3] },
  flex: { flex: 1 },
  session: { flexDirection: 'row', alignItems: 'center', gap: spacing[2], borderBottomWidth: 1, borderBottomColor: colors.border.subtle, paddingBottom: spacing[2] },
});
