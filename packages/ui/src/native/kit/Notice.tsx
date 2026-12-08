import { StyleSheet } from 'react-native';
import { spacing } from '../../tokens';
import { Button } from '../Button';
import { Card } from '../Card';
import { Text } from '../Text';

/** A failure with its retry (§16.27: every failure has a defined path). */
export function ErrorNotice({ message, retryLabel, onRetry }: { message: string; retryLabel?: string; onRetry?: () => void }) {
  return (
    <Card style={styles.card}>
      <Text tone="error" accessibilityRole="alert">
        {message}
      </Text>
      {onRetry && retryLabel ? <Button variant="secondary" label={retryLabel} onPress={onRetry} /> : null}
    </Card>
  );
}

/** Calm empty state. */
export function EmptyNotice({ message }: { message: string }) {
  return (
    <Text tone="secondary" style={styles.empty}>
      {message}
    </Text>
  );
}

const styles = StyleSheet.create({
  card: { gap: spacing[3] },
  empty: { textAlign: 'center', paddingVertical: spacing[6] },
});
