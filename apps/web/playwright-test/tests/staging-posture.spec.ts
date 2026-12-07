/**
 * Security posture, asserted against a deployed environment.
 *
 * The local E2E suite (`scripts/e2e-local.mjs`) deliberately disables the
 * security controls that need real infrastructure: the emulators cannot mint
 * App Check tokens, there is no shared rate-limit store, and the MFA denylist
 * store is absent. That is fine for the flows under test — but it means the
 * local suite can never notice a deployment whose controls are off when they
 * should be on.
 *
 * This spec closes that gap the cheap way: against a remote target it reads
 * the public `/api/health` probe and asserts the posture that target should
 * have. The posture differs by target, on purpose:
 *
 *   - A production deployment must have everything on: App Check not disabled,
 *     the shared rate-limit store configured, the MFA denylist fail-closed.
 *   - Staging runs the documented lighter posture (staging-bootstrap.yml):
 *     no Upstash (rate limits fall back to in-memory behind
 *     RATE_LIMIT_STORE_OPTIONAL=1), no reCAPTCHA site key (the browser runs
 *     the App Check debug path behind NEXT_PUBLIC_FIREBASE_APP_CHECK_DEBUG,
 *     with the token registered in the staging project), and mail
 *     unconfigured. Asserting production posture there would just document
 *     the bootstrap. What staging must still never be: a denylist that
 *     degraded into accepting elevation sessions without a revocation check.
 *
 * It runs in CI's `e2e` job whenever `E2E_STAGING_URL` is set — the same run
 * that exercises the signed-in smoke against staging — and skips everywhere
 * else. Read-only: one unauthenticated GET.
 */
import { test, expect } from "@playwright/test";

const baseUrl = process.env.BASE_URL ?? "";
const isRemoteTarget = !!baseUrl && !baseUrl.startsWith("http://localhost");
const isStagingTarget =
  isRemoteTarget &&
  !!process.env.E2E_STAGING_URL &&
  baseUrl === process.env.E2E_STAGING_URL;

test.skip(
  !isRemoteTarget,
  "posture assertions need a deployed target; the local suite disables these controls by design"
);

interface HealthBody {
  status: string;
  redis: { configured: boolean };
  appCheck: { status: string };
  mfaDenylist: { mode: string; degraded: boolean };
}

async function health(request: import("@playwright/test").APIRequestContext) {
  const response = await request.get("/api/health");
  expect(response.ok()).toBeTruthy();
  return (await response.json()) as HealthBody;
}

test.describe("deployed security posture", () => {
  test("App Check is not disabled", async ({ request }) => {
    test.skip(
      isStagingTarget,
      "staging runs the App Check debug path by design - no reCAPTCHA site key; see staging-bootstrap.yml"
    );
    const body = await health(request);

    // "disabled" means the deployment neither enforces nor is configured —
    // exactly the `APP_CHECK_ENFORCEMENT=false` drift this spec exists to
    // catch. "configured" (site key set, enforcement off) is still reported
    // and warned about by health; tighten this to `enforced` once production
    // commits to enforcement.
    expect(["enforced", "configured"]).toContain(body.appCheck.status);
  });

  test("the shared rate-limit store is configured", async ({ request }) => {
    test.skip(
      isStagingTarget,
      "staging has no Upstash by design - RATE_LIMIT_STORE_OPTIONAL=1; see staging-bootstrap.yml"
    );
    const body = await health(request);

    // A deployment without the store enforces per-instance limits and fails
    // open on limiter outages — the one configuration the startup validator
    // treats as fatal in production. Staging must not drift into it either.
    expect(body.redis.configured).toBe(true);
  });

  test("the MFA denylist is fail-closed and not degraded", async ({
    request,
  }) => {
    const body = await health(request);

    // Degraded means elevation sessions are being accepted without a
    // revocation check - the one posture no target is allowed, production or
    // staging. (The store-less fallback itself is staging's deliberate shape;
    // it fails closed, which this assertion pins.)
    expect(body.mfaDenylist.degraded).toBe(false);
    if (!isStagingTarget) {
      // mode "open" accepts elevation sessions without a revocation check; it
      // is an explicit operator choice that must never appear on a deployed
      // target.
      expect(body.mfaDenylist.mode).toBe("closed");
    }
  });
});
