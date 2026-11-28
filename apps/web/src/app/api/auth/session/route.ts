import { NextRequest, NextResponse } from "next/server";

import { requireAuthAccount } from "@/lib/auth";
import {
  clearPageSessionCookieHeader,
  createPageSessionCookieHeader,
  createPageSessionToken,
} from "@/lib/pageSession";
import { withErrorHandler } from "@/utils/errors";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/auth/session
 *
 * Mints the signed page-session cookie the admin layout verifies before it
 * renders any admin HTML.
 *
 * The Firebase client SDK authenticates pages, so a page navigation has no
 * bearer token and the server cannot tell a signed-out visitor from an
 * administrator. This route is the one place that turns a verified ID token
 * into something a page request can present, and it deliberately runs the
 * standard customer gate — App Check, a valid token, a verified email and an
 * account that is not disabled, suspended, banned or deleted — before it sets
 * anything. The role is NOT baked into the cookie: the admin layout re-reads
 * `users/{uid}.role` on every navigation.
 */
export const POST = withErrorHandler(async (request: NextRequest) => {
  const auth = await requireAuthAccount(request);

  if (auth instanceof NextResponse) return auth;

  const { token, expiresAt } = createPageSessionToken(auth.token.uid);

  const response = NextResponse.json(
    { success: true, expiresAt },
    { status: 200, headers: NO_STORE }
  );

  response.headers.append("Set-Cookie", createPageSessionCookieHeader(token));

  return response;
});

/**
 * DELETE /api/auth/session
 *
 * Clears the page-session cookie on sign-out.
 *
 * A valid ID token is required, but the admin role is not: an account whose
 * role was just revoked must still be able to drop its own cookie. As with the
 * MFA session, clearing the browser copy is all this route can do — the cookie
 * is stateless — which is why its lifetime is short and every admin navigation
 * re-checks the role.
 */
export const DELETE = withErrorHandler(async (request: NextRequest) => {
  const auth = await requireAuthAccount(request);

  if (auth instanceof NextResponse) return auth;

  const response = NextResponse.json(
    { success: true },
    { status: 200, headers: NO_STORE }
  );

  response.headers.append("Set-Cookie", clearPageSessionCookieHeader());

  return response;
});
