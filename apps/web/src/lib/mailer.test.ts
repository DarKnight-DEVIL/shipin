/**
 * Tests for the Resend-only mailer.
 *
 * The module caches its provider on first send, so every test re-imports it
 * with a fresh module registry.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  env: {} as Record<string, string | undefined>,
  reads: [] as string[],
  send: vi.fn(),
  captureServerError: vi.fn(),
}));

vi.mock("@/config/env", () => ({
  readEnv: (key: string) => {
    mocks.reads.push(key);
    return mocks.env[key];
  },
  serverEnv: {},
  clientEnv: {},
}));

vi.mock("resend", () => ({
  Resend: class {
    emails = { send: mocks.send };
  },
}));

vi.mock("@/lib/errorTracking", () => ({
  captureServerError: mocks.captureServerError,
}));

vi.mock("@/lib/outboundRateLimit", () => ({
  allowOutboundEmail: vi.fn(async () => true),
}));

const message = {
  to: "customer@example.com",
  subject: "Quote ready",
  html: "<p>hi</p>",
};

async function loadMailer() {
  vi.resetModules();
  return import("./mailer");
}

beforeEach(() => {
  for (const key of Object.keys(mocks.env)) delete mocks.env[key];
  mocks.reads.length = 0;
  mocks.send.mockReset();
  mocks.captureServerError.mockReset();
});

describe("sendMail", () => {
  it("bounds the Resend request so a hung provider cannot outlive its caller", async () => {
    mocks.env.RESEND_API_KEY = "re_123";
    mocks.send.mockResolvedValue({ data: { id: "resend-id" }, error: null });

    const { sendMail } = await loadMailer();

    await sendMail(message);

    // A request-level signal, not a race: the HTTP call itself is aborted, so a
    // slow send cannot succeed after the caller has given up on it.
    expect(mocks.send.mock.calls[0][1]).toMatchObject({
      signal: expect.any(AbortSignal),
    });
  });

  it("sends through Resend when a key is configured", async () => {
    mocks.env.RESEND_API_KEY = "re_123";
    mocks.env.MAIL_FROM = "team@shipin.app";
    mocks.send.mockResolvedValue({ data: { id: "resend-id" }, error: null });

    const { sendMail } = await loadMailer();

    await expect(sendMail(message)).resolves.toEqual({
      id: "resend-id",
      provider: "resend",
    });
    // Request options are pinned by the deadline test above; this one is about
    // the payload.
    expect(mocks.send).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "team@shipin.app",
        to: "customer@example.com",
      }),
      expect.anything()
    );
  });

  it("honours a custom from address", async () => {
    mocks.env.RESEND_API_KEY = "re_123";
    mocks.send.mockResolvedValue({ data: { id: "id-1" }, error: null });

    const { sendMail } = await loadMailer();
    await sendMail({ ...message, from: "Support <support@shipin.app>" });

    expect(mocks.send).toHaveBeenCalledWith(
      expect.objectContaining({ from: "Support <support@shipin.app>" }),
      expect.anything()
    );
  });

  it("rejects when no Resend key exists", async () => {
    const { sendMail } = await loadMailer();

    await expect(sendMail(message)).rejects.toThrow(
      "Email sending not configured"
    );
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("rejects when only a build-time placeholder key exists", async () => {
    mocks.env.RESEND_API_KEY = "dummy_for_build";

    const { sendMail } = await loadMailer();

    await expect(sendMail(message)).rejects.toThrow(
      "Email sending not configured"
    );
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("tracks a failed Resend send, not just logs it", async () => {
    mocks.env.RESEND_API_KEY = "re_123";
    mocks.send.mockRejectedValue(new Error("network down"));

    const { sendMail } = await loadMailer();

    await expect(sendMail(message)).rejects.toThrow("network down");
    expect(mocks.captureServerError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        code: "EMAIL_PROVIDER_FAILURE",
        category: "notification-outbox",
        context: expect.objectContaining({ provider: "resend" }),
      })
    );
  });
});

describe("sendMail provider initialisation", () => {
  it("reads the environment once across repeated sends", async () => {
    mocks.env.RESEND_API_KEY = "re_123";
    mocks.send.mockResolvedValue({ data: { id: "resend-id" }, error: null });

    const { sendMail } = await loadMailer();

    await sendMail(message);
    await sendMail(message);

    // Before the `initialized` flag, the env was re-read on every send.
    expect(mocks.reads.filter((key) => key === "RESEND_API_KEY")).toHaveLength(
      1
    );
    expect(mocks.send).toHaveBeenCalledTimes(2);
  });
});
