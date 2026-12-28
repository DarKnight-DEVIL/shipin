// @vitest-environment node

/**
 * Structured error tracking.
 *
 * The value of this module is what it refuses to do: throw, duplicate an alert
 * for one incident, or carry a credential into a chat channel. Each of those has
 * a test, because each is a way an error reporter makes an outage worse.
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/** The SDK is imported statically by the module under test (Cloudflare adapter). */
const sentry = vi.hoisted(() => ({ captureException: vi.fn() }));

vi.mock("@sentry/nextjs/cloudflare", () => sentry);

const state = vi.hoisted(() => ({
  redis: null as null | {
    hincrby: ReturnType<typeof vi.fn>;
    expire: ReturnType<typeof vi.fn>;
    hgetall: ReturnType<typeof vi.fn>;
    set?: ReturnType<typeof vi.fn>;
  },
}));

vi.mock("./redisRateLimiter", () => ({
  getSharedRedisClient: () => state.redis,
}));

vi.mock("./logger", () => ({
  childLogger: () => ({
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
    debug: vi.fn(),
  }),
}));

import {
  buildErrorAlertPayload,
  buildErrorEvent,
  captureServerError,
  fingerprintFor,
  normaliseMessage,
  readErrorCounts,
  readAlertDeliveryStatus,
  redactMessageForAlert,
  resetErrorTrackingForTests,
  resolveErrorAlertWebhook,
  setErrorAlertSenderForTests,
} from "./errorTracking";

