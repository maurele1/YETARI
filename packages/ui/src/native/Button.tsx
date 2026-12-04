import { ActivityIndicator, Pressable, StyleSheet, View, type PressableProps } from 'react-native';
import { colors, radius, spacing, touchTarget } from '../tokens';
import { Text } from './Text';

export type ButtonVariant = 'primary' | 'secondary' | 'text';

export interface ButtonProps extends Omit<PressableProps, 'children'> {
  label: string;
  variant?: ButtonVariant;
  loading?: boolean;
  /** Rider/Driver job screens use larger buttons (§2B.4). */
  size?: 'default' | 'large';
}

/**
 * §2B.2: one gold primary action per screen (navy text on gold);
 * secondary actions are outlined, tertiary are text buttons.
 */
export function Button({
  label,
  variant = 'primary',
  loading = false,
  size = 'default',
  disabled,
  style,
  ...rest
}: ButtonProps) {
  const isDisabled = disabled || loading;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: !!isDisabled, busy: loading }}
      disabled={isDisabled}
      style={(state) => [
        styles.base,
        { minHeight: size === 'large' ? touchTarget.large : touchTarget.min },
        styles[variant],
        state.pressed && styles.pressed,
        isDisabled && styles.disabled,
        typeof style === 'function' ? style(state) : style,
      ]}
      {...rest}
    >
      <View style={styles.content}>
        {loading ? <ActivityIndicator color={colors.brand.navy} /> : null}
        <Text
          variant={size === 'large' ? 'title' : 'label'}
          weight="semibold"
          tone={variant === 'primary' ? 'onGold' : 'primary'}
          numberOfLines={2}
          style={styles.label}
        >
          {label}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  base: {
    borderRadius: radius.md,
    paddingHorizontal: spacing[5],
    paddingVertical: spacing[3],
    alignItems: 'center',
    justifyContent: 'center',
  },
  content: { flexDirection: 'row', alignItems: 'center', gap: spacing[2] },
  label: { textAlign: 'center' },
  primary: { backgroundColor: colors.brand.gold },
  secondary: {
    backgroundColor: colors.surface.card,
    borderWidth: 1.5,
    borderColor: colors.brand.navy,
  },
  text: { backgroundColor: 'transparent' },
  pressed: { opacity: 0.85 },
  disabled: { opacity: 0.5 },
});
