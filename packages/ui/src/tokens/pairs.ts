import { colors } from './colors';

/**
 * Every foreground/background pair the design system is allowed to use for
 * text or meaningful icons (§2B.1). CI fails if any pair drops below WCAG AA.
 * Add a pair here before using a new combination in a component.
 */
export interface ColorPair {
  name: string;
  fg: string;
  bg: string;
  /** WCAG AA: 4.5 for body text, 3 for large text / UI components. */
  min: number;
}

export const AA_TEXT = 4.5;

export const allowedPairs: ColorPair[] = [
  {
    name: 'navy text on gold (primary button)',
    fg: colors.text.onGold,
    bg: colors.brand.gold,
    min: AA_TEXT,
  },
  {
    name: 'white on navy (header, navigation)',
    fg: colors.text.onNavy,
    bg: colors.brand.navy,
    min: AA_TEXT,
  },
  { name: 'gold accent on navy', fg: colors.brand.gold, bg: colors.brand.navy, min: AA_TEXT },
  { name: 'primary text on card', fg: colors.text.primary, bg: colors.surface.card, min: AA_TEXT },
  {
    name: 'primary text on background',
    fg: colors.text.primary,
    bg: colors.surface.background,
    min: AA_TEXT,
  },
  {
    name: 'secondary text on card',
    fg: colors.text.secondary,
    bg: colors.surface.card,
    min: AA_TEXT,
  },
  {
    name: 'secondary text on background',
    fg: colors.text.secondary,
    bg: colors.surface.background,
    min: AA_TEXT,
  },
  { name: 'white on success', fg: colors.text.onStatus, bg: colors.status.success, min: AA_TEXT },
  { name: 'white on error', fg: colors.text.onStatus, bg: colors.status.error, min: AA_TEXT },
  { name: 'white on pending', fg: colors.text.onStatus, bg: colors.status.pending, min: AA_TEXT },
  {
    name: 'success text on card',
    fg: colors.status.success,
    bg: colors.surface.card,
    min: AA_TEXT,
  },
  { name: 'error text on card', fg: colors.status.error, bg: colors.surface.card, min: AA_TEXT },
  {
    name: 'navy outline button text on card',
    fg: colors.brand.navy,
    bg: colors.surface.card,
    min: AA_TEXT,
  },
];

/**
 * Pairs that are known to fail and must never be used for text, thin icons
 * or status meaning (§2B.1: gold on white is ~1.8:1).
 */
export const forbiddenPairs: Array<Pick<ColorPair, 'name' | 'fg' | 'bg'>> = [
  { name: 'gold on white', fg: colors.brand.gold, bg: colors.surface.card },
  { name: 'gold on background', fg: colors.brand.gold, bg: colors.surface.background },
];
