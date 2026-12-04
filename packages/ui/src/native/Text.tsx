import { Text as RNText, type TextProps as RNTextProps } from 'react-native';
import { colors, fontFamily, fontSize, lineHeight, type FontSizeToken } from '../tokens';

type Tone = 'primary' | 'secondary' | 'onNavy' | 'onGold' | 'success' | 'error';
type Weight = keyof Pick<typeof fontFamily, 'regular' | 'medium' | 'semibold' | 'bold'>;

const toneColor: Record<Tone, string> = {
  primary: colors.text.primary,
  secondary: colors.text.secondary,
  onNavy: colors.text.onNavy,
  onGold: colors.text.onGold,
  success: colors.status.success,
  error: colors.status.error,
};

export interface TextProps extends RNTextProps {
  variant?: FontSizeToken;
  tone?: Tone;
  weight?: Weight;
}

/** Text that always uses YETARI tokens and follows system font scaling. */
export function Text({ variant = 'body', tone = 'primary', weight, style, ...rest }: TextProps) {
  const defaultWeight: Weight =
    variant === 'heading' || variant === 'display' || variant === 'title' ? 'bold' : 'regular';
  return (
    <RNText
      allowFontScaling
      style={[
        {
          fontFamily: fontFamily[weight ?? defaultWeight],
          fontSize: fontSize[variant],
          lineHeight: lineHeight[variant],
          color: toneColor[tone],
        },
        style,
      ]}
      {...rest}
    />
  );
}
