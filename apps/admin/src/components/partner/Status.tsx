import { StatusPill } from '../../app/StatusPill';
import { getTranslator } from '../../app/i18n';

const GOOD = ['APPROVED', 'OPEN', 'ACTIVE', 'NOT_REQUIRED'];
const BAD = ['SUSPENDED', 'REJECTED', 'ARCHIVED', 'CLOSED'];

/** A merchant, store, product or moderation status as icon + text. */
export async function Status({ status }: { status: string }) {
  const { t, has } = await getTranslator();
  const key = `partner.status.${status}`;
  return <StatusPill kind={GOOD.includes(status) ? 'success' : BAD.includes(status) ? 'error' : 'pending'} label={has(key) ? t(key as Parameters<typeof t>[0]) : status} />;
}
