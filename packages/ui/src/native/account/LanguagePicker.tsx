import { ScrollView, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { languageName, supportedLocales } from '@yetari/i18n';
import { colors, spacing } from '../../tokens';
import { Button } from '../Button';
import { Header } from '../Header';
import { useAccount } from './context';

/** First launch (§12.8): the person chooses the app language; it can be changed any time in Settings. */
export function LanguagePicker() {
  const { t, setLanguage, locale } = useAccount();
  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <Header title={t('account.language.title')} subtitle={t('account.language.subtitle')} />
      <ScrollView contentContainerStyle={styles.content}>
        {supportedLocales.map((code) => (
          <Button
            key={code}
            label={languageName(code)}
            variant={code === locale ? 'primary' : 'secondary'}
            onPress={() => void setLanguage(code)}
          />
        ))}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: colors.brand.navy },
  content: { flexGrow: 1, padding: spacing[4], gap: spacing[3], backgroundColor: colors.surface.background },
});
