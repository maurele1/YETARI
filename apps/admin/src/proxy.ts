import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE, apiBase, cookieOptions, type Tokens } from './lib/session';

const PUBLIC = [/^\/sign-in(\/|$)/, /^\/invite\//];
const REFRESH_MARGIN_MS = 30_000;

/**
 * Keeps the staff session alive: refreshes the access token shortly before it
 * expires (staff sessions keep their absolute end, so two-step verification is
 * repeated regularly) and sends signed-out visitors to the sign-in page.
 * Authorisation itself is always decided by the API.
 */
export async function proxy(req: NextRequest) {
  const path = req.nextUrl.pathname;
  if (PUBLIC.some((r) => r.test(path))) return NextResponse.next();

  const access = req.cookies.get(COOKIE.access)?.value;
  const exp = Number(req.cookies.get(COOKIE.accessExpires)?.value ?? 0);
  if (access && exp - Date.now() > REFRESH_MARGIN_MS) return NextResponse.next();

  const refresh = req.cookies.get(COOKIE.refresh)?.value;
  const toSignIn = () => {
    const url = req.nextUrl.clone();
    url.pathname = '/sign-in';
    url.search = path === '/' ? '' : `?next=${encodeURIComponent(path + req.nextUrl.search)}`;
    const res = NextResponse.redirect(url);
    for (const name of [COOKIE.access, COOKIE.accessExpires, COOKIE.refresh]) res.cookies.delete(name);
    return res;
  };
  if (!refresh) return toSignIn();

  let tokens: Tokens;
  try {
    const r = await fetch(`${apiBase()}/v1/auth/refresh`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ refreshToken: refresh }),
      cache: 'no-store',
    });
    if (!r.ok) return toSignIn();
    tokens = (await r.json()) as Tokens;
  } catch {
    // API unreachable: let the page render its own "cannot connect" state.
    return NextResponse.next();
  }

  // The page rendered by this request must already see the new tokens.
  const accessExp = String(new Date(tokens.accessExpiresAt).getTime());
  req.cookies.set(COOKIE.access, tokens.accessToken);
  req.cookies.set(COOKIE.accessExpires, accessExp);
  req.cookies.set(COOKIE.refresh, tokens.refreshToken);
  const res = NextResponse.next({ request: { headers: req.headers } });
  const until = cookieOptions(new Date(tokens.refreshExpiresAt));
  res.cookies.set(COOKIE.access, tokens.accessToken, until);
  res.cookies.set(COOKIE.accessExpires, accessExp, until);
  res.cookies.set(COOKIE.refresh, tokens.refreshToken, until);
  return res;
}

export const config = {
  matcher: ['/((?!_next/|favicon.ico|.*\\.(?:png|svg|ico|woff2?)$).*)'],
};
