import { useEffect, useState, type ReactNode } from 'react';
import { ScrollView, StyleSheet, Switch, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { LegalDoc } from '@yetari/api-client';
import { colors, spacing } from '../../tokens';
import { Button } from '../Button';
import { Card } from '../Card';
import { Header } from '../Header';
import { Text } from '../Text';
import { errorText, useAccount } from './context';
import { LanguagePicker } from './LanguagePicker';
import { SignInFlow } from './SignInFlow';

/** First launch → language; signed out → sign-in; new legal versions → acceptance; then the app. */
export function AccountGate({ title, subtitle, children }: { title: string; subtitle?: string; children: ReactNode }) {
  const { ready, languageChosen, signedIn, auth } = useAccount();
  const [pending, setPending] = useState<LegalDoc[]>([]);

  useEffect(() => {
    if (!signedIn) return;
    auth.legalStatus().then(
      (s) => setPending(s.current.filter((d) => s.pending.includes(`${d.kind}@${d.version}`))),
      () => undefined,
    );
  }, [auth, signedIn]);

  if (!ready) return null;
  if (!languageChosen) return <LanguagePicker />;
  if (!signedIn) return <SignInFlow title={title} subtitle={subtitle} />;
  if (pending.length > 0) return <NewTerms docs={pending} onDone={() => setPending([])} />;
  return <>{children}</>;
}

function NewTerms({ docs, onDone }: { docs: LegalDoc[]; onDone: () => void }) {
  const { t, auth, locale } = useAccount();
  const [ok, setOk] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <Header title={t('account.terms.newTitle')} subtitle={t('account.terms.newIntro')} />
      <ScrollView contentContainerStyle={styles.content}>
        {docs.map((d) => (
          <Card key={d.kind} style={styles.card}>
            <Text variant="title">{locale === 'en' ? d.titleEn : d.titleFr}</Text>
            <Text variant="bodySmall">{locale === 'en' ? d.bodyEn : d.bodyFr}</Text>
          </Card>
        ))}
        <View style={styles.row}>
          <Text style={styles.flex}>{t('account.terms.accept')}</Text>
          <Switch value={ok} onValueChange={setOk} accessibilityLabel={t('account.terms.accept')} />
        </View>
        <Button
          label={t('account.terms.continue')}
          disabled={!ok}
          onPress={() =>
            void auth.acceptLegal(docs.map((d) => ({ kind: d.kind, version: d.version }))).then(onDone, (e) => setError(errorText(t, e)))
          }
        />
        {error ? <Text tone="error">{error}</Text> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.brand.navy },
  content: { flexGrow: 1, padding: spacing[4], gap: spacing[4], backgroundColor: colors.surface.background },
  card: { gap: spacing[2] },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing[3] },
  flex: { flex: 1 },
});
