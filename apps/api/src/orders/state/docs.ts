import { GUARD_DOCS, MACHINE_TABLES, type Guard, type Transition } from './transitions';

/**
 * Renders docs/state-machines.md from the transition tables, so the document
 * is always the code (`pnpm --filter @yetari/api docs:states`; a test fails
 * when the committed file is out of date).
 */

const TITLES: Record<string, string> = {
  FULFILMENT: 'Fulfilment (§5.2)',
  PAYMENT: 'Payment (§5.3, §7)',
  ASSIGNMENT: 'Assignment (§5.4, §9)',
  PRESCRIPTION: 'Prescription (pharmacy sub-flow, §5.5)',
};

function mermaid(rows: readonly Transition<string>[]) {
  const lines = new Set<string>();
  for (const r of rows) for (const f of r.from) lines.add(`  ${f} --> ${r.to}`);
  return ['```mermaid', 'stateDiagram-v2', ...lines, '```'].join('\n');
}

function table(rows: readonly Transition<string>[]) {
  const out = ['| From | To | Who | Prerequisites | Notes |', '| --- | --- | --- | --- | --- |'];
  for (const r of rows) out.push(`| ${r.from.join(', ')} | ${r.to} | ${r.actors.join(', ')} | ${r.guards.map((g) => `\`${g}\``).join(', ') || '—'} | ${r.note || '—'} |`);
  return out.join('\n');
}

export function renderStateMachinesDoc(): string {
  const parts = [
    '# Order state machines',
    '',
    '<!-- Generated from apps/api/src/orders/state/transitions.ts by `pnpm --filter @yetari/api docs:states`. Do not edit by hand. -->',
    '',
    'Fulfilment, payment, assignment and the pharmacy prescription check are **independent** state machines on one order (§2A.3, §5). Only `OrderStateService` (`apps/api/src/orders/state/`) changes them. Every change:',
    '',
    '- locks the order row (`SELECT … FOR UPDATE`) and, when the caller sends one, checks the order `version` (stale screens get `VERSION_CONFLICT`, §12.4);',
    '- checks that the transition exists (`TRANSITION_NOT_ALLOWED`), that the actor may make it (`ACTOR_NOT_ALLOWED`) and every prerequisite (`TRANSITION_PREREQUISITE` with the guard name);',
    '- bumps the version and appends an `OrderEvent` (machine, from, to, actor type and id, reason) in the same transaction. `OrderEvent` is append-only (database trigger).',
    '',
    '## Cascades',
    '',
    '- Payment `SUCCEEDED` while fulfilment is `CREATED` → fulfilment `PLACED`; for parcels, then `READY_FOR_PICKUP` (parcels skip merchant states).',
    '- Cash orders (pickup or dine-in paid on site) are `PLACED` when created (reason `PAY_ON_SITE`).',
    '- Fulfilment `CANCELLED` → payment `REFUND_PENDING` if it had succeeded; assignment `RELEASED` (if assigned) or `EXPIRED` (if offered).',
    '- Cancellation with reason `MERCHANT_ACCEPTANCE_TIMEOUT` counts a missed order for the store; after `orders.missedOrdersAutoPause` in a row the store is paused automatically (audited). An accepted order resets the count.',
    '',
  ];
  for (const [machine, rows] of Object.entries(MACHINE_TABLES)) {
    parts.push(`## ${TITLES[machine] ?? machine}`, '', mermaid(rows), '', table(rows), '');
  }
  parts.push('## Prerequisites', '', '| Name | Meaning |', '| --- | --- |');
  for (const [g, text] of Object.entries(GUARD_DOCS) as Array<[Guard, string]>) parts.push(`| \`${g}\` | ${text} |`);
  parts.push('');
  return parts.join('\n');
}
