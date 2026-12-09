/**
 * Calls between the people of an order (§16.6) behind one interface: number
 * masking where a provider exists, otherwise plain dialling. Either way the
 * number is only handed out during an active order and every hand-out is
 * logged by ContactService.
 */
export interface CallProvider {
  readonly name: string;
  /** What the caller's phone should dial to reach `targetE164` about this order. */
  connect(req: { orderId: string; callerId: string; targetE164: string }): Promise<{ method: 'DIRECT' | 'MASKED'; dial: string; expiresAt: Date | null }>;
}

export const CALL_PROVIDER = Symbol('CALL_PROVIDER');

/** No masking: the caller dials the number itself (pilot default, active orders only). */
export class DirectCallProvider implements CallProvider {
  readonly name = 'direct';
  async connect(req: { targetE164: string }) {
    return { method: 'DIRECT' as const, dial: req.targetE164, expiresAt: null };
  }
}
