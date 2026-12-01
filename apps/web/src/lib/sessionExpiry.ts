/**
 * Session-expiry signal.
 *
 * `apiClient` retries a 401 once with a force-refreshed token. If the retry is
 * still rejected, the sign-in itself is gone and the only fix is signing in
 * again. That is the moment to tell the user — not every 401, because App Check,
 * MFA, email verification and a missing profile are all 401s with different
 * fixes.
 */

export const SESSION_EXPIRED_EVENT = "shipin:session-expired";

const NOT_EXPIRY_CODES = new Set([
  "APP_CHECK_FAILED",
  "USER_PROFILE_NOT_FOUND",
  "EMAIL_VERIFICATION_REQUIRED",
  "MFA_REQUIRED",
  "MFA_SETUP_REQUIRED",
]);

export function isSessionExpiry(status: number, code: string): boolean {
  return status === 401 && !NOT_EXPIRY_CODES.has(code);
}

export function notifySessionExpired(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(SESSION_EXPIRED_EVENT));
}
