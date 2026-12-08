import type { StatusKind } from '@yetari/ui/native';

export function statusKind(s: string): StatusKind {
  if (s === 'DELIVERED' || s === 'COLLECTED') return 'success';
  if (s === 'CANCELLED' || s === 'FAILED') return 'error';
  return 'pending';
}

export const finished = (s: string) => ['DELIVERED', 'COLLECTED', 'CANCELLED', 'FAILED'].includes(s);

/** Steps shown on the tracking screen, by way of getting the order. */
export const steps = (fulfilment: string) =>
  fulfilment === 'PICKUP' ? ['PLACED', 'MERCHANT_ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'COLLECTED'] : ['PLACED', 'MERCHANT_ACCEPTED', 'PREPARING', 'READY_FOR_PICKUP', 'PICKED_UP', 'DELIVERED'];
export const parcelSteps = ['PLACED', 'READY_FOR_PICKUP', 'PICKED_UP', 'DELIVERED'];
