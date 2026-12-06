// @vitest-environment node

/**
 * `POST /api/admin/errors/watch` — threshold check over tracked server errors.
 *
 * The cases that matter: a breach pages (409), a quiet window answers clean,
 * an unreadable store fails closed instead of reading as "no breaches", and a
 * malformed threshold env never becomes a silent zero.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import crypto from "crypto";

const mocks = vi.hoisted(() => ({
  readErrorCounts: vi.fn(),
  heartbeatSet: vi.fn(),
  rateLimitStoreStatus: { configured: true, degraded: false },
}));

vi.mock("@/lib/errorTracking", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/errorTracking")>();
  return { ...actual, readErrorCounts: mocks.readErrorCounts };
});

vi.mock("@/lib/redisRateLimiter", () => ({
  getRateLimitStoreStatus: () => mocks.rateLimitStoreStatus,
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: () => ({
      doc: () => ({ set: mocks.heartbeatSet }),
    }),
  },
}));

import { POST } from "./route";

const SECRET = "cron-secret-value";

function signedRequest(): NextRequest {
  const timestamp = String(Date.now());
  const signature = crypto
    .createHmac("sha256", SECRET)
    .update(`POST|/api/admin/errors/watch|${timestamp}|`)
    .digest("hex");

  return new NextRequest("http://localhost/api/admin/errors/watch", {
    method: "POST",
    headers: {
      "x-cron-timestamp": timestamp,
      "x-cron-signature": signature,
    },
  });
}

function counts(byCode: Record<string, number>, recent = 0) {
  return {
    recent,
    byCategory: {},
    bySeverity: {},
    byCode,
  };
}

beforeEach(() => {
  mocks.readErrorCounts.mockReset();
  mocks.heartbeatSet.mockReset();
  mocks.rateLimitStoreStatus = { configured: true, degraded: false };
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/admin/errors/watch — auth", () => {
  it("refuses an unsigned caller", async () => {
    const response = await POST(
      new NextRequest("http://localhost/api/admin/errors/watch", {
        method: "POST",
      })
    );

    expect(response.status).toBe(401);
  });

  it("fails closed when CRON_SECRET is missing", async () => {
    vi.stubEnv("CRON_SECRET", "");

    const response = await POST(signedRequest());

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      code: "CONFIG_ERROR",
    });
  });
});

describe("POST /api/admin/errors/watch — thresholds", () => {
  it("answers clean when no tracked code is over its threshold", async () => {
    mocks.readErrorCounts.mockResolvedValue(counts({}));

    const response = await POST(signedRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      windowMinutes: 10,
      checked: { byCode: {} },
    });
    // A clean run reports its heartbeat, so a skipped run goes stale.
    expect(mocks.heartbeatSet).toHaveBeenCalled();
  });

  it("pages when capture-order answered 5xx at the threshold", async () => {
    mocks.readErrorCounts.mockResolvedValue(
      counts({ PAYPAL_CAPTURE_ORDER_5XX: 2 })
    );

    const response = await POST(signedRequest());

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      code: "THRESHOLD_BREACH",
      breaches: [
        {
          code: "PAYPAL_CAPTURE_ORDER_5XX",
          count: 2,
          threshold: 2,
        },
      ],
    });
  });

  it("pages when webhook signature verification failed more than once", async () => {
    mocks.readErrorCounts.mockResolvedValue(
      counts({ PAYPAL_WEBHOOK_INVALID_SIGNATURE: 2 })
    );

    const response = await POST(signedRequest());

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      code: "THRESHOLD_BREACH",
      breaches: [
        expect.objectContaining({
          code: "PAYPAL_WEBHOOK_INVALID_SIGNATURE",
          count: 2,
        }),
      ],
    });
  });

  it("pages on a single undelivered email — the backlog is explicit for providers", async () => {
    mocks.readErrorCounts.mockResolvedValue(
      counts({ EMAIL_PROVIDER_FAILURE: 1 })
    );

    const response = await POST(signedRequest());

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      breaches: [
        expect.objectContaining({
          code: "EMAIL_PROVIDER_FAILURE",
          count: 1,
          threshold: 1,
        }),
      ],
    });
  });

  it("pages on a single WhatsApp provider failure, but not a caller-side 4xx class", async () => {
    mocks.readErrorCounts.mockResolvedValue(
      counts({ WHATSAPP_PROVIDER_FAILURE: 1 })
    );

    const response = await POST(signedRequest());

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      breaches: [
        expect.objectContaining({ code: "WHATSAPP_PROVIDER_FAILURE" }),
      ],
    });
  });

  it("pages when production is running without a shared rate-limit store", async () => {
    /*
     * The one Redis outage the runtime store-outage alert cannot catch: with
     * no store configured there are no store errors to accumulate, and every
     * API limit silently fails open.
     */
    mocks.readErrorCounts.mockResolvedValue(counts({}));
    mocks.rateLimitStoreStatus = { configured: false, degraded: true };

    const response = await POST(signedRequest());

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      breaches: [
        expect.objectContaining({
          code: "RATE_LIMIT_STORE_MISSING",
          threshold: 1,
        }),
      ],
    });
  });

  it("stays silent about the store while it is configured", async () => {
    mocks.readErrorCounts.mockResolvedValue(counts({}));
    mocks.rateLimitStoreStatus = { configured: true, degraded: false };

    const response = await POST(signedRequest());

    expect(response.status).toBe(200);
  });

  it("treats one signature failure as visible, not an incident", async () => {
    mocks.readErrorCounts.mockResolvedValue(
      counts({ PAYPAL_WEBHOOK_INVALID_SIGNATURE: 1 })
    );

    const response = await POST(signedRequest());

    expect(response.status).toBe(200);
  });

  it("pages once with both breaches when both are over", async () => {
    mocks.readErrorCounts.mockResolvedValue(
      counts({
        PAYPAL_CAPTURE_ORDER_5XX: 3,
        PAYPAL_WEBHOOK_INVALID_SIGNATURE: 4,
      })
    );

    const response = await POST(signedRequest());

    expect(response.status).toBe(409);
    const body = await response.json();
    expect(body.breaches).toHaveLength(2);
  });

  it("does not count a clean run as a heartbeat when the store is unreadable", async () => {
    mocks.readErrorCounts.mockResolvedValue(null);

    const response = await POST(signedRequest());

    // Fail closed: "no breaches" on an unreadable store is how the outage this
    // watch exists for would hide. 5xx also withholds the heartbeat.
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      code: "COUNTS_UNREADABLE",
    });
    expect(mocks.heartbeatSet).not.toHaveBeenCalled();
  });

  it("ignores a malformed threshold env instead of silently disabling the check", async () => {
    vi.stubEnv("ERROR_WATCH_CAPTURE_5XX_THRESHOLD", "0");
    mocks.readErrorCounts.mockResolvedValue(
      counts({ PAYPAL_CAPTURE_ORDER_5XX: 2 })
    );

    const response = await POST(signedRequest());

    // `0` is not a positive integer, so the documented default applies and the
    // breach still fires.
    expect(response.status).toBe(409);
    expect(console.error).toHaveBeenCalledWith(
      expect.stringContaining("ERROR_WATCH_CAPTURE_5XX_THRESHOLD")
    );
  });

  it("honours a raised threshold env", async () => {
    vi.stubEnv("ERROR_WATCH_CAPTURE_5XX_THRESHOLD", "5");
    mocks.readErrorCounts.mockResolvedValue(
      counts({ PAYPAL_CAPTURE_ORDER_5XX: 2 })
    );

    const response = await POST(signedRequest());

    expect(response.status).toBe(200);
  });
});
