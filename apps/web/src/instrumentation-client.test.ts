/**
 * `sentry.client.config` — guards around the browser-side Sentry init.
 *
 * Gated on `NEXT_PUBLIC_SENTRY_DSN`; without it the SDK stays disabled so the
 * app boots even when no Sentry project is provisioned. With a DSN, `beforeSend`
 * strips PII from the event before it leaves the browser.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  sentry: {
    init: vi.fn(),
    // The client config adds Session Replay; the mock returns a marker so the
    // integrations array is observable in the init call.
    replayIntegration: vi.fn(() => ({ name: "Replay" })),
    // The client config exports this as the navigation-instrumentation hook
    // Next's App Router calls on every client-side route transition.
    captureRouterTransitionStart: vi.fn(() => "transition-start"),
  },
}));

vi.mock("@sentry/nextjs", () => mocks.sentry);

describe("sentry.client.config", () => {
  beforeEach(() => {
    vi.resetModules();
    mocks.sentry.init.mockReset();
    delete (globalThis as Record<string, unknown>)["__SENTRY_DISABLED__"];
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_RELEASE", "");
    vi.stubEnv("NODE_ENV", "test");
  });

  it("sets a global marker and skips init when no DSN is configured", async () => {
    await import("@/instrumentation-client");

    expect(mocks.sentry.init).not.toHaveBeenCalled();
    expect((globalThis as Record<string, unknown>)["__SENTRY_DISABLED__"]).toBe(
      true
    );
  });

  it("calls init with production environment when VERCEL_ENV=production", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://key@sentry.io/1");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "production");

    await import("@/instrumentation-client");

    expect(mocks.sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({
        dsn: "https://key@sentry.io/1",
        environment: "production",
      })
    );
  });

  it("falls back to 'local' when neither release variable is set", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://key@sentry.io/1");
    vi.stubEnv("NEXT_PUBLIC_SENTRY_RELEASE", "");

    await import("@/instrumentation-client");

    expect(mocks.sentry.init).toHaveBeenCalledWith(
      expect.objectContaining({ release: "local" })
    );
  });

  it("adds Session Replay recording every session during validation", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://key@sentry.io/1");
    vi.stubEnv("NEXT_PUBLIC_VERCEL_ENV", "production");

    await import("@/instrumentation-client");

    const opts = mocks.sentry.init.mock.calls[0][0];
    expect(opts.integrations).toEqual([{ name: "Replay" }]);
    // The replay must never copy API payloads: networkCaptureBodies would put
    // request/response bodies (names, addresses, order data) into the replay's
    // network panel, bypassing the DOM masking that makes replays privacy-safe.
    expect(mocks.sentry.replayIntegration).toHaveBeenCalledWith(
      expect.objectContaining({ networkCaptureBodies: false })
    );
    // Steady-state sampling: the validation window is over, so one session in
    // ten is recorded. Error sessions are unaffected (always recorded).
    expect(opts.replaysSessionSampleRate).toBe(0.1);
    // A session that hits an error is always recorded, in every environment.
    expect(opts.replaysOnErrorSampleRate).toBe(1.0);
  });

  it("redacts emails and tokens from exceptions in beforeSend", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://key@sentry.io/1");

    await import("@/instrumentation-client");

    const beforeSend = mocks.sentry.init.mock.calls[0][0].beforeSend;
    const event = {
      message: "Unhandled: contact admin@example.com or call +1-555-0199",
      exception: {
        values: [
          {
            type: "TypeError",
            value: "null ref at https://example.com/path?q=admin@example.com",
          },
        ],
      },
      request: {
        headers: { Authorization: "Bearer eyJhbGciOi.eyJzdWIiOi.J9sig" },
      },
    };

    const result = beforeSend(
      event as unknown as Parameters<typeof beforeSend>[0]
    );

    expect(result).toBeTruthy();
    const msg = (result as typeof event).message as string;
    // Emails are redacted at the server level; the client config does not strip
    // phone numbers so this diagnostic value survives intentionally.
    expect(msg).not.toContain("admin@example.com");
    expect(msg).toContain("[email]");
    const excValue = (result as typeof event).exception.values[0]
      .value as string;
    expect(excValue).not.toContain("admin@example.com");
    expect(
      (result as typeof event).request.headers.Authorization
    ).toBeUndefined();
  });

  it("redacts credential-bearing query parameters in URLs before sending", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://key@sentry.io/1");

    await import("@/instrumentation-client");

    const beforeSend = mocks.sentry.init.mock.calls[0][0].beforeSend;
    // The verify-email page carries Firebase's oobCode in the query string;
    // a client event for it must not carry the live credential.
    const event = {
      // beforeSend only processes exception events (transactions have their
      // own hook), so the fixture carries one.
      exception: { values: [{ type: "Error", value: "boom" }] },
      request: {
        url: "https://shipin.test/verify-email?oobCode=live-secret-1&mode=verify",
      },
      breadcrumbs: [
        {
          category: "navigation",
          data: {
            from: "/login?token=stale-cred",
            to: "/verify-email?oobCode=live-secret-2",
          },
        },
      ],
    };

    const result = beforeSend(event as never);

    const url = (result as typeof event).request.url;
    expect(url).not.toContain("live-secret-1");
    expect(url).toContain("oobCode=%5Bredacted%5D");
    expect(url).toContain("mode=verify");
    const crumb = (result as typeof event).breadcrumbs[0].data;
    expect(crumb.from).not.toContain("stale-cred");
    expect(crumb.to).not.toContain("live-secret-2");
  });

  it("exports onRouterTransitionStart so navigations are instrumented", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://public@sentry.test/1");
    const mod = await import("@/instrumentation-client");

    // The build log's ACTION REQUIRED names exactly this hook: without the
    // export, client-side navigations produce no spans.
    expect(mod.onRouterTransitionStart).toBe(
      mocks.sentry.captureRouterTransitionStart
    );
  });

  it("pins the v10-equivalent dataCollection block (v11 defaults are permissive)", async () => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", "https://key@sentry.io/1");
    await import("./instrumentation-client");

    const options = mocks.sentry.init.mock.calls[0][0] as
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
