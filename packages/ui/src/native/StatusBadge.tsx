import { StyleSheet, View } from 'react-native';
import { CircleCheck, CircleX, Clock } from 'lucide-react-native';
import { colors, radius, spacing } from '../tokens';
import { Text } from './Text';

export type StatusKind = 'success' | 'error' | 'pending';

const config = {
  success: { bg: colors.status.success, Icon: CircleCheck },
  error: { bg: colors.status.error, Icon: CircleX },
  pending: { bg: colors.status.pending, Icon: Clock },
} as const;

export interface StatusBadgeProps {
  kind: StatusKind;
  /** Translated label — the status is always shown as text + icon, never colour alone (§2B.2). */
  label: string;
}

export function StatusBadge({ kind, label }: StatusBadgeProps) {
  const { bg, Icon } = config[kind];
  return (
    <View style={[styles.badge, { backgroundColor: bg }]} accessible accessibilityLabel={label}>
      <Icon size={16} color={colors.text.onStatus} strokeWidth={2.25} />
      <Text variant="bodySmall" weight="semibold" style={{ color: colors.text.onStatus }}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    alignSelf: 'flex-start',
    gap: spacing[1],
    paddingHorizontal: spacing[3],
    paddingVertical: spacing[1],
    borderRadius: radius.pill,
  },
});
