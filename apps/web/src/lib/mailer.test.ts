/**
 * Tests for the mailer's provider selection and fallback behaviour.
 *
 * The module caches its provider on first send, so every test re-imports it
 * with a fresh module registry.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  env: {} as Record<string, string | undefined>,
  reads: [] as string[],
  send: vi.fn(),
  createTransport: vi.fn(),
  sendMail: vi.fn(),
  logError: vi.fn(),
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

vi.mock("nodemailer", () => ({
  default: { createTransport: mocks.createTransport },
}));

vi.mock("@/lib/errorTracking", () => ({
  captureServerError: mocks.captureServerError,
}));

vi.mock("@/lib/logger", () => ({
  childLogger: () => ({
    error: mocks.logError,
    warn: vi.fn(),
    info: vi.fn(),
    debug: vi.fn(),
  }),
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
  mocks.createTransport.mockReset();
  mocks.sendMail.mockReset();
  mocks.logError.mockReset();
  mocks.sendMail.mockResolvedValue({ messageId: "smtp-message-id" });
  mocks.createTransport.mockReturnValue({ sendMail: mocks.sendMail });
  mocks.captureServerError.mockReset();
});

describe("sendMail", () => {
  it("bounds the Resend request so a hung provider cannot outlive its caller", async () => {
    mocks.env.RESEND_API_KEY = "re_123";
    mocks.env.SMTP_EMAIL = "team@shipin.app";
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
    mocks.env.SMTP_EMAIL = "team@shipin.app";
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
        from: '"ShipIN" <team@shipin.app>',
        to: "customer@example.com",
      }),
      expect.anything()
    );
    expect(mocks.createTransport).not.toHaveBeenCalled();
  });

  it("honours a custom from address", async () => {
    mocks.env.RESEND_API_KEY = "re_123";
    mocks.env.SMTP_EMAIL = "team@shipin.app";
    mocks.send.mockResolvedValue({ data: { id: "id-1" }, error: null });

    const { sendMail } = await loadMailer();
    await sendMail({ ...message, from: "Support <support@shipin.app>" });

    expect(mocks.send).toHaveBeenCalledWith(
      expect.objectContaining({ from: "Support <support@shipin.app>" }),
      expect.anything()
    );
  });

  it("falls back to SMTP when Resend returns an error", async () => {
    mocks.env.RESEND_API_KEY = "re_123";
    mocks.env.SMTP_EMAIL = "team@shipin.app";
    mocks.env.SMTP_PASSWORD = "app-password";
    mocks.send.mockResolvedValue({
      data: null,
      error: { message: "domain not verified" },
    });

    const { sendMail } = await loadMailer();

    await expect(sendMail(message)).resolves.toEqual({
      id: "smtp-message-id",
      provider: "smtp",
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      "Resend failed, falling back to SMTP",
      expect.objectContaining({
        error: expect.stringContaining("domain not verified"),
      })
    );
    expect(mocks.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        service: "gmail",
        auth: { user: "team@shipin.app", pass: "app-password" },
      })
    );
  });

  it("falls back to SMTP when Resend throws", async () => {
    mocks.env.RESEND_API_KEY = "re_123";
    mocks.env.SMTP_EMAIL = "team@shipin.app";
    mocks.env.SMTP_PASSWORD = "app-password";
    mocks.send.mockRejectedValue(new Error("network down"));

    const { sendMail } = await loadMailer();

    await expect(sendMail(message)).resolves.toEqual({
      id: "smtp-message-id",
      provider: "smtp",
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      "Resend failed, falling back to SMTP",
      { error: "network down" }
    );
  });

  it("uses an explicit SMTP relay when one is configured", async () => {
    mocks.env.SMTP_EMAIL = "team@shipin.app";
    mocks.env.SMTP_PASSWORD = "app-password";
    mocks.env.SMTP_HOST = "smtp.sendgrid.net";
    mocks.env.SMTP_PORT = "465";
    mocks.env.SMTP_SECURE = "true";

    const { sendMail } = await loadMailer();

    await sendMail(message);

    expect(mocks.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: "smtp.sendgrid.net",
        port: 465,
        secure: true,
        auth: { user: "team@shipin.app", pass: "app-password" },
      })
    );
  });

  it("falls back to port 587 without SMTP_PORT", async () => {
    mocks.env.SMTP_EMAIL = "team@shipin.app";
    mocks.env.SMTP_PASSWORD = "app-password";
    mocks.env.SMTP_HOST = "smtp.mailgun.org";

    const { sendMail } = await loadMailer();

    await sendMail(message);

    expect(mocks.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({
        host: "smtp.mailgun.org",
        port: 587,
        secure: false,
      })
    );
  });

  it("rejects when no sender address is configured", async () => {
    const { sendMail } = await loadMailer();

    await expect(sendMail(message)).rejects.toThrow("SMTP_EMAIL is required");
  });

  it("rejects when only build-time placeholder credentials exist", async () => {
    mocks.env.RESEND_API_KEY = "dummy_for_build";
    mocks.env.SMTP_EMAIL = "team@shipin.app";
    mocks.env.SMTP_PASSWORD = "dummy_for_build";

    const { sendMail } = await loadMailer();

    await expect(sendMail(message)).rejects.toThrow(
      "Email sending not configured (RESEND_API_KEY or SMTP_EMAIL+PASSWORD required)"
    );
    expect(mocks.createTransport).not.toHaveBeenCalled();
  });

  it("uses SMTP directly when no Resend key exists", async () => {
    mocks.env.SMTP_EMAIL = "team@shipin.app";
    mocks.env.SMTP_PASSWORD = "app-password";

    const { sendMail } = await loadMailer();

    await expect(sendMail(message)).resolves.toEqual({
      id: "smtp-message-id",
      provider: "smtp",
    });
    expect(mocks.sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: '"ShipIN" <team@shipin.app>',
        subject: "Quote ready",
      })
    );
  });
});

describe("sendMail delivery-failure tracking", () => {
  it("tracks an SMTP send that did not go out", async () => {
    mocks.env.SMTP_EMAIL = "team@shipin.app";
    mocks.env.SMTP_PASSWORD = "app-password";
    mocks.sendMail.mockRejectedValue(new Error("SMTP handshake failed"));

    const { sendMail } = await loadMailer();

    await expect(sendMail(message)).rejects.toThrow("SMTP handshake failed");
    expect(mocks.captureServerError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        code: "EMAIL_PROVIDER_FAILURE",
        category: "notification-outbox",
        context: expect.objectContaining({ provider: "smtp" }),
      })
    );
  });

  it("tracks a Resend failure with no SMTP fallback to fall back to", async () => {
    // SMTP_EMAIL must exist (the sender address is validated before any
    // provider call); the missing password is what makes the fallback absent.
    mocks.env.RESEND_API_KEY = "re_123";
    mocks.env.SMTP_EMAIL = "team@shipin.app";
    mocks.send.mockRejectedValue(new Error("network down"));

    const { sendMail } = await loadMailer();

    await expect(sendMail(message)).rejects.toThrow(
      "SMTP fallback is not configured"
    );
    expect(mocks.captureServerError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        code: "EMAIL_PROVIDER_FAILURE",
        context: expect.objectContaining({ provider: "resend" }),
      })
    );
  });

  it("does not track a Resend failure that SMTP rescued", async () => {
    mocks.env.RESEND_API_KEY = "re_123";
    mocks.env.SMTP_EMAIL = "team@shipin.app";
    mocks.env.SMTP_PASSWORD = "app-password";
    mocks.send.mockRejectedValue(new Error("network down"));

    const { sendMail } = await loadMailer();

    await expect(sendMail(message)).resolves.toEqual({
      id: "smtp-message-id",
      provider: "smtp",
    });
    // The mail went out; the outage threshold counts undelivered mail.
    expect(mocks.captureServerError).not.toHaveBeenCalled();
  });

  it("does not track an unconfigured sender as a provider failure", async () => {
    mocks.env.RESEND_API_KEY = "dummy_for_build";
    mocks.env.SMTP_EMAIL = "team@shipin.app";
    mocks.env.SMTP_PASSWORD = "dummy_for_build";

    const { sendMail } = await loadMailer();

    await expect(sendMail(message)).rejects.toThrow(
      "Email sending not configured"
    );
    expect(mocks.captureServerError).not.toHaveBeenCalled();
  });
});

describe("sendMail provider initialisation", () => {
  it("reads the environment once even when only SMTP is configured", async () => {
    mocks.env.SMTP_EMAIL = "team@shipin.app";
    mocks.env.SMTP_PASSWORD = "app-password";

    const { sendMail } = await loadMailer();

    await sendMail(message);
    await sendMail(message);

    // Before the `initialized` flag, a mailer without a Resend key re-read every
    // variable on every send, because the init block was gated on `resend`.
    expect(mocks.reads.filter((key) => key === "RESEND_API_KEY")).toHaveLength(
      1
    );
    expect(mocks.sendMail).toHaveBeenCalledTimes(2);
  });

  it("treats the build placeholder as unconfigured, not as a key", async () => {
    mocks.env.RESEND_API_KEY = "dummy_for_build";
    mocks.env.SMTP_EMAIL = "team@shipin.app";
    mocks.env.SMTP_PASSWORD = "app-password";

    const { sendMail } = await loadMailer();

    await expect(sendMail(message)).resolves.toEqual({
      id: "smtp-message-id",
      provider: "smtp",
    });
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
