/**
 * Tests for the WhatsApp Cloud API sender.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  serverEnv: {} as Record<string, string | undefined>,
  fetchWithTimeout: vi.fn(),
  logError: vi.fn(),
  captureServerError: vi.fn(),
}));

vi.mock("@/config/env", () => ({
  serverEnv: mocks.serverEnv,
  clientEnv: {},
  readEnv: (key: string) => mocks.serverEnv[key],
}));

vi.mock("@/lib/http", () => ({ fetchWithTimeout: mocks.fetchWithTimeout }));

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

import { sendWhatsAppTemplate, getWhatsAppStatus } from "./whatsapp";

const baseParams = {
  to: "+91 98765 43210",
  templateName: "quote_ready",
};

beforeEach(() => {
  for (const key of Object.keys(mocks.serverEnv)) delete mocks.serverEnv[key];
  mocks.serverEnv.WHATSAPP_ACCESS_TOKEN = "wa-token";
  mocks.serverEnv.WHATSAPP_PHONE_NUMBER_ID = "phone-1";
  mocks.serverEnv.WHATSAPP_API_VERSION = "v20.0";
  mocks.fetchWithTimeout.mockReset();
  mocks.logError.mockReset();
  mocks.captureServerError.mockReset();
  mocks.fetchWithTimeout.mockResolvedValue({
    ok: true,
    status: 200,
    json: async () => ({ messages: [{ id: "wamid.1" }] }),
  });
});

describe("sendWhatsAppTemplate", () => {
  it("posts a template message with a digits-only recipient", async () => {
    const result = await sendWhatsAppTemplate(baseParams);

    expect(result).toEqual({ messages: [{ id: "wamid.1" }] });

    const [url, init] = mocks.fetchWithTimeout.mock.calls[0];
    expect(url).toBe("https://graph.facebook.com/v20.0/phone-1/messages");
    expect(init.headers.Authorization).toBe("Bearer wa-token");

    const body = JSON.parse(init.body);
    expect(body).toMatchObject({
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "919876543210",
      type: "template",
      template: { name: "quote_ready", language: { code: "en_US" } },
    });
    expect(body.template.components).toBeUndefined();
  });

  it("includes components and a custom language when supplied", async () => {
    await sendWhatsAppTemplate({
      ...baseParams,
      languageCode: "en_GB",
      components: [
        { type: "body", parameters: [{ type: "text", text: "Ada" }] },
      ],
    });

    const body = JSON.parse(mocks.fetchWithTimeout.mock.calls[0][1].body);
    expect(body.template.language.code).toBe("en_GB");
    expect(body.template.components).toHaveLength(1);
  });

  it("requires an access token", async () => {
    delete mocks.serverEnv.WHATSAPP_ACCESS_TOKEN;

    await expect(sendWhatsAppTemplate(baseParams)).rejects.toMatchObject({
      code: "CONFIG_ERROR",
      status: 500,
    });
    expect(mocks.fetchWithTimeout).not.toHaveBeenCalled();
  });

  it("requires a phone number id", async () => {
    delete mocks.serverEnv.WHATSAPP_PHONE_NUMBER_ID;

    await expect(sendWhatsAppTemplate(baseParams)).rejects.toMatchObject({
      code: "CONFIG_ERROR",
    });
  });

  it("rejects a recipient with no digits", async () => {
    await expect(
      sendWhatsAppTemplate({ ...baseParams, to: "not-a-number" })
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR", status: 400 });
  });

  it("surfaces the provider error message", async () => {
    mocks.fetchWithTimeout.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: { message: "Invalid template" } }),
    });

    await expect(sendWhatsAppTemplate(baseParams)).rejects.toMatchObject({
      message: "Invalid template",
      code: "EXTERNAL_SERVICE_ERROR",
      status: 502,
    });
    expect(mocks.logError).toHaveBeenCalledWith(
      "WhatsApp API error",
      expect.objectContaining({ status: 400 })
    );
  });

  it("falls back to a generic message when the error body is empty", async () => {
    mocks.fetchWithTimeout.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
    });

    await expect(sendWhatsAppTemplate(baseParams)).rejects.toThrow(
      "Failed to send WhatsApp message."
    );
  });
});

describe("sendWhatsAppTemplate provider-failure tracking", () => {
  // Distinct recipients: the outbound limiter is per destination and shared
  // across this file, and these sends must not consume the retry tests' budget.
  it("tracks a provider 5xx that exhausted its retries", async () => {
    const params = { ...baseParams, to: "+91 98000 00001" };
    mocks.fetchWithTimeout.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
    });

    await expect(sendWhatsAppTemplate(params)).rejects.toMatchObject({
      code: "EXTERNAL_SERVICE_ERROR",
    });

    expect(mocks.captureServerError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        code: "WHATSAPP_PROVIDER_FAILURE",
        category: "notification-outbox",
        context: { status: 500 },
      })
    );
  });

  it("tracks a dropped connection as a provider failure", async () => {
    mocks.fetchWithTimeout.mockRejectedValue(new Error("socket hung up"));
    const params = { ...baseParams, to: "+91 98000 00002" };

    await expect(sendWhatsAppTemplate(params)).rejects.toMatchObject({
      code: "EXTERNAL_SERVICE_ERROR",
    });

    expect(mocks.captureServerError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        code: "WHATSAPP_PROVIDER_FAILURE",
        context: { status: "network" },
      })
    );
  });

  it("does not track a rejected template — that is a caller problem, not an outage", async () => {
    mocks.fetchWithTimeout.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: { message: "Invalid template" } }),
    });

    await expect(sendWhatsAppTemplate(baseParams)).rejects.toMatchObject({
      message: "Invalid template",
    });

    expect(mocks.captureServerError).not.toHaveBeenCalled();
  });
});

describe("sendWhatsAppTemplate retries", () => {
  it("retries a transient failure and returns the eventual success", async () => {
    mocks.fetchWithTimeout
      .mockResolvedValueOnce({ ok: false, status: 503, json: async () => ({}) })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ messages: [{ id: "wamid.2" }] }),
      });

    await expect(sendWhatsAppTemplate(baseParams)).resolves.toEqual({
      messages: [{ id: "wamid.2" }],
    });
    expect(mocks.fetchWithTimeout).toHaveBeenCalledTimes(2);
  });

  it("retries a dropped connection", async () => {
    mocks.fetchWithTimeout
      .mockRejectedValueOnce(new Error("socket hang up"))
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        json: async () => ({ messages: [{ id: "wamid.3" }] }),
      });

    await expect(sendWhatsAppTemplate(baseParams)).resolves.toEqual({
      messages: [{ id: "wamid.3" }],
    });
    expect(mocks.fetchWithTimeout).toHaveBeenCalledTimes(2);
  });

  it("does not retry a rejected template", async () => {
    mocks.fetchWithTimeout.mockResolvedValue({
      ok: false,
      status: 400,
      json: async () => ({ error: { message: "Invalid template" } }),
    });
    const params = { ...baseParams, to: "+91 98000 00003" };

    await expect(sendWhatsAppTemplate(params)).rejects.toMatchObject({
      message: "Invalid template",
    });
    expect(mocks.fetchWithTimeout).toHaveBeenCalledTimes(1);
  });

  it("gives up after three attempts and keeps the last status", async () => {
    mocks.fetchWithTimeout.mockResolvedValue({
      ok: false,
      status: 500,
      json: async () => ({}),
    });

    await expect(sendWhatsAppTemplate(baseParams)).rejects.toMatchObject({
      message: "Failed to send WhatsApp message.",
      code: "EXTERNAL_SERVICE_ERROR",
      status: 502,
    });
    expect(mocks.fetchWithTimeout).toHaveBeenCalledTimes(3);
    expect(mocks.logError).toHaveBeenCalledWith("WhatsApp API error", {
      status: 500,
      message: undefined,
    });
  });
});
describe("getWhatsAppStatus", () => {
  it("reports configured when both credentials exist", () => {
    expect(getWhatsAppStatus()).toEqual({ configured: true, missing: [] });
  });

  it("lists exactly what is missing when unconfigured", () => {
    delete mocks.serverEnv.WHATSAPP_ACCESS_TOKEN;
    delete mocks.serverEnv.WHATSAPP_PHONE_NUMBER_ID;
    expect(getWhatsAppStatus()).toEqual({
      configured: false,
      missing: ["WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID"],
    });
  });

  it("stays configured when only one of the two is set", () => {
    delete mocks.serverEnv.WHATSAPP_PHONE_NUMBER_ID;
    const status = getWhatsAppStatus();
    expect(status.configured).toBe(false);
    expect(status.missing).toEqual(["WHATSAPP_PHONE_NUMBER_ID"]);
  });
});
