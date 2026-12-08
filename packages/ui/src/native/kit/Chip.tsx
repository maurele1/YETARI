import { Pressable, StyleSheet } from 'react-native';
import { colors, radius, spacing, touchTarget } from '../../tokens';
import { Text } from '../Text';

export interface ChipProps {
  label: string;
  selected?: boolean;
  onPress: () => void;
}

/** Filter or choice pill: navy when selected, outlined otherwise (never gold, which is for the primary action). */
export function Chip({ label, selected = false, onPress }: ChipProps) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      accessibilityLabel={label}
      onPress={onPress}
      style={[styles.chip, selected && styles.selected]}
    >
      <Text variant="bodySmall" weight="semibold" tone={selected ? 'onNavy' : 'primary'}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  chip: {
    minHeight: touchTarget.min - 8,
    justifyContent: 'center',
    paddingHorizontal: spacing[3],
    borderRadius: radius.pill,
    borderWidth: 1.5,
    borderColor: colors.brand.navy,
    backgroundColor: colors.surface.card,
  },
  selected: { backgroundColor: colors.brand.navy },
});
