import { beforeEach, describe, expect, it, vi, afterEach } from "vitest";

/**
 * Phase 2 of the login risk gate: the reCAPTCHA Enterprise assessment.
 *
 * The contract that matters is the failure direction: every abnormal answer —
 * endpoint down, malformed body, wrong action, low score, missing config —
 * resolves to `passed: false`. The assessment can only ever ADD friction to a
 * delayed attempt, never remove it, so an outage must not open the gate.
 */

const h = vi.hoisted(() => ({
  transport: vi.fn(),
  env: {
    apiKey: "test-api-key",
    projectId: "test-project",
    siteKey: "test-site-key",
    minScore: "" as string,
  },
}));

vi.mock("@/config/env", () => ({
  get serverEnv() {
    return {
      FIREBASE_ADMIN_PROJECT_ID: h.env.projectId,
    };
  },
  get clientEnv() {
    return {
      NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY: h.env.siteKey,
    };
  },
}));

vi.mock("@/lib/http", () => ({
  fetchWithTimeout: (...args: unknown[]) => h.transport(...args),
}));

import {
  assessLoginCaptcha,
  isLoginCaptchaConfigured,
  LOGIN_CAPTCHA_ACTION,
} from "./loginRiskCaptcha";

function assessmentResponse(overrides: {
  valid?: boolean;
  action?: string;
  score?: number;
}) {
  return {
    ok: true,
    json: async () => ({
      tokenProperties: {
        valid: overrides.valid ?? true,
        action: overrides.action ?? LOGIN_CAPTCHA_ACTION,
      },
      riskAnalysis: { score: overrides.score ?? 0.9 },
    }),
  };
}

beforeEach(() => {
  h.transport.mockReset().mockResolvedValue(assessmentResponse({}));
  h.env.apiKey = "test-api-key";
  h.env.projectId = "test-project";
  h.env.siteKey = "test-site-key";
  h.env.minScore = "";
  delete process.env.RECAPTCHA_ENTERPRISE_API_KEY;
  delete process.env.LOGIN_CAPTCHA_MIN_SCORE;
});

afterEach(() => {
  vi.restoreAllMocks();
  delete process.env.RECAPTCHA_ENTERPRISE_API_KEY;
  delete process.env.LOGIN_CAPTCHA_MIN_SCORE;
});

describe("isLoginCaptchaConfigured", () => {
  it("is false until the operator sets the assessments API key", () => {
    // The gate is opt-in per deployment: without the key Phase 2 is off and
    // the pure Phase 1 delay applies. Its absence is a decision, not an error.
    expect(isLoginCaptchaConfigured()).toBe(false);

    process.env.RECAPTCHA_ENTERPRISE_API_KEY = "test-api-key";
    expect(isLoginCaptchaConfigured()).toBe(true);
  });

  it("needs the project id and site key too", () => {
    process.env.RECAPTCHA_ENTERPRISE_API_KEY = "test-api-key";
    h.env.projectId = "";
    expect(isLoginCaptchaConfigured()).toBe(false);

    h.env.projectId = "test-project";
    h.env.siteKey = "";
    expect(isLoginCaptchaConfigured()).toBe(false);
  });
});

describe("assessLoginCaptcha", () => {
  it("passes a valid, correctly bound, high-scoring assessment", async () => {
    process.env.RECAPTCHA_ENTERPRISE_API_KEY = "test-api-key";

    await expect(assessLoginCaptcha("token-1")).resolves.toEqual({
      passed: true,
      score: 0.9,
    });

    const [url, init] = h.transport.mock.calls[0];
    expect(String(url)).toContain(
      "recaptchaenterprise.googleapis.com/v1/projects/test-project/assessments"
    );
    expect(String(url)).toContain("key=test-api-key");
    const body = JSON.parse(String(init?.body ?? "{}"));
    expect(body.event).toMatchObject({
      token: "token-1",
      siteKey: "test-site-key",
      expectedAction: LOGIN_CAPTCHA_ACTION,
    });
  });

  it("fails an invalid token", async () => {
    process.env.RECAPTCHA_ENTERPRISE_API_KEY = "test-api-key";
    h.transport.mockResolvedValue(assessmentResponse({ valid: false }));

    await expect(assessLoginCaptcha("token-1")).resolves.toMatchObject({
      passed: false,
      reason: "invalid-token",
    });
  });

  it("fails a token bound to a different action", async () => {
    // Action binding is what stops a token minted on some other widget from
    // waiving the login delay.
    process.env.RECAPTCHA_ENTERPRISE_API_KEY = "test-api-key";
    h.transport.mockResolvedValue(assessmentResponse({ action: "checkout" }));

    await expect(assessLoginCaptcha("token-1")).resolves.toMatchObject({
      passed: false,
      reason: "action-mismatch",
    });
  });

  it("fails a score below the threshold", async () => {
    process.env.RECAPTCHA_ENTERPRISE_API_KEY = "test-api-key";
    h.transport.mockResolvedValue(assessmentResponse({ score: 0.2 }));

    await expect(assessLoginCaptcha("token-1")).resolves.toMatchObject({
      passed: false,
      reason: "low-score",
      score: 0.2,
    });
  });

  it("honours an operator-set threshold, clamped into 0..1", async () => {
    process.env.RECAPTCHA_ENTERPRISE_API_KEY = "test-api-key";

    process.env.LOGIN_CAPTCHA_MIN_SCORE = "0.3";
    h.transport.mockResolvedValue(assessmentResponse({ score: 0.4 }));
    await expect(assessLoginCaptcha("t")).resolves.toMatchObject({
      passed: true,
    });

    process.env.LOGIN_CAPTCHA_MIN_SCORE = "5";
    h.transport.mockResolvedValue(assessmentResponse({ score: 0.99 }));
    await expect(assessLoginCaptcha("t")).resolves.toMatchObject({
      passed: false,
      reason: "low-score",
    });
  });

  it("fails without a waiver when the endpoint errors", async () => {
    // An assessment outage must not open the gate: the client keeps waiting
    // out the delay, which decays on its own.
    process.env.RECAPTCHA_ENTERPRISE_API_KEY = "test-api-key";
    h.transport.mockRejectedValue(new Error("timeout"));

    await expect(assessLoginCaptcha("token-1")).resolves.toMatchObject({
      passed: false,
      reason: "assessment-unavailable",
      score: null,
    });
  });

  it("fails without a waiver on a non-OK response", async () => {
    process.env.RECAPTCHA_ENTERPRISE_API_KEY = "test-api-key";
    h.transport.mockResolvedValue({ ok: false, status: 500 });

    await expect(assessLoginCaptcha("token-1")).resolves.toMatchObject({
      passed: false,
      reason: "assessment-unavailable",
    });
  });

  it("answers not-configured without touching the endpoint", async () => {
    // No key set: Phase 2 is off. The route checks this first, but the
    // assessment itself must also refuse rather than call with a blank key.
    h.transport.mockResolvedValue(assessmentResponse({}));

    await expect(assessLoginCaptcha("token-1")).resolves.toMatchObject({
      passed: false,
      reason: "not-configured",
    });
    expect(h.transport).not.toHaveBeenCalled();
  });
});
