import { CircleCheck, CircleX, Clock } from 'lucide-react';

/** Result line under a form: always icon + text (§2B.2). */
export function Feedback({
  kind,
  children,
}: {
  kind: 'success' | 'error' | 'pending';
  children: React.ReactNode;
}) {
  const map = {
    success: { cls: 'text-status-success', Icon: CircleCheck },
    error: { cls: 'text-status-error', Icon: CircleX },
    pending: { cls: 'text-text-secondary', Icon: Clock },
  } as const;
  const { cls, Icon } = map[kind];
  return (
    <p
      role={kind === 'error' ? 'alert' : 'status'}
      className={`${cls} flex items-center gap-2 text-bodySmall font-semibold`}
    >
      <Icon size={16} aria-hidden />
      <span>{children}</span>
    </p>
  );
}
