import { StyleSheet, TextInput, View, type TextInputProps } from 'react-native';
import { colors, fontFamily, fontSize, radius, spacing, touchTarget } from '../../tokens';
import { Text } from '../Text';

export interface FieldProps extends TextInputProps {
  label: string;
  prefix?: string;
  error?: string | null;
}

/** Labelled text input with large touch target (§2B.4). */
export function Field({ label, prefix, error, style, ...rest }: FieldProps) {
  return (
    <View style={styles.wrap}>
      <Text variant="label" weight="semibold">
        {label}
      </Text>
      <View style={[styles.box, error ? styles.boxError : null]}>
        {prefix ? (
          <Text variant="body" tone="secondary">
            {prefix}
          </Text>
        ) : null}
        <TextInput
          accessibilityLabel={label}
          placeholderTextColor={colors.text.secondary}
          style={[styles.input, style]}
          allowFontScaling
          {...rest}
        />
      </View>
      {error ? (
        <Text variant="bodySmall" tone="error" accessibilityRole="alert">
          {error}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing[1] },
  box: {
    minHeight: touchTarget.min,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing[2],
    borderWidth: 1,
    borderColor: colors.border.subtle,
    borderRadius: radius.md,
    backgroundColor: colors.surface.card,
    paddingHorizontal: spacing[3],
  },
  boxError: { borderColor: colors.status.error },
  input: { flex: 1, fontFamily: fontFamily.regular, fontSize: fontSize.body, color: colors.text.primary, paddingVertical: spacing[2] },
});
