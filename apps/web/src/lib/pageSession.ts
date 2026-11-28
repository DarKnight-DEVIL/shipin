/**
 * Page session — SERVER ONLY.
 *
 * Every page in this app authenticates with the Firebase *client* SDK, so a
 * navigation to /admin carries no bearer token and the server had no way to
 * know who was asking: the admin shell was rendered for anyone, and only the
 * client-side AdminGuard redirected afterwards. `firestore.rules` and the API
 * routes were never reachable that way, but the page itself was served.
 *
 * This module is the missing server-verifiable identity for a *page* request.
 * The client mints it once through `POST /api/auth/session` (which runs the
 * normal customer gate: App Check, ID token, verified email, account state) and
 * the admin layout verifies it before rendering anything.
 *
 * Design notes:
 *
 *  - It carries only `uid` and a lifetime. It does NOT carry a role: the
 *    layout re-reads `users/{uid}.role` from Firestore on every request, so a
 *    demotion or a ban takes effect on the next navigation instead of when
 *    this cookie expires. A role baked into a cookie would be a second, stale
 *    source of truth.
 *  - The signing key is derived from `MFA_SESSION_SECRET` with a context
 *    string rather than being that secret, so a page-session token can never
 *    be replayed as an MFA elevation token (or as a tracking / unsubscribe
 *    link, which share the same secret). Domain separation, not key reuse.
 *  - HttpOnly + SameSite=Strict + Secure (in production): page script cannot
 *    read it and another origin cannot send it.
 *  - One hour, absolute. Sign-out clears it explicitly; the short lifetime is
 *    the backstop for a browser that is closed on instead.
 */

import "server-only";

import crypto from "crypto";

import { isProduction } from "@/config/env";
import { PAGE_SESSION_COOKIE } from "@/config/pageSessionCookie";
import { createSecureCookieHeader } from "./securityHeaders";

export { PAGE_SESSION_COOKIE };

/**
 * How long a page session lasts.
 *
 * Short on purpose: it gates the admin *shell*, and the authoritative check
 * (role + account state) runs on every navigation anyway. The client refreshes
 * it on each sign-in, and sign-out clears it.
 */
export const PAGE_SESSION_TTL_MS = 60 * 60 * 1000;

/** Bumped if the payload shape changes; older tokens are simply rejected. */
const SESSION_VERSION = 1;

/** Context string that separates this key from every other use of the secret. */
const KEY_CONTEXT = "shipin.page-session.v1";

export interface PageSession {
  uid: string;
  /** Unix epoch seconds. */
  expiresAt: number;
}

/**
 * Signing key.
 *
 * Derived, never the raw secret: HMAC(secret, context) gives an independent
 * key for this token type. A missing or short secret is a configuration error
 * — minting throws, verification returns null so a page request redirects
 * instead of 500-ing.
 */
function getSigningKey(): Buffer | null {
  const secret = process.env.MFA_SESSION_SECRET?.trim();

  if (!secret || secret.length < 32) return null;

  return crypto.createHmac("sha256", secret).update(KEY_CONTEXT).digest();
}

function sign(payload: string): string | null {
  const key = getSigningKey();

  if (!key) return null;

  return crypto.createHmac("sha256", key).update(payload).digest("base64url");
}

function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, "utf8");
  const right = Buffer.from(b, "utf8");

  if (left.length !== right.length) return false;

  return crypto.timingSafeEqual(left, right);
}

/** Mint a page-session token for `uid`. Throws when the secret is unusable. */
export function createPageSessionToken(
  uid: string,
  now: number = Date.now()
): { token: string; expiresAt: number } {
  const issuedAt = Math.floor(now / 1000);
  const expiresAt = issuedAt + Math.floor(PAGE_SESSION_TTL_MS / 1000);
  const payload = `${SESSION_VERSION}.${uid}.${issuedAt}.${expiresAt}`;
  const encoded = Buffer.from(payload, "utf8").toString("base64url");
  const signature = sign(payload);

  if (!signature) {
    throw new Error(
      "MFA_SESSION_SECRET is required (min 32 chars) to sign page sessions."
    );
  }

  return { token: `${encoded}.${signature}`, expiresAt };
}

/**
 * Verify a page-session token.
 *
 * Returns null for anything invalid, expired, or unverifiable (including a
 * missing signing secret) — the caller treats null as "not signed in", which
 * is the safe direction for a gate.
 */
export function verifyPageSessionToken(
  token: string | null | undefined,
  now: number = Date.now()
): PageSession | null {
  if (!token) return null;

  const separator = token.lastIndexOf(".");

  if (separator <= 0 || separator === token.length - 1) return null;

  const encoded = token.slice(0, separator);
  const signature = token.slice(separator + 1);

  let payload: string;

  try {
    payload = Buffer.from(encoded, "base64url").toString("utf8");
  } catch {
    return null;
  }

  const expected = sign(payload);

  if (!expected || !safeEqual(signature, expected)) return null;

  const [version, uid, issuedAt, expiresAt] = payload.split(".");

  if (version !== String(SESSION_VERSION) || !uid) return null;

  const issued = Number(issuedAt);
  const expires = Number(expiresAt);

  if (!Number.isFinite(issued) || !Number.isFinite(expires)) return null;

  const nowSeconds = Math.floor(now / 1000);

  if (expires <= nowSeconds) return null;

  // Reject tokens "issued in the future" beyond a small clock skew allowance.
  if (issued > nowSeconds + 60) return null;

  return { uid, expiresAt: expires };
}

/** `Set-Cookie` value that starts a page session. */
export function createPageSessionCookieHeader(token: string): string {
  return createSecureCookieHeader(PAGE_SESSION_COOKIE, token, {
    httpOnly: true,
    secure: isProduction,
    sameSite: "strict",
    path: "/",
    maxAge: Math.floor(PAGE_SESSION_TTL_MS / 1000),
  });
}

/**
 * `Set-Cookie` value that ends a page session.
 *
 * Built explicitly because the shared helper only emits `Max-Age` for non-zero
 * values, and a removal cookie needs `Max-Age=0` plus an expiry in the past.
 */
export function clearPageSessionCookieHeader(): string {
  const parts = [
    `${PAGE_SESSION_COOKIE}=`,
    "Path=/",
    "Max-Age=0",
    "Expires=Thu, 01 Jan 1970 00:00:00 GMT",
    "HttpOnly",
    "SameSite=Strict",
  ];

  if (isProduction) parts.push("Secure");

  return parts.join("; ");
}
