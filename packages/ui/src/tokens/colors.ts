/**
 * YETARI palette (§2B.1). The ONLY place colour values are defined.
 * Screens, components and the Tailwind preset must read from here.
 */
export const colors = {
  brand: {
    navy: '#102A43',
    gold: '#E4B95B',
  },
  surface: {
    card: '#FFFFFF',
    background: '#F5F7FA',
  },
  text: {
    primary: '#162B40',
    secondary: '#526477',
    onNavy: '#FFFFFF',
    onGold: '#102A43',
    onStatus: '#FFFFFF',
  },
  status: {
    success: '#146C54',
    error: '#B42318',
    /** Pending uses navy/secondary per §2B.3 — never gold. */
    pending: '#526477',
  },
  border: {
    subtle: '#D9E0E8',
  },
} as const;

export type Colors = typeof colors;
