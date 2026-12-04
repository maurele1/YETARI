'use server';

import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { callApi } from '../lib/api';
import { COOKIE, clearSession } from '../lib/session';

/** Ends this session on the server, then clears the cookies. */
export async function signOut(): Promise<void> {
  const token = (await cookies()).get(COOKIE.access)?.value;
  if (token) await callApi('/v1/auth/logout', { method: 'POST', token });
  await clearSession();
  redirect('/sign-in');
}
