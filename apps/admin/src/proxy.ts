import { NextResponse, type NextRequest } from 'next/server';
import { COOKIE, PARTNER_COOKIE, apiBase, cookieOptions, type Tokens } from './lib/session';

const PUBLIC = [/^\/sign-in(\/|$)/, /^\/invite\//, /^\/partner\/sign-in(\/|$)/];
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

  // The partner portal (/partner) keeps its own session, separate from staff sign-in.
  const partner = /^\/partner(\/|$)/.test(path);
  const names = partner ? PARTNER_COOKIE : COOKIE;
  const signInPath = partner ? '/partner/sign-in' : '/sign-in';
  const access = req.cookies.get(names.access)?.value;
  const exp = Number(req.cookies.get(names.accessExpires)?.value ?? 0);
  if (access && exp - Date.now() > REFRESH_MARGIN_MS) return NextResponse.next();

  const refresh = req.cookies.get(names.refresh)?.value;
  const toSignIn = () => {
    const url = req.nextUrl.clone();
    url.pathname = signInPath;
    url.search = path === '/' || path === '/partner' ? '' : `?next=${encodeURIComponent(path + req.nextUrl.search)}`;
    const res = NextResponse.redirect(url);
    for (const name of [names.access, names.accessExpires, names.refresh]) res.cookies.delete(name);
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
  req.cookies.set(names.access, tokens.accessToken);
  req.cookies.set(names.accessExpires, accessExp);
  req.cookies.set(names.refresh, tokens.refreshToken);
  const res = NextResponse.next({ request: { headers: req.headers } });
  const until = cookieOptions(new Date(tokens.refreshExpiresAt));
  res.cookies.set(names.access, tokens.accessToken, until);
  res.cookies.set(names.accessExpires, accessExp, until);
  res.cookies.set(names.refresh, tokens.refreshToken, until);
  return res;
}

export const config = {
  matcher: ['/((?!_next/|favicon.ico|.*\\.(?:png|svg|ico|woff2?)$).*)'],
};
