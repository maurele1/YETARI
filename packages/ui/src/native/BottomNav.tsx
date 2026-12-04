import { Pressable, StyleSheet, View } from 'react-native';
import type { LucideIcon } from 'lucide-react-native';
import { colors, spacing, touchTarget } from '../tokens';
import { Text } from './Text';

export interface NavItem {
  key: string;
  /** Translated label — navigation icons always show their names (§2B.3). */
  label: string;
  Icon: LucideIcon;
}

export interface BottomNavProps {
  items: NavItem[];
  activeKey: string;
  onSelect: (key: string) => void;
}

/** Navy navigation bar: white labels, gold marks the active section. */
export function BottomNav({ items, activeKey, onSelect }: BottomNavProps) {
  return (
    <View style={styles.bar} accessibilityRole="tablist">
      {items.map(({ key, label, Icon }) => {
        const active = key === activeKey;
        return (
          <Pressable
            key={key}
            accessibilityRole="tab"
            accessibilityState={{ selected: active }}
            accessibilityLabel={label}
            onPress={() => onSelect(key)}
            style={styles.item}
          >
            <View style={[styles.indicator, active && styles.indicatorActive]} />
            <Icon size={22} color={active ? colors.brand.gold : colors.text.onNavy} />
            <Text variant="caption" weight={active ? 'semibold' : 'regular'} tone="onNavy">
              {label}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    backgroundColor: colors.brand.navy,
    paddingBottom: spacing[2],
  },
  item: {
    flex: 1,
    alignItems: 'center',
    minHeight: touchTarget.min + spacing[3],
    gap: 2,
  },
  indicator: { height: 3, width: 32, marginBottom: spacing[1], borderRadius: 2 },
  indicatorActive: { backgroundColor: colors.brand.gold },
});
