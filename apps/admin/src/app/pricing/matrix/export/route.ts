import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE, apiBase } from '../../../../lib/session';

/** CSV download of a neighbourhood grid, as the signed-in staff member (the API checks pricing.VIEW). */
export async function GET(req: NextRequest) {
  const token = (await cookies()).get(COOKIE.access)?.value;
  if (!token) return NextResponse.redirect(new URL('/sign-in', req.url));
  const city = req.nextUrl.searchParams.get('city') ?? '';
  const service = req.nextUrl.searchParams.get('service') ?? '';
  const res = await fetch(`${apiBase()}/v1/admin/pricing/matrix/${encodeURIComponent(city)}/${encodeURIComponent(service)}/export`, {
    headers: { authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  if (!res.ok) return new NextResponse(null, { status: res.status });
  return new NextResponse(await res.text(), {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="matrix-${service.replace(/[^A-Z]/g, '')}.csv"`,
    },
  });
}
