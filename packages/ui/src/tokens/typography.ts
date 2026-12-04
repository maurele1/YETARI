/**
 * Typography (§2B.2). Inter is bundled with each app (never loaded from the
 * internet). Sizes are in sp/px and scale with the system font size.
 */
export const fontFamily = {
  regular: 'Inter_400Regular',
  medium: 'Inter_500Medium',
  semibold: 'Inter_600SemiBold',
  bold: 'Inter_700Bold',
  /** Web: self-hosted variable Inter (@fontsource-variable/inter). */
  web: "'Inter Variable', Inter, system-ui, sans-serif",
} as const;

export const fontSize = {
  caption: 13,
  body: 16,
  bodySmall: 14,
  label: 15,
  title: 20,
  heading: 24,
  display: 30,
  /** Rider/Driver active job screens use large text (§2B.4). */
  mission: 22,
} as const;

export const lineHeight = {
  caption: 18,
  body: 24,
  bodySmall: 20,
  label: 20,
  title: 28,
  heading: 32,
  display: 38,
  mission: 30,
} as const;

export type FontSizeToken = keyof typeof fontSize;
