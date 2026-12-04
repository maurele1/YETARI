import { cookies } from 'next/headers';
import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE, apiBase } from '../../../lib/session';

/** GeoJSON download of a city's zones, as the signed-in staff member (the API checks geo.VIEW). */
export async function GET(req: NextRequest) {
  const token = (await cookies()).get(COOKIE.access)?.value;
  if (!token) return NextResponse.redirect(new URL('/sign-in', req.url));
  const city = req.nextUrl.searchParams.get('city') ?? '';
  const res = await fetch(`${apiBase()}/v1/admin/geo/cities/${encodeURIComponent(city)}/zones/geojson`, {
    headers: { authorization: `Bearer ${token}` },
    cache: 'no-store',
  });
  if (!res.ok) return new NextResponse(null, { status: res.status });
  return new NextResponse(await res.text(), {
    headers: { 'content-type': 'application/geo+json', 'content-disposition': 'attachment; filename="zones.geojson"' },
  });
}
