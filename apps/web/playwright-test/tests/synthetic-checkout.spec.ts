/**
 * Synthetic checkout: the one check that proves payments work end to end.
 *
 * Everything else in this repo proves the payment rail with a mocked PayPal
 * response or a recorded transaction id. This spec creates a *real* PayPal
 * order against the sandbox API through the staging deployment, has a *real*
 * sandbox buyer approve it in a browser, and captures through the app's own
 * route — so the credentials, the API, the pricing, the wallet hold release
 * and the settlement all run against the services they run against in
 * production.
 *
 *   1. Sign in as the seeded staging customer (Identity Toolkit).
 *   2. POST /api/paypal/create-order      → orderId (real sandbox API call)
 *   3. Approve in the sandbox             → browser at
 *      https://www.sandbox.paypal.com/checkoutnow?token=<orderId>
 *   4. POST /api/paypal/capture-order     → the app captures and settles
 *
 * ---------------------------------------------------------------------------
 * WHY THIS CANNOT SPEND REAL MONEY, EVEN ON A MISCONFIGURED STAGING
 * ---------------------------------------------------------------------------
 * Step 3 only ever happens on the *sandbox* domain, and a live PayPal order
 * cannot be approved there — the buyer login would fail, and capture is only
 * attempted after a successful approval. So a staging deployment that points
 * at live PayPal credentials fails this test at step 3 instead of charging a
 * real card. The precondition that makes this test meaningful is that
 * staging's PAYPAL_ENV is `sandbox`; DEPLOYMENT.md records it.
 *
 * ---------------------------------------------------------------------------
 * THE APPROVAL STEP IS THE FRAGILE PART
 * ---------------------------------------------------------------------------
 * PayPal's sandbox login and consent pages are theirs, not ours: selectors
 * change without notice. The steps use tolerant selectors and generous
 * timeouts, and attach a screenshot on failure. The first run against real
 * sandbox credentials may need a selector update — that is expected, and the
 * skip guards below mean the suite stays green until the secrets exist.
 *
 * Required environment (seeded by scripts/e2e/seed-checkout-fixture.mjs):
 *   BASE_URL                          staging origin (or localhost with
 *                                     E2E_ALLOW_LOCAL_REFUND_SMOKE=1)
 *   E2E_CHECKOUT_REQUEST_ID           the fixture request
 *   E2E_CHECKOUT_CUSTOMER_EMAIL       the fixture customer
 *   E2E_CHECKOUT_CUSTOMER_PASSWORD    its random per-run password
 *   E2E_FIREBASE_API_KEY              staging web API key (sign-in)
 *   E2E_PAYPAL_BUYER_EMAIL            sandbox buyer account
 *   E2E_PAYPAL_BUYER_PASSWORD         its password
 *   E2E_APPCHECK_DEBUG_TOKEN          registered App Check debug token
 *   E2E_FIREBASE_PROJECT_ID, E2E_FIREBASE_APP_ID   for the token exchange
 */
import { test, expect, type APIRequestContext } from "@playwright/test";

import { appCheckHeader } from "../support/appCheckDebugToken";

const env = process.env;
const baseUrl = env.BASE_URL ?? "";
const isRemoteTarget = !!baseUrl && !baseUrl.startsWith("http://localhost");
const allowLocal = env.E2E_ALLOW_LOCAL_REFUND_SMOKE === "1";

// The approval domain is hard-coded on purpose: see the fail-safe note above.
const SANDBOX_CHECKOUT_HOST = "https://www.sandbox.paypal.com";

const settings = {
  requestId: env.E2E_CHECKOUT_REQUEST_ID ?? "",
  customerEmail: env.E2E_CHECKOUT_CUSTOMER_EMAIL ?? "",
  customerPassword: env.E2E_CHECKOUT_CUSTOMER_PASSWORD ?? "",
  firebaseApiKey: env.E2E_FIREBASE_API_KEY ?? "",
  buyerEmail: env.E2E_PAYPAL_BUYER_EMAIL ?? "",
  buyerPassword: env.E2E_PAYPAL_BUYER_PASSWORD ?? "",
  /** The quote total the seeder wrote; keep in sync with E2E_SEED_GRAND_TOTAL. */
  grandTotal: Number(env.E2E_SEED_GRAND_TOTAL ?? 100),
};

