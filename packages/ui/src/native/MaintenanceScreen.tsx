import { CircleAlert, Wrench } from 'lucide-react-native';
import { StyleSheet, View } from 'react-native';
import { colors, spacing } from '../tokens';
import { Button } from './Button';
import { Card } from './Card';
import { Text } from './Text';

export interface MaintenanceScreenProps {
  kind: 'maintenance' | 'unavailable';
  title: string;
  message?: string;
  /** Already formatted for the user, e.g. "Retour prévu : 14:00". */
  until?: string;
  retryLabel: string;
  onRetry: () => void;
}

/** Full-screen notice when an app is switched off or in maintenance (§16.52). Icon + text, never colour alone. */
export function MaintenanceScreen({
  kind,
  title,
  message,
  until,
  retryLabel,
  onRetry,
}: MaintenanceScreenProps) {
  const Icon = kind === 'maintenance' ? Wrench : CircleAlert;
  return (
    <View style={styles.root} accessibilityRole="alert">
      <Card style={styles.card}>
        <Icon
          size={40}
          color={colors.brand.navy}
          accessibilityElementsHidden
          importantForAccessibility="no"
        />
        <Text variant="title" style={styles.center}>
          {title}
        </Text>
        {message ? <Text style={styles.center}>{message}</Text> : null}
        {until ? (
          <Text tone="secondary" style={styles.center}>
            {until}
          </Text>
        ) : null}
        <Button label={retryLabel} variant="secondary" onPress={onRetry} />
      </Card>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing[4],
    backgroundColor: colors.surface.background,
  },
  card: { alignItems: 'center', gap: spacing[3] },
  center: { textAlign: 'center' },
});
