/**
 * Client-side helpers for the page session.
 *
 * The session lives in an HttpOnly cookie, so nothing is stored in
 * localStorage. This module only talks to /api/auth/session, and both calls are
 * best-effort by design:
 *
 *  - Minting must never block a sign-in. If the call fails, the user still
 *    signs in; the admin layout will simply redirect to /login once, and the
 *    login page re-mints (see LoginClient) instead of looping.
 *  - Clearing must never block a sign-out. A leftover cookie is bounded by its
 *    own one-hour lifetime and cannot outlive the role check anyway.
 */

import { customerApi } from "@/lib/customerApiClient";

const SESSION_PATH = "/api/auth/session";

/** Mint (or refresh) the page session for the currently signed-in user. */
export async function startPageSession(): Promise<void> {
  await customerApi(SESSION_PATH, { method: "POST" });
}

/** Clear the page session (call on sign-out). Never throws. */
export async function endPageSession(idToken: string): Promise<void> {
  try {
    await fetch(SESSION_PATH, {
      method: "DELETE",
      headers: { Authorization: `Bearer ${idToken}` },
      credentials: "same-origin",
      cache: "no-store",
    });
  } catch {
    // See above: the cookie expires on its own.
  }
}
