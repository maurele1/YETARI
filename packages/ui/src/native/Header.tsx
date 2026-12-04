import { StyleSheet, View, type ViewProps } from 'react-native';
import { colors, spacing } from '../tokens';
import { Text } from './Text';

export interface HeaderProps extends ViewProps {
  title: string;
  subtitle?: string;
}

/** Navy header with white text (§2B.3). */
export function Header({ title, subtitle, children, style, ...rest }: HeaderProps) {
  return (
    <View style={[styles.header, style]} {...rest}>
      <Text variant="heading" tone="onNavy" accessibilityRole="header">
        {title}
      </Text>
      {subtitle ? (
        <Text variant="bodySmall" tone="onNavy">
          {subtitle}
        </Text>
      ) : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    backgroundColor: colors.brand.navy,
    paddingHorizontal: spacing[4],
    paddingTop: spacing[6],
    paddingBottom: spacing[5],
    gap: spacing[1],
  },
});