/*
 * What the customer pays for a grandTotal quote, PayPal-only.
 *
 * ShipIN does not absorb PayPal's fee (calculateProcessingFee, absorbFee:
 * false): the client declares the PayPal share up front and the wallet covers
 * the rest, so a PayPal-only checkout must declare the grossed-up total —
 * (amount + fixed) / (1 - percentage), computed on integer cents like the
 * route does. Duplicated here rather than imported because the spec runs
 * outside the app's tsconfig; if the constants drift, create-order answers
 * 400 and this comment is where to look.
 */
const PAYPAL_PERCENTAGE = 0.044;
const PAYPAL_FIXED_FEE_CENTS = 30;

function paypalOnlyTotal(grandTotal: number): number {
  const grandTotalCents = Math.round(grandTotal * 100);
  const totalCents = Math.round(
    (grandTotalCents + PAYPAL_FIXED_FEE_CENTS) / (1 - PAYPAL_PERCENTAGE)
  );
  return totalCents / 100;
}

const missing = [
  !isRemoteTarget &&
    !allowLocal &&
    "BASE_URL (must point at staging, or set E2E_ALLOW_LOCAL_REFUND_SMOKE=1)",
  !settings.requestId && "E2E_CHECKOUT_REQUEST_ID",
  !settings.customerEmail && "E2E_CHECKOUT_CUSTOMER_EMAIL",
  !settings.customerPassword && "E2E_CHECKOUT_CUSTOMER_PASSWORD",
  !settings.firebaseApiKey && "E2E_FIREBASE_API_KEY",
  !settings.buyerEmail && "E2E_PAYPAL_BUYER_EMAIL (a sandbox buyer account)",
  !settings.buyerPassword && "E2E_PAYPAL_BUYER_PASSWORD",
].filter(Boolean) as string[];

type CreateOrderResponse = {
  success?: boolean;
  orderId?: string;
  paypalAmount?: number;
  error?: string;
};

type CaptureResponse = {
  success?: boolean;
  error?: string;
  code?: string;
  captureId?: string;
  /** The route exposes the captured figure as paypalAmount (not amountPaid). */
  paypalAmount?: number;
  paymentMethod?: string;
};

async function signIn(request: APIRequestContext): Promise<string> {
  const url = `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${settings.firebaseApiKey}`;
  const response = await request.post(url, {
    data: {
      email: settings.customerEmail,
      password: settings.customerPassword,
      returnSecureToken: true,
    },
  });

  expect(
    response.ok(),
    `customer sign-in failed (HTTP ${response.status()}): ${await response.text()}`
  ).toBe(true);

  const body = (await response.json()) as { idToken?: string };
  expect(body.idToken, "Identity Toolkit returned no idToken").toBeTruthy();
  return body.idToken as string;
}

const apiHeaders = async (idToken: string) => ({
  Authorization: `Bearer ${idToken}`,
  // Staging enforces App Check; the request fixture exchanges the registered
  // debug token over the REST API (see the refund smoke for the same trade).
  ...(await appCheckHeader()),
});

/**
 * CI-log diagnostics without tripping the repo's no-console rule: Playwright
 * workers stream stdout, so these lines land in the job log exactly where a
 * person debugging a nightly failure looks.
 */
function diag(message: string): void {
  process.stdout.write(`[synthetic-checkout] ${message}
`);
}

async function attachFailureShot(page: import("@playwright/test").Page) {
  await test
    .info()
    .attach("paypal-page", {
      body: await page.screenshot({ fullPage: true }),
      contentType: "image/png",
    })
    .catch(() => {});
  // The report lives only on the runner; the CI log is what a person reads.
  // Where the buyer is and what the page says turns ORDER_NOT_APPROVED from a
  // guess into a diagnosis.
  const url = page.url();
  const text = await page
    .locator("body")
    .innerText()
    .then((t) => t.replace(/\s+/g, " ").slice(0, 500))
    .catch(() => "<could not read body text>");
  diag(`[synthetic-checkout] buyer page after failure: ${url}`);
  diag(`[synthetic-checkout] page text: ${text}`);
}

