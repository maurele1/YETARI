import { CircleCheck, CircleX, Clock } from 'lucide-react';

const styles = {
  success: { cls: 'bg-status-success', Icon: CircleCheck },
  error: { cls: 'bg-status-error', Icon: CircleX },
  pending: { cls: 'bg-status-pending', Icon: Clock },
} as const;

/** Status as icon + text, never colour alone (§2B.2). */
export function StatusPill({ kind, label }: { kind: keyof typeof styles; label: string }) {
  const { cls, Icon } = styles[kind];
  return (
    <span
      className={`${cls} text-text-onStatus inline-flex items-center gap-1 rounded-full px-3 py-1 text-bodySmall font-semibold`}
    >
      <Icon size={16} aria-hidden />
      {label}
    </span>
  );
}
