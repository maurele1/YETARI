import { StyleSheet, View } from 'react-native';
import { Card, Text, formatMoney, formatTime, screenStyles, spacing, useAccount } from '@yetari/ui/native';
import type { Quote } from './api';

/**
 * Before confirming, the customer sees who charges, what for, who receives
 * the money and the full total (§4A.1, §16.31). Every amount comes from the
 * server's quote.
 */
export function QuoteSummary({ quote }: { quote: Quote }) {
  const { t, locale } = useAccount();
  return (
    <Card style={styles.card}>
      <Text variant="title">{t('customer.quote.title')}</Text>
      {quote.lines.map((l, i) => (
        <View key={`${l.kind}-${i}`} style={screenStyles.row}>
          <Text tone={l.included ? 'secondary' : 'primary'} style={styles.flex}>
            {t(l.label as Parameters<typeof t>[0]) || l.kind}
            {l.included ? ` (${t('customer.quote.included')})` : ''}
          </Text>
          <Text tone={l.included ? 'secondary' : 'primary'}>{formatMoney(l.amount, locale)}</Text>
        </View>
      ))}
      <View style={[screenStyles.row, screenStyles.divider]}>
        <Text variant="title">{t('customer.quote.total')}</Text>
        <Text variant="title">{formatMoney(quote.total, locale)}</Text>
      </View>
      <Text variant="bodySmall" tone="secondary">
        {t('customer.quote.payee', { chargedBy: t(`customer.payee.${quote.payee.chargedBy}` as Parameters<typeof t>[0]), receivedBy: t(`customer.payee.${quote.payee.receivedBy}` as Parameters<typeof t>[0]) })}
      </Text>
      <Text variant="bodySmall" tone="secondary">
        {t(`customer.pay.${quote.paymentMethod}`)} · {t('customer.quote.validUntil', { time: formatTime(quote.expiresAt, locale) })}
      </Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[2] },
  flex: { flex: 1 },
});
