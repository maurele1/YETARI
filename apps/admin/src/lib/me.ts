import { cache } from 'react';
import { adminApi } from './api';

export interface Me {
  user: { id: string; displayName: string | null; phone: string | null; email: string | null; preferredLanguage: string; twoStepEnabled: boolean };
  staff: { position: string; scopeType: string; scopeId: string }[];
  permissions: string[];
  legalPending: string[];
}

/** The signed-in staff member, read once per request. */
export const getMe = cache(async (): Promise<Me | null> => {
  const r = await adminApi<Me>('/v1/me');
  return r.ok ? r.data : null;
});

export function canSee(me: Me | null, permission: string): boolean {
  return Boolean(me?.permissions.includes(permission));
}
