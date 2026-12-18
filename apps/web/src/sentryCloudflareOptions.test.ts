/**
 * `sentryCloudflareOptions` — the Worker-side Sentry options.
 *
 * The Worker creates its client per request, so these options are the only
 * place the redaction contract applies on Cloudflare. `sentry.edge.config`
 * serves the proxy; the two must pin the same v10 data-collection defaults, or
 * privacy depends on which runtime happened to serve the request (the Node
 * server config that used to mirror them was removed with the Node Sentry
 * build - see `docs/postmortems/2026-12-15-worker-cpu-ceiling.md`).
 */

import { describe, expect, it } from "vitest";

import {
  cloudflareSentryOptions,
  dsnFingerprint,
} from "./sentryCloudflareOptions";

describe("cloudflareSentryOptions", () => {
  it("disables the client when no DSN is set", () => {
    const options = cloudflareSentryOptions({});

    expect(options.dsn).toBe("");
    expect(options.enabled).toBe(false);
  });

  it("enables the client when a DSN is set", () => {
    const options = cloudflareSentryOptions({
      SENTRY_DSN: "https://key@sentry.io/1",
    });

    expect(options.dsn).toBe("https://key@sentry.io/1");
    expect(options.enabled).toBe(true);
  });

  it("reads the environment and release from the Worker env", () => {
    const options = cloudflareSentryOptions({
      SENTRY_DSN: "https://key@sentry.io/1",
      SENTRY_ENVIRONMENT: "production",
      SENTRY_RELEASE: "abc123",
    });

    expect(options.environment).toBe("production");
    expect(options.release).toBe("abc123");
  });

  it("falls back to local when release is empty string", () => {
    const options = cloudflareSentryOptions({
      SENTRY_DSN: "https://key@sentry.io/1",
      SENTRY_RELEASE: "",
    });

    expect(options.release).toBe("local");
  });

  it("starts tracing at 0.1 and accepts an override", () => {
    expect(cloudflareSentryOptions({}).tracesSampleRate).toBe(0.1);
    expect(
      cloudflareSentryOptions({ SENTRY_TRACES_SAMPLE_RATE: "0.5" })
        .tracesSampleRate
    ).toBe(0.5);
    // A typo must not silently turn tracing off (0) or on for everything (NaN).
    expect(
      cloudflareSentryOptions({ SENTRY_TRACES_SAMPLE_RATE: "half" })
        .tracesSampleRate
    ).toBe(0.1);
  });

  it("pins the v10-equivalent dataCollection block", () => {
    const dc = cloudflareSentryOptions({}).dataCollection;

    // Optional in Sentry's own options type; asserted so the checks below read
    // the real object rather than suppressing a missing field.
    expect(dc).toBeDefined();
    if (!dc) throw new Error("dataCollection must be configured");

    expect(dc.userInfo).toBe(false);
    expect(dc.cookies).toBe(false);
    expect(dc.httpBodies).toEqual([]);
    expect(dc.databaseQueryData).toBe(false);
    expect(dc.queues).toBe(false);
    expect(dc.genAI).toEqual({ inputs: false, outputs: false });
  });

  it("redacts emails, bearer tokens and credential query values", async () => {
    const beforeSend = cloudflareSentryOptions({}).beforeSend;

    expect(beforeSend).toBeDefined();
    if (!beforeSend) throw new Error("beforeSend must be configured");

    // The real signature takes the event plus a hint and may return a promise;
    // `await` on a plain event covers both branches.
    const event = {
      // A JWT has three dot-separated segments; the shared rule matches the
      // realistic shape (each segment 8+ characters).
      message:
        "Firestore failed for jane@example.com with Bearer eyJhbGciOi.eyJzdWIiOi.J9sigabc",
      request: {
        url: "https://shipin.test/api/notifications/unsubscribe?token=live-secret-1&mode=email",
        cookies: { session: "abc", api_key: "secret123" },
        headers: {
          Authorization: "Bearer tok",
          "Content-Type": "application/json",
        },
      },
      // The fixture is only the fields the redaction reads; Sentry's `ErrorEvent`
      // type carries more, so go through `unknown` rather than faking them.
    } as unknown as Parameters<typeof beforeSend>[0];

    const result = await beforeSend(
      event,
      {} as Parameters<typeof beforeSend>[1]
    );

    expect(result).not.toBeNull();
    if (!result) throw new Error("beforeSend dropped the event");

    expect(result.message).not.toContain("jane@example.com");
    expect(result.message).not.toContain("eyJhbGciOi");
    expect(result.request?.url).not.toContain("live-secret-1");
    expect(result.request?.url).toContain("mode=email");
    expect(result.request?.cookies).not.toHaveProperty("api_key");
    expect(result.request?.headers).not.toHaveProperty("Authorization");
    expect(result.request?.headers?.["Content-Type"]).toBe("application/json");
  });
});

describe("dsnFingerprint", () => {
  it("is empty for an absent DSN", () => {
    expect(dsnFingerprint(undefined)).toBe("");
    expect(dsnFingerprint("   ")).toBe("");
  });

  it("is a stable 8-character hex digest that does not reveal the DSN", () => {
    const dsn = "https://key@sentry.io/1";
    const fingerprint = dsnFingerprint(dsn);

    expect(fingerprint).toMatch(/^[0-9a-f]{8}$/);
    expect(fingerprint).toBe(dsnFingerprint(dsn));
    expect(fingerprint).not.toContain("sentry.io");
  });
});