test.describe("Synthetic checkout (staging, PayPal sandbox)", () => {
  test.describe.configure({ mode: "serial" });

  test.skip(
    missing.length > 0,
    `synthetic checkout needs: ${missing.join(", ")}`
  );

  test("creates, approves and captures a sandbox PayPal order", async ({
    request,
    page,
  }) => {
    // Playwright's default 30s is for fast UI tests; this one signs in, walks
    // a third-party approval flow and captures — all of it external latency.
    test.setTimeout(360_000);

    const idToken = await signIn(request);
    const headers = await apiHeaders(idToken);

    // --- 1. Create the order: the app prices it from the stored quote and
    // calls the sandbox API itself. A failure here is a create-order defect,
    // not a PayPal-UI problem, and it fails before any browser is involved.
    const created = await request.post("/api/paypal/create-order", {
      headers,
      data: {
        requestId: settings.requestId,
        amount: paypalOnlyTotal(settings.grandTotal),
        paymentType: "main",
      },
    });

    expect(
      created.ok(),
      `create-order failed (HTTP ${created.status()}): ${await created.text()}`
    ).toBe(true);

    const createdBody = (await created.json()) as CreateOrderResponse;
    const orderId = createdBody.orderId ?? "";
    expect(orderId, "create-order returned no orderId").toBeTruthy();
    expect(
      createdBody.paypalAmount,
      "create-order returned no paypalAmount to capture against"
    ).toBeGreaterThan(0);

    // --- 2. Approve as the sandbox buyer. Every selector below belongs to
    // PayPal's sandbox pages; the failure shot is the diagnostic that matters
    // when they change.
    // 2a. Sign the buyer in at the sandbox sign-in page FIRST. Driving login
    // inside the checkout does not survive the sandbox's guest-first layout:
    // checkoutnow opens "Check out as a guest ... Pay With Card", the account
    // form's selectors match the guest form's fields, and a card-less fixture
    // buyer stalls there while capture answers ORDER_NOT_APPROVED (the first
    // live runs did exactly this, twice). With a session cookie the checkout
    // skips the chooser and lands straight on the consent step.
    await page.goto("https://www.sandbox.paypal.com/signin", {
      waitUntil: "domcontentloaded",
    });

    const emailField = page
      .locator("#email, input[name='login_email'], #splitLoginEmail")
      .first();
    await emailField.waitFor({ state: "visible", timeout: 90_000 });
    await emailField.fill(settings.buyerEmail);

    await page.locator("#btnNext, #btnLogin").first().click();

    const passwordField = page.locator("input[type='password']").first();
    await passwordField.waitFor({ state: "visible", timeout: 90_000 });
    await passwordField.fill(settings.buyerPassword);

    // The password step's submit is a plain button labelled "Log In" - no id,
    // no type=submit (the old ids are gone from PayPal's sign-in).
    await page.getByRole("button", { name: "Log In" }).click();

    // Signed in when PayPal shows the account shell. Waiting for the shell is
    // what makes the next navigation a checkout-on-session instead of a
    // chooser; the URL is the stable signal, the page text is not.
    await page
      .waitForURL(/myaccount|smarthelp|signout|welcome/, { timeout: 60_000 })
      .catch(() => {
        diag(
          `[synthetic-checkout] buyer sign-in did not land on the account shell; still on ${page.url()}`
        );
      });

    // 2b. Approve the order. Signed in, checkoutnow goes straight to consent.
    await page.goto(`${SANDBOX_CHECKOUT_HOST}/checkoutnow?token=${orderId}`, {
      waitUntil: "domcontentloaded",
    });

    // If the checkout still opens on the guest page despite the session (the
    // sandbox does this when it does not recognise the session), take the
    // escape hatch rather than filling the guest card flow.
    if (
      await page
        .getByText("Check out as a guest")
        .first()
        .isVisible({ timeout: 10_000 })
        .catch(() => false)
    ) {
      const loginEscape = page
        .locator("a:has-text('Log In'), button:has-text('Log In')")
        .first();
      await loginEscape.click();
      const againEmail = page
        .locator("#email, input[name='login_email'], #splitLoginEmail")
        .first();
      await againEmail.waitFor({ state: "visible", timeout: 90_000 });
      await againEmail.fill(settings.buyerEmail);
      await page.locator("#btnNext, #btnLogin").first().click();
      const againPassword = page.locator("input[type='password']").first();
      await againPassword.waitFor({ state: "visible", timeout: 90_000 });
      await againPassword.fill(settings.buyerPassword);
      // The password step's submit is a plain button labelled "Log In" - no id,
      // no type=submit (the old ids are gone from PayPal's sign-in).
      await page.getByRole("button", { name: "Log In" }).click();
    }

    // The consent flow is a two-step walk on the sandbox: "Review Order"
    // first (seen live: the review page with the buyer's chosen payment
    // source), then the final pay button. Neither the button ids nor the
    // labels are stable ("Pay Now", "Agree & Pay", "Continue", "Complete
    // Purchase"), so click whichever consent-family button is visible, up to
    // three times, until the redirect out of PayPal carries the PayerID.
    for (let step = 0; step < 3; step++) {
      const consent = page
        .locator(
          "#payment-submit-btn, [data-testid='submitButtonInitial'], " +
            "button:has-text('Agree & Pay'), button:has-text('Pay Now'), " +
            "button:has-text('Continue'), button:has-text('Review Order'), " +
            "button:has-text('Complete Purchase')"
        )
        .first();
      if (!(await consent.isVisible({ timeout: 15_000 }).catch(() => false))) {
        break;
      }
      // A consent button can sit disabled while the payment source resolves
      // (seen live); a bounded click lets the loop re-enter and click again
      // once PayPal re-enables it, instead of burning the whole budget here.
      await consent.click({ timeout: 20_000 }).catch(() => {});
      await page.waitForLoadState("domcontentloaded").catch(() => {});
    }

    // Approval is complete when PayPal redirects back out of its checkout:
    // the return URL carries PayerID= for a completed approval. A fixed sleep
    // after the click races the SPA's own round trips — the first live run
    // captured three seconds into the approval and PayPal answered
    // ORDER_NOT_APPROVED. If no redirect arrives (no return_url, or the
    // consent click missed), the capture below is still the real verdict; its
    // screenshot shows whatever page the buyer was left on.
    await page.waitForURL(/PayerID=/, { timeout: 60_000 }).catch(() => {
      diag(
        `[synthetic-checkout] no PayerID redirect within 60s; buyer still on ${page.url()}`
      );
    });
    await page.waitForLoadState("domcontentloaded").catch(() => {});

    // --- 3. Capture through the app's own route. This is the step the whole
    // check exists for: real capture at PayPal, real settlement in Firestore.
    const captured = await request.post("/api/paypal/capture-order", {
      headers,
      data: {
        requestId: settings.requestId,
        orderID: orderId,
        amount: createdBody.paypalAmount,
        paymentType: "main",
      },
    });

    if (!captured.ok()) {
      await attachFailureShot(page);
    }

    const captureBody = (await captured.json()) as CaptureResponse;
    expect(
      captured.ok(),
      `capture-order failed (HTTP ${captured.status()}): ${JSON.stringify(captureBody)}`
    ).toBe(true);
    expect(captureBody.success).toBe(true);
    expect(captureBody.captureId, "capture returned no captureId").toBeTruthy();
    expect(captureBody.paymentMethod).toBe("paypal");
    // The route's main-payment response exposes the captured figure as
    // paypalAmount (amountPaid is not a field it returns).
    expect(captureBody.paypalAmount).toBeGreaterThan(0);
  });
});
