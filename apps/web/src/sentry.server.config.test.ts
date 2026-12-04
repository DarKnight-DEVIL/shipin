/**
 * `sentry.server.config` — guards around the server-side Sentry init.
 *
 * This module is a side-effect entry point: it exports nothing and must be
 * imported for `Sentry.init` to run. The tests exercise the same branches that
 * the runtime hits at boot — absent DSN stays quiet, present DSN passes through
 * `beforeSend`, and PII leaves the process redacted.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

// Hoist so each test gets a fresh module graph; the real file registers once.
const mocks = vi.hoisted(() => ({
  sentry: {
    init: vi.fn(),
    captureException: vi.fn(),
    setTags: vi.fn(),
    // The server config adds the http integration explicitly (Turbopack
    // performs no build-time wrapping, so request spans need it); the mock
    // returns a marker object so the config's `integrations` array is
    // observable in the init call if a test wants to assert it.
    httpIntegration: vi.fn(() => ({ name: "httpIntegration" })),
  },
}));

vi.mock("@sentry/nextjs", () => mocks.sentry);

describe("sentry.server.config", () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.sentry.init.mockReset();
    vi.stubEnv("SENTRY_DSN", "");
    vi.stubEnv("SENTRY_AUTH_TOKEN", "");
    vi.stubEnv("SENTRY_RELEASE", "");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_RELEASE", "");
    vi.stubEnv("VERCEL_ENV", "");
    vi.stubEnv("NODE_ENV", "test");
  });

  it("initializes with enabled=false when no DSN is configured", async () => {
    await import("@/sentry.server.config");

    expect(mocks.sentry.init).toHaveBeenCalledTimes(1);
    const opts = mocks.sentry.init.mock.calls[0][0];
    expect(opts.dsn).toBe("");
    expect(opts.enabled).toBe(false);
  });

  it("passes the production environment when VERCEL_ENV=production", async () => {
    vi.stubEnv("SENTRY_DSN", "https://key@sentry.io/1");
    vi.stubEnv("VERCEL_ENV", "production");

    await import("@/sentry.server.config");

    expect(mocks.sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({
        dsn: "https://key@sentry.io/1",
        environment: "production",
      })
    );
  });

  it("uses SENTRY_RELEASE before NEXT_PUBLIC_SENTRY_RELEASE before falling back to local", async () => {
    vi.stubEnv("SENTRY_DSN", "https://key@sentry.io/1");
    vi.stubEnv("SENTRY_RELEASE", "server-sha-1");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_RELEASE", "client-sha-2");

    await import("@/sentry.server.config");

    expect(mocks.sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({ release: "server-sha-1" })
    );
  });

  it("samples every trace locally and adds the http integration", async () => {
    // Turbopack performs no build-time wrapping, so request spans only exist
    // if the http integration subscribes to Node's diagnostics channels. And
    // Sentry's guidance is to sample everything locally so a verification
    // trace always arrives; deployed environments start low.
    vi.stubEnv("SENTRY_DSN", "https://key@sentry.io/1");
    vi.stubEnv("VERCEL_ENV", "");

    await import("@/sentry.server.config");

    const opts = mocks.sentry.init.mock.calls[0][0];
    expect(opts.tracesSampleRate).toBe(1.0);
    expect(opts.integrations).toEqual([{ name: "httpIntegration" }]);
    expect(mocks.sentry.httpIntegration).toHaveBeenCalled();
  });

  it("starts low on tracing in production", async () => {
    vi.stubEnv("SENTRY_DSN", "https://key@sentry.io/1");
    vi.stubEnv("VERCEL_ENV", "production");

    await import("@/sentry.server.config");

    const opts = mocks.sentry.init.mock.calls[0][0];
    expect(opts.tracesSampleRate).toBe(0.1);
  });

  it("redacts emails and bearer tokens in beforeSend before sending upstream", async () => {
    vi.stubEnv("SENTRY_DSN", "https://key@sentry.io/1");
    vi.stubEnv("VERCEL_ENV", "staging");

    await import("@/sentry.server.config");

    const beforeSend = mocks.sentry.init.mock.calls[0][0].beforeSend;
    const event = {
      message:
        "Firestore error: user jane@example.com auth Bearer eyJhbGciOi.eyJzdWIiOi.J9sig rejected",
      exception: {
        values: [{ type: "Error", value: "boom for user foo@host.com" }],
      },
      request: {
        cookies: { session: "abc", api_key: "secret123" },
        headers: { Authorization: "Bearer tok" },
      },
      breadcrumbs: [{ data: { password: "hidden", requestId: "req-1" } }],
    };

    const result = beforeSend(
      event as unknown as Parameters<typeof beforeSend>[0]
    );

    expect(result).toBeTruthy();
    expect((result as typeof event).message).not.toContain("jane@example.com");
    expect((result as typeof event).exception.values[0].value).not.toContain(
      "foo@host.com"
    );
    expect(
      (result as typeof event).request.headers.Authorization
    ).toBeUndefined();
    expect((result as typeof event).request.cookies).not.toHaveProperty(
      "api_key"
    );
    expect((result as typeof event).breadcrumbs?.[0].data).not.toHaveProperty(
      "password"
    );
    expect((result as typeof event).breadcrumbs?.[0].data).toHaveProperty(
      "requestId",
      "req-1"
    );
  });

  it("redacts credential-bearing query parameters in the request URL", async () => {
    vi.stubEnv("SENTRY_DSN", "https://key@sentry.io/1");
    vi.stubEnv("VERCEL_ENV", "staging");

    await import("@/sentry.server.config");

    const beforeSend = mocks.sentry.init.mock.calls[0][0].beforeSend;
    // The unsubscribe route carries a signed token in the query string by
    // design; a server event for it must not carry the live token.
    const event = {
      request: {
        url: "https://shipin.test/api/notifications/unsubscribe?token=live-secret-1&mode=email",
      },
    };

    const result = beforeSend(
      event as unknown as Parameters<typeof beforeSend>[0]
    );

    const url = (result as typeof event).request.url;
    expect(url).not.toContain("live-secret-1");
    expect(url).toContain("token=%5Bredacted%5D");
    expect(url).toContain("mode=email");
  });

  it("pins the v10-equivalent dataCollection block (v11 defaults are permissive)", async () => {
    vi.stubEnv("SENTRY_DSN", "https://key@sentry.io/1");
    await import("./sentry.server.config");

    const options = mocks.sentry.init.mock.calls.at(-1)?.[0] as
      { dataCollection?: Record<string, unknown> } | undefined;

    expect(options?.dataCollection).toBeDefined();
    const dc = options!.dataCollection!;
    // The categories v11 would otherwise start collecting:
    expect(dc.userInfo).toBe(false);
    expect(dc.cookies).toBe(false);
    expect(dc.httpBodies).toEqual([]);
    expect(dc.databaseQueryData).toBe(false);
    expect(dc.queues).toBe(false);
    expect(dc.genAI).toEqual({ inputs: false, outputs: false });
  });
});