beforeEach(() => {
  resetErrorTrackingForTests();
  sentry.captureException.mockReset();
  state.redis = null;
  vi.stubEnv("ERROR_ALERT_WEBHOOK_URL", "https://hooks.test/errors");
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("fingerprints", () => {
  it("treats one broken code path as one incident, whatever the ids", () => {
    const first = buildErrorEvent(
      new Error("Request req_ABC123 failed for user 42"),
      {
        category: "payment-settlement",
        code: "SETTLEMENT_FAILED",
      }
    );
    const second = buildErrorEvent(
      new Error("Request req_XYZ999 failed for user 77"),
      { category: "payment-settlement", code: "SETTLEMENT_FAILED" }
    );

    expect(first.fingerprint).toBe(second.fingerprint);
  });

  it("separates different failures", () => {
    const a = buildErrorEvent(new Error("amount mismatch"), {
      category: "payment-drift",
      code: "DRIFT",
    });
    const b = buildErrorEvent(new Error("amount mismatch"), {
      category: "payment-drift",
      code: "OTHER",
    });

    expect(a.fingerprint).not.toBe(b.fingerprint);
    expect(fingerprintFor("payment-drift", "DRIFT", "amount mismatch")).toMatch(
      /^payment-drift:[0-9a-f]{16}$/
    );
  });

  it("normalises ids and numbers out of the message", () => {
    expect(
      normaliseMessage("topup 3f1c0a1e-0000-4000-8000-000000000000 amount 4200")
    ).toBe("topup <uuid> amount <n>");
  });
});

describe("what leaves the process", () => {
  it("redacts anything key-shaped and truncates the rest", () => {
    const event = buildErrorEvent(new Error("boom"), {
      category: "mfa-store",
      context: {
        authorization: "Bearer secret",
        idToken: "abc",
        privateKey: "-----BEGIN",
        requestId: "req-1",
        longValue: "x".repeat(500),
        nested: { deep: "value" },
        count: 2,
      },
    });

    expect(event.context).toMatchObject({
      authorization: "[redacted]",
      idToken: "[redacted]",
      privateKey: "[redacted]",
      requestId: "req-1",
      nested: "[object]",
      count: 2,
    });
    expect(String(event.context.longValue)).toHaveLength(200);
    expect(JSON.stringify(event)).not.toContain("BEGIN");
  });

  it("redacts PII and tokens inside context string values", () => {
    const event = buildErrorEvent(new Error("boom"), {
      category: "unhandled",
      context: {
        detail: "mail to user@example.com failed for 123-456-7890",
      },
    });

    expect(event.context.detail).toBe("mail to [email] failed for [phone]");
  });

  it("redacts PII inside context string values, not just key names", () => {
    const event = buildErrorEvent(new Error("boom"), {
      category: "unhandled",
      context: { detail: "mail to user@example.com failed for 123-456-7890" },
    });

    expect(String(event.context.detail)).toBe(
      "mail to [email] failed for [phone]"
    );
  });

  it("redacts credential-bearing query params in messages and context", () => {
    const event = buildErrorEvent(new Error("fetch failed"), {
      category: "unhandled",
      context: {
        detail:
          "request to /verify-email?oobCode=live-code&mode=verify and /unsubscribe?uid=u1&token=tok123 failed",
      },
    });
    // The message is built from the Error above; assert the redaction helper
    // itself on a URL-bearing text.
    expect(String(event.context.detail)).not.toContain("live-code");
    expect(String(event.context.detail)).toContain("oobCode=[redacted]");
    expect(String(event.context.detail)).toContain("mode=verify");
    expect(String(event.context.detail)).not.toContain("tok123");
  });

  it("caps the number of context keys", () => {
    const context = Object.fromEntries(
      Array.from({ length: 30 }, (_, index) => [`key${index}`, index])
    );

    expect(
      Object.keys(
        buildErrorEvent(new Error("x"), { category: "unhandled", context })
          .context
      )
    ).toHaveLength(12);
  });
});

describe("alerting", () => {
  it("sends one structured alert", async () => {
    const sent: Array<{ payload: unknown; url: string }> = [];
    setErrorAlertSenderForTests(async (payload, url) => {
      sent.push({ payload, url });
    });

    await captureServerError(new Error("PayPal and Firestore disagree"), {
      category: "payment-drift",
      severity: "critical",
      code: "PAYMENT_DRIFT",
      context: { requestId: "req-1", drift: 1 },
    });

    expect(sent).toHaveLength(1);
    expect(sent[0].url).toBe("https://hooks.test/errors");
    expect(sent[0].payload).toMatchObject({
      content: expect.stringContaining("Payment drift needs a human"),
      embeds: [
        expect.objectContaining({
          title: "Payment drift needs a human",
          fields: expect.arrayContaining([
            { name: "Code", value: "`PAYMENT_DRIFT`", inline: true },
          ]),
        }),
      ],
    });
  });

  it("pages once for one incident, not once per occurrence", async () => {
    const sender = vi.fn(async () => {});
    setErrorAlertSenderForTests(sender);

    for (let index = 0; index < 5; index += 1) {
      await captureServerError(new Error("revocation store unreachable"), {
        category: "mfa-store",
        code: "MFA_STORE_DOWN",
      });
    }

    expect(sender).toHaveBeenCalledTimes(1);
  });

  it("still alerts per instance when no shared store is configured", async () => {
    const sender = vi.fn(async () => {});
    setErrorAlertSenderForTests(sender);

    await captureServerError(new Error("cron failed"), { category: "cron" });
    await captureServerError(new Error("cron failed"), { category: "cron" });

    expect(sender).toHaveBeenCalledTimes(1);
  });

  it("never throws when the webhook fails", async () => {
    setErrorAlertSenderForTests(async () => {
      throw new Error("discord down");
    });

    await expect(
      captureServerError(new Error("boom"), { category: "unhandled" })
    ).resolves.toBeUndefined();
  });

  it("records a failed delivery so health can see a dead webhook", async () => {
    setErrorAlertSenderForTests(async () => {
      throw new Error("discord down");
    });

    await captureServerError(new Error("boom"), { category: "unhandled" });

    await expect(readAlertDeliveryStatus()).resolves.toEqual({
      webhookConfigured: true,
      recentFailures: 1,
    });
  });

  it("counts delivery failures across instances via the shared store", async () => {
    state.redis = {
      hincrby: vi.fn(async () => 1),
      expire: vi.fn(async () => "OK"),
      hgetall: vi.fn(async () => ({ "1000": "3" })),
    };
    setErrorAlertSenderForTests(async () => {
      throw new Error("discord down");
    });

    await captureServerError(new Error("boom"), { category: "unhandled" });

    expect(state.redis.hincrby).toHaveBeenCalledWith(
      "shipin:errors:alertDeliveries",
      expect.any(String),
      1
    );
  });

  it("does nothing but log when no webhook is configured", async () => {
    vi.stubEnv("ERROR_ALERT_WEBHOOK_URL", "");
    vi.stubEnv("ALERT_WEBHOOK_URL", "");
    vi.stubEnv("BREACH_ALERT_WEBHOOK_URL", "");
    const sender = vi.fn(async () => {});
    setErrorAlertSenderForTests(sender);

    expect(resolveErrorAlertWebhook()).toBeNull();
    await captureServerError(new Error("boom"), { category: "unhandled" });

    expect(sender).not.toHaveBeenCalled();
  });

  it("falls back to the breach channel when the dedicated one is unset", () => {
    vi.stubEnv("ERROR_ALERT_WEBHOOK_URL", "");
    vi.stubEnv("ALERT_WEBHOOK_URL", "");
    vi.stubEnv("BREACH_ALERT_WEBHOOK_URL", "https://hooks.test/breach");

    expect(resolveErrorAlertWebhook()).toBe("https://hooks.test/breach");
  });

  it("reuses the App Check channel when nothing error-specific is set", () => {
    // The operator already has a working Discord channel; refusing to use it
    // would leave error tracking silent until a fourth variable is added.
    vi.stubEnv("ERROR_ALERT_WEBHOOK_URL", "");
    vi.stubEnv("ALERT_WEBHOOK_URL", "");
    vi.stubEnv("BREACH_ALERT_WEBHOOK_URL", "");
    vi.stubEnv("APP_CHECK_ALERT_WEBHOOK_URL", "https://hooks.test/appcheck");

    expect(resolveErrorAlertWebhook()).toBe("https://hooks.test/appcheck");
  });

  it("colours a critical alert differently from a warning", () => {
    const critical = buildErrorAlertPayload(
      buildErrorEvent(new Error("x"), {
        category: "payment-drift",
        severity: "critical",
      })
    );
    const warning = buildErrorAlertPayload(
      buildErrorEvent(new Error("x"), {
        category: "payment-drift",
        severity: "warning",
      })
    );

    expect(critical.embeds[0].color).not.toBe(warning.embeds[0].color);
  });

  it("redacts PII and tokens from the alert description but keeps ids readable", () => {
    const payload = buildErrorAlertPayload(
      buildErrorEvent(
        new Error(
          " Firestore doc users/jane.dev@gmail.com not found; contact +919876543210, " +
            "order SHP-2026-0042, amount 4200, auth Bearer eyJhbGciOi.eyJzdWIiOi.J9sig"
        ),
        { category: "unhandled" }
      )
    );

    const description = payload.embeds[0].description;
    expect(description).not.toContain("jane.dev@gmail.com");
    expect(description).toContain("[email]");
    expect(description).not.toContain("+919876543210");
    expect(description).toContain("[phone]");
    expect(description).not.toContain("eyJ");
    expect(description).toContain("[token]");
    // Diagnostic values survive: order ids, amounts and counts stay readable.
    expect(description).toContain("SHP-2026-0042");
    expect(description).toContain("4200");
  });

  it("leaves messages without PII untouched by redaction", () => {
    expect(
      redactMessageForAlert("Sweep failed for order SHP-2026-0042: 1 item")
    ).toBe("Sweep failed for order SHP-2026-0042: 1 item");
  });
});

describe("counts for /api/health", () => {
  it("tallies by category, severity and machine code from the shared store", async () => {
    const bucket = String(Math.floor(Date.now() / (5 * 60 * 1000)));

    state.redis = {
      hincrby: vi.fn(async () => 1),
      expire: vi.fn(async () => 1),
      hgetall: vi.fn(async () => ({
        [`${bucket}:payment-drift:critical`]: 2,
        [`${bucket}:code:PAYPAL_AMOUNT_MISMATCH`]: 2,
        [`${bucket}:cron:error`]: 1,
        [`${Number(bucket) - 9}:payment-drift:critical`]: 99,
      })),
    };

    await expect(readErrorCounts()).resolves.toEqual({
      recent: 3,
      byCategory: { "payment-drift": 2, cron: 1 },
      bySeverity: { critical: 2, error: 1 },
      byCode: { PAYPAL_AMOUNT_MISMATCH: 2 },
    });
  });

  it("counts locally when there is no shared store", async () => {
    await captureServerError(new Error("one"), {
      category: "mfa-store",
      code: "A",
    });
    await captureServerError(new Error("two"), { category: "cron", code: "B" });

    const counts = await readErrorCounts();

    expect(counts.recent).toBe(2);
    expect(counts.byCategory).toEqual({ "mfa-store": 1, cron: 1 });
    expect(counts.byCode).toEqual({ A: 1, B: 1 });
  });

  it("returns null instead of local counts when the shared store is required and broken", async () => {
    /*
     * The error-watch cron must never read "no breaches" from a store it could
     * not see. `/api/health` keeps the local fallback: a degraded probe should
     * still say what this instance saw.
     */
    await captureServerError(new Error("one"), {
      category: "mfa-store",
      code: "A",
    });

    state.redis = {
      hincrby: vi.fn(async () => 1),
      expire: vi.fn(async () => 1),
      hgetall: vi.fn(async () => {
        throw new Error("upstash unavailable");
      }),
    };

    await expect(
      readErrorCounts(Date.now(), { sharedOnly: true })
    ).resolves.toBe(null);
    // Without the flag the probe keeps its local fallback.
    await expect(readErrorCounts()).resolves.toMatchObject({ recent: 1 });
  });

  it("returns null when no shared store is configured and one is required", async () => {
    await expect(
      readErrorCounts(Date.now(), { sharedOnly: true })
    ).resolves.toBe(null);
  });
});

describe("Sentry reporting", () => {
  it("sends payment drift, cron and MFA failures with the event's identity", async () => {
    // A webhook message is one line; a stack is what diagnoses the incident.
    const cases = [
      {
        error: new Error("PayPal and Firestore disagree"),
        options: {
          category: "payment-drift" as const,
          severity: "critical" as const,
          code: "PAYMENT_DRIFT",
          context: { requestId: "req-1" },
        },
      },
      {
        error: new Error("the quote sweep did not run"),
        options: { category: "cron" as const, code: "QUOTE_SWEEP" },
      },
      {
        error: new Error("revocation store unreachable"),
        options: {
          category: "mfa-store" as const,
          severity: "critical" as const,
          code: "MFA_STORE_DOWN",
        },
      },
    ];

    for (const { error, options } of cases) {
      sentry.captureException.mockClear();
      await captureServerError(error, options);

      const event = buildErrorEvent(error, options);
      const call = sentry.captureException.mock.calls[0];

      expect(call, options.category).toBeDefined();
      expect(call[0]).toBe(error);
      expect(call[1]).toMatchObject({
        fingerprint: [event.fingerprint],
        tags: {
          category: options.category,
          code: event.code,
          severity: event.severity,
        },
      });
    }
  });

  it("maps severity onto Sentry's levels", async () => {
    await captureServerError(new Error("payment drift"), {
      category: "payment-drift",
      severity: "critical",
    });

    expect(sentry.captureException.mock.calls[0][1]).toMatchObject({
      level: "fatal",
    });
  });

  it("still reports to Sentry when no alert webhook is configured", async () => {
    // The gap this closes: the old code returned before the webhook resolve, so
    // a deployment with a DSN but no chat channel lost the stack entirely.
    for (const key of [
      "ERROR_ALERT_WEBHOOK_URL",
      "ALERT_WEBHOOK_URL",
      "APP_CHECK_ALERT_WEBHOOK_URL",
      "BREACH_ALERT_WEBHOOK_URL",
    ]) {
      vi.stubEnv(key, "");
    }

    await captureServerError(new Error("cron failed"), { category: "cron" });

    expect(sentry.captureException).toHaveBeenCalledTimes(1);
  });

  it("never throws when the Sentry SDK does", async () => {
    sentry.captureException.mockImplementation(() => {
      throw new Error("sentry down");
    });

    await expect(
      captureServerError(new Error("boom"), { category: "unhandled" })
    ).resolves.toBeUndefined();
  });
});
