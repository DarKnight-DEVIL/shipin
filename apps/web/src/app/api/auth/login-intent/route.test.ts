/**
 * Integration tests for the login-intent API route.
 * Tests the rate limiting and response structure.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";

// Mock dependencies
vi.mock("@/lib/rateLimiter", () => ({
  loginRateLimiter: {
    record: vi.fn(),
  },
  isRateLimited: vi.fn(),
  addRateLimitHeaders: vi.fn(),
}));

vi.mock("@/lib/loginRisk", () => ({
  LOGIN_DEVICE_COOKIE: "shipin_login_device",
  createDeviceCookie: vi.fn(() => "shipin_login_device=fake; Path=/"),
  evaluateLoginRisk: vi.fn(async () => ({
    allowed: true,
    retryAfterMs: 0,
    degraded: false,
  })),
  issueDeviceId: vi.fn(() => "issued-device"),
  recordLoginAttempt: vi.fn(async () => {}),
  recordLoginFailure: vi.fn(async () => {}),
  verifyDeviceCookie: vi.fn(() => null),
}));

vi.mock("@/lib/loginRiskCaptcha", () => ({
  isLoginCaptchaConfigured: vi.fn(() => false),
  assessLoginCaptcha: vi.fn(),
}));

import {
  isLoginCaptchaConfigured,
  assessLoginCaptcha,
} from "@/lib/loginRiskCaptcha";

const mockIsCaptchaConfigured = vi.mocked(isLoginCaptchaConfigured);
const mockAssessLoginCaptcha = vi.mocked(assessLoginCaptcha);

vi.mock("@/utils/errors", () => ({
  withErrorHandler: (handler: unknown) => handler,
}));

import {
  loginRateLimiter,
  isRateLimited,
  addRateLimitHeaders,
} from "@/lib/rateLimiter";
import {
  evaluateLoginRisk,
  recordLoginAttempt,
  recordLoginFailure,
  verifyDeviceCookie,
} from "@/lib/loginRisk";
import { POST } from "./route";

const mockRecordLoginAttempt = vi.mocked(recordLoginAttempt);

const mockLoginRateLimiter = vi.mocked(loginRateLimiter);
const mockIsRateLimited = vi.mocked(isRateLimited);
const mockAddRateLimitHeaders = vi.mocked(addRateLimitHeaders);
const mockEvaluateLoginRisk = vi.mocked(evaluateLoginRisk);

const mockRecordLoginFailure = vi.mocked(recordLoginFailure);
const mockVerifyDeviceCookie = vi.mocked(verifyDeviceCookie);

function createMockRequest(headers: Record<string, string> = {}): Request {
  return {
    headers: {
      get: (key: string) => headers[key.toLowerCase()] || null,
    },
  } as unknown as Request;
}

describe("POST /api/auth/login-intent", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // Mirror the real helper so the route's header contract is exercised;
    // `afterEach` resets implementations, so this must be set every test.
    mockAddRateLimitHeaders.mockImplementation(
      (
        headers: Headers,
        result: { limit: number; remaining: number; reset: number }
      ) => {
        headers.set("X-RateLimit-Limit", String(result.limit));
        headers.set("X-RateLimit-Remaining", String(result.remaining));
        headers.set(
          "X-RateLimit-Reset",
          String(Math.floor(result.reset / 1000))
        );
      }
    );
    mockEvaluateLoginRisk.mockResolvedValue({
      allowed: true,
      retryAfterMs: 0,
      degraded: false,
    });
    mockVerifyDeviceCookie.mockReturnValue(null);
  });

  afterEach(() => {
    vi.resetAllMocks();
  });

  it("allows request when under rate limit", async () => {
    mockLoginRateLimiter.record.mockResolvedValue({
      ok: true,
      limit: 5,
      remaining: 4,
      reset: Date.now() + 60000,
    });
    mockIsRateLimited.mockReturnValue(false);

    const request = createMockRequest({ "x-vercel-forwarded-for": "1.2.3.4" });
    const response = await POST(request);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.allowed).toBe(true);
    expect(typeof body.reset).toBe("number");
  });

  it("returns 429 when rate limited", async () => {
    mockLoginRateLimiter.record.mockResolvedValue({
      ok: false,
      limit: 5,
      remaining: 0,
      reset: Date.now() + 60000,
    });
    mockIsRateLimited.mockReturnValue(true);

    const request = createMockRequest({ "x-vercel-forwarded-for": "1.2.3.4" });
    const response = await POST(request);

    expect(response.status).toBe(429);
    const body = await response.json();
    expect(body.success).toBe(false);
    expect(body.code).toBe("RATE_LIMIT_ERROR");
    expect(body.error).toContain("sign-in attempts");
  });

  it("includes rate limit headers in response", async () => {
    mockLoginRateLimiter.record.mockResolvedValue({
      ok: true,
      limit: 5,
      remaining: 4,
      reset: 1234567890,
    });
    mockIsRateLimited.mockReturnValue(false);

    const request = createMockRequest({ "x-vercel-forwarded-for": "1.2.3.4" });
    const response = await POST(request);

    expect(response.headers.get("X-RateLimit-Limit")).toBe("5");
    expect(response.headers.get("X-RateLimit-Remaining")).toBe("4");
    // The helper emits the reset as epoch seconds, not milliseconds.
    expect(response.headers.get("X-RateLimit-Reset")).toBe("1234567");
  });

  it("allows the attempt and says so when the store is unavailable", async () => {
    // A missing store or a Redis outage must not lock every customer out of
    // signing in; the route allows the attempt and marks the response degraded.
    mockLoginRateLimiter.record.mockResolvedValue({
      ok: false,
      unavailable: true,
      limit: 5,
      remaining: 0,
      reset: Date.now() + 60000,
    } as never);
    mockIsRateLimited.mockReturnValue(true);

    const request = createMockRequest({ "x-vercel-forwarded-for": "1.2.3.4" });
    const response = await POST(request);

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toEqual({
      allowed: true,
      degraded: true,
    });
  });

  it("returns 429 with Retry-After when the risk gate delays the attempt", async () => {
    mockLoginRateLimiter.record.mockResolvedValue({
      ok: true,
      limit: 5,
      remaining: 4,
      reset: Date.now() + 60000,
    });
    mockIsRateLimited.mockReturnValue(false);
    mockEvaluateLoginRisk.mockResolvedValue({
      allowed: false,
      retryAfterMs: 3_000,
      degraded: false,
    });

    const request = createMockRequest({ "x-vercel-forwarded-for": "1.2.3.4" });
    const response = await POST(request);

    expect(response.status).toBe(429);
    const body = await response.json();
    expect(body.code).toBe("LOGIN_DELAYED");
    expect(response.headers.get("Retry-After")).toBe("3");
  });

  it("records a reported failure without gating", async () => {
    mockLoginRateLimiter.record.mockResolvedValue({
      ok: true,
      limit: 5,
      remaining: 4,
      reset: Date.now() + 60000,
    });
    mockIsRateLimited.mockReturnValue(false);

    const request = {
      headers: { get: (_k: string) => null },
      json: async () => ({ email: "user@example.com", outcome: "failure" }),
    } as unknown as Request;
    const response = await POST(request);

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.recorded).toBe(true);
    expect(mockRecordLoginFailure).toHaveBeenCalled();
    expect(mockEvaluateLoginRisk).not.toHaveBeenCalled();
  });

  // ---- Phase 2: the captcha waiver on the LOGIN_DELAYED path ----

  const delayedRequest = (body: unknown) =>
    ({
      headers: { get: (_k: string) => null },
      json: async () => body,
    }) as unknown as Request;

  const delayState = () => {
    mockLoginRateLimiter.record.mockResolvedValue({
      ok: true,
      limit: 5,
      remaining: 4,
      reset: Date.now() + 60000,
    });
    mockIsRateLimited.mockReturnValue(false);
    mockEvaluateLoginRisk.mockResolvedValue({
      allowed: false,
      retryAfterMs: 8_000,
      degraded: false,
    });
  };

  it("offers the captcha waiver only when the deployment is configured", async () => {
    delayState();
    mockIsCaptchaConfigured.mockReturnValue(false);

    const response = await POST(delayedRequest({ email: "u@x.com" }));

    expect(response.status).toBe(429);
    const body = await response.json();
    expect(body.code).toBe("LOGIN_DELAYED");
    // Unconfigured deployment: pure Phase 1, no waiver offered.
    expect(body.captchaRequired).toBe(false);
  });

  it("offers the captcha waiver when configured", async () => {
    delayState();
    mockIsCaptchaConfigured.mockReturnValue(true);

    const response = await POST(delayedRequest({ email: "u@x.com" }));

    expect(response.status).toBe(429);
    const body = await response.json();
    expect(body.captchaRequired).toBe(true);
    expect(mockAssessLoginCaptcha).not.toHaveBeenCalled();
  });

  it("waives the delay when the assessment passes", async () => {
    delayState();
    mockIsCaptchaConfigured.mockReturnValue(true);
    mockAssessLoginCaptcha.mockResolvedValue({ passed: true, score: 0.92 });

    const response = await POST(
      delayedRequest({ email: "u@x.com", captchaToken: "tok-1" })
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.allowed).toBe(true);
    expect(mockAssessLoginCaptcha).toHaveBeenCalledWith("tok-1");
    // The attempt still counts toward velocity.
    expect(mockRecordLoginAttempt).toHaveBeenCalled();
  });

  it("keeps the delay when the assessment fails", async () => {
    delayState();
    mockIsCaptchaConfigured.mockReturnValue(true);
    mockAssessLoginCaptcha.mockResolvedValue({
      passed: false,
      score: 0.1,
      reason: "low-score",
    });

    const response = await POST(
      delayedRequest({ email: "u@x.com", captchaToken: "tok-2" })
    );

    expect(response.status).toBe(429);
    const body = await response.json();
    expect(body.code).toBe("LOGIN_DELAYED");
    expect(body.captchaRequired).toBe(true);
  });

  it("never assesses when unconfigured, even with a token present", async () => {
    delayState();
    mockIsCaptchaConfigured.mockReturnValue(false);

    const response = await POST(
      delayedRequest({ email: "u@x.com", captchaToken: "tok-3" })
    );

    expect(response.status).toBe(429);
    expect(mockAssessLoginCaptcha).not.toHaveBeenCalled();
  });
});
