/** Shared portal styles (plain module: usable from server and client components). */
export const field = 'bg-surface-card border-border-subtle rounded-md border px-3 py-2 text-bodySmall';
export const btn = {
  primary: 'bg-brand-gold text-text-onGold',
  secondary: 'border-brand-navy text-brand-navy border',
  danger: 'bg-status-error text-text-onStatus',
} as const;
export const card = 'bg-surface-card shadow-card flex flex-col gap-4 rounded-lg p-4 sm:p-6';
export const label = 'flex flex-col gap-1 text-bodySmall';
