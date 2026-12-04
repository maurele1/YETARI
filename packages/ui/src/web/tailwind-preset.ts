/**
 * Tailwind preset for the admin + partner web portal, generated from the
 * same tokens as the mobile apps (§2B). Use classes like `bg-brand-navy`,
 * `text-text-primary`, `rounded-lg`, `shadow-card`.
 */
import { colors, fontSize, lineHeight, radius, spacing, webShadows, fontFamily } from '../tokens';

const px = (n: number) => `${n}px`;

const preset = {
  theme: {
    colors: {
      transparent: 'transparent',
      current: 'currentColor',
      brand: { ...colors.brand },
      surface: { ...colors.surface },
      text: { ...colors.text },
      status: { ...colors.status },
      border: { ...colors.border },
    },
    spacing: Object.fromEntries(Object.entries(spacing).map(([k, v]) => [k, px(v)])),
    borderRadius: {
      none: '0',
      sm: px(radius.sm),
      md: px(radius.md),
      lg: px(radius.lg),
      full: px(radius.pill),
    },
    fontFamily: { sans: [fontFamily.web] },
    fontSize: Object.fromEntries(
      Object.entries(fontSize).map(([k, v]) => [
        k,
        [px(v), { lineHeight: px(lineHeight[k as keyof typeof lineHeight]) }],
      ]),
    ),
    boxShadow: { none: 'none', ...webShadows },
  },
};

export default preset;
