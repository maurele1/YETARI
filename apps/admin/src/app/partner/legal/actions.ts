'use server';

import { redirect } from 'next/navigation';
import { partnerApi } from '../../../lib/api';

export async function acceptPartnerLegal(form: FormData): Promise<void> {
  const accepted = form.getAll('doc').map((v) => {
    const [kind, ...rest] = String(v).split('@');
    return { kind, version: rest.join('@') };
  });
  await partnerApi('/v1/me/legal/accept', { method: 'POST', body: { accepted } });
  redirect('/partner');
}
