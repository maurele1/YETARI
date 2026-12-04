/** 4/8-point spacing scale (§2B.2). */
export const spacing = {
  0: 0,
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
} as const;

/** Cards are slightly rounded: 12–16 (§2B.2). */
export const radius = {
  sm: 8,
  md: 12,
  lg: 16,
  pill: 999,
} as const;

/** Discreet shadows. React Native style objects; web equivalents in the Tailwind preset. */
export const shadows = {
  card: {
    shadowColor: '#102A43',
    shadowOpacity: 0.08,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 2,
  },
  raised: {
    shadowColor: '#102A43',
    shadowOpacity: 0.12,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 4 },
    elevation: 4,
  },
} as const;

export const webShadows = {
  card: '0 2px 8px rgba(16, 42, 67, 0.08)',
  raised: '0 4px 16px rgba(16, 42, 67, 0.12)',
} as const;

/** Minimum touch target (Android guidance); larger for rider/driver apps. */
export const touchTarget = { min: 48, large: 56 } as const;
