import { describe, expect, it } from 'vitest';
import { createRestClient, newIdempotencyKey } from '../src/rest';

describe('generated REST client', () => {
  it('sends typed requests with the access token and Idempotency-Key', async () => {
    const seen: Request[] = [];
    const fetchImpl = (async (input: Request) => {
      seen.push(input);
      return new Response(JSON.stringify({ id: 'o1' }), { status: 201, headers: { 'content-type': 'application/json' } });
    }) as unknown as typeof fetch;
    const api = createRestClient({ baseUrl: 'https://api.test/', getAccessToken: () => 'tok', fetchImpl });
    const key = newIdempotencyKey();
    const r = await api.POST('/v1/orders', { params: { header: { 'Idempotency-Key': key } }, body: { quoteId: '00000000-0000-4000-8000-000000000000' } });
    expect(r.response.status).toBe(201);
    expect(seen[0]?.url).toBe('https://api.test/v1/orders');
    expect(seen[0]?.headers.get('authorization')).toBe('Bearer tok');
    expect(seen[0]?.headers.get('idempotency-key')).toBe(key);
    expect(key).toMatch(/^[A-Za-z0-9_\-:.]{8,128}$/);
  });
});
