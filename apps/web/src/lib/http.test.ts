/**
 * Unit tests for the shared fetch-with-timeout helper.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import {
  assertOutboundUrl,
  fetchTrustedWebhook,
  fetchWithTimeout,
} from "./http";

describe("fetchWithTimeout", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("returns the fetch response", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValue("ok-response" as unknown as Response);
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const result = await fetchWithTimeout("https://example.com");
    expect(result).toBe("ok-response");
    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.com",
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it("passes through custom options", async () => {
    const fetchMock = vi.fn().mockResolvedValue("r" as unknown as Response);
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    await fetchWithTimeout("https://example.com", {
      method: "POST",
      headers: { x: "1" },
    });
    expect(fetchMock).toHaveBeenCalledWith(
      "https://example.com",
      expect.objectContaining({ method: "POST", headers: { x: "1" } })
    );
  });

  it("aborts the request after the timeout elapses", async () => {
    let capturedSignal: AbortSignal | null = null;
    let abortReject: (err: Error) => void;
    const fetchMock = vi
      .fn()
      .mockImplementation((_url: string, opts: RequestInit) => {
        const signal = opts.signal as AbortSignal;
        capturedSignal = signal;
        // Return a promise we can control. When the signal aborts, we'll reject manually.
        return new Promise<Response>((_resolve, reject) => {
          abortReject = reject;
        });
      });
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    const pending = fetchWithTimeout("https://example.com", {}, 1000);
    await vi.advanceTimersByTimeAsync(1100);

    expect(capturedSignal).not.toBeNull();
    expect(capturedSignal!.aborted).toBe(true);
    // Manually trigger the abort rejection since the timer fired.
    abortReject!(new Error("Aborted"));
    await expect(pending).rejects.toThrow("Aborted");
  });

  it("clears the timer when the request completes in time", async () => {
    const fetchMock = vi.fn().mockResolvedValue("fast" as unknown as Response);
    globalThis.fetch = fetchMock as unknown as typeof fetch;
    const clearSpy = vi.spyOn(global, "clearTimeout");

    const result = await fetchWithTimeout("https://example.com", {}, 10_000);
    expect(result).toBe("fast");
    expect(clearSpy).toHaveBeenCalled();
  });
});

describe("assertOutboundUrl", () => {
  it("allows the provider hosts this app actually calls", () => {
    for (const url of [
      "https://api-m.paypal.com/v1/oauth2/token",
      "https://api-m.sandbox.paypal.com/v2/checkout/orders",
      "https://graph.facebook.com/v21.0/messages",
      "https://tracking.example.com/api/status",
    ]) {
      expect(() => assertOutboundUrl(url)).not.toThrow();
    }
  });

  it("refuses the instance-metadata address", () => {
    // The one SSRF target that turns "fetch this URL" into leaked credentials.
    expect(() =>
      assertOutboundUrl("http://169.254.169.254/latest/meta-data/")
    ).toThrow(/private or link-local/);
  });

  it("refuses loopback and private ranges in a deployment", () => {
    // Outside production a loopback URL is a local stub; in a deployment it is
    // the metadata service, so the range check has to run with production set.
    vi.stubEnv("NODE_ENV", "production");

    try {
      for (const url of [
        "http://127.0.0.1:8080/admin",
        "http://10.0.0.5/internal",
        "http://192.168.1.1/",
        "http://172.16.0.1/",
        "http://100.64.0.1/",
        "http://localhost:3000/",
        "http://[::1]:3000/",
      ]) {
        expect(() => assertOutboundUrl(url), url).toThrow(/refused/);
      }
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("refuses loopback and private ranges through the encodings resolvers accept", () => {
    // The string checks are not the only thing that decides where a request
    // lands: URL parsers and resolvers accept IPv4-mapped IPv6, integer
    // encodings and short dotted forms, all of which can name loopback or the
    // metadata service. Every one of them must fail closed.
    vi.stubEnv("NODE_ENV", "production");

    try {
      for (const url of [
        "https://[::ffff:127.0.0.1]/",
        "https://[::ffff:169.254.169.254]/latest/meta-data/",
        "https://[fc00::1]/",
        "https://[fd12:3456::1]/",
        "https://[fe80::1]/",
        "https://2130706433/", // integer for 127.0.0.1
        "https://0x7f000001/", // hex for 127.0.0.1
        "https://127.1/", // short form for 127.0.0.1
      ]) {
        expect(() => assertOutboundUrl(url), url).toThrow(/refused/);
      }

      // A five-part dotted host is rejected by the URL parser itself — also
      // fail-closed, just one step earlier.
      expect(() => assertOutboundUrl("https://1.2.3.4.5/")).toThrow();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("refuses plain HTTP to a public host", () => {
    expect(() => assertOutboundUrl("http://api-m.paypal.com/x")).toThrow(
      /https only/
    );
  });

  it("refuses a URL that is not a URL", () => {
    expect(() => assertOutboundUrl("not-a-url")).toThrow(/invalid URL/);
  });

  it("still allows a local HTTP stub outside production", () => {
    // The carrier stub and local PayPal mocks are addressed over http.
    vi.stubEnv("NODE_ENV", "development");

    try {
      expect(() =>
        assertOutboundUrl("http://localhost:4010/track")
      ).not.toThrow();
    } finally {
      vi.unstubAllEnvs();
    }
  });
});

describe("fetchTrustedWebhook", () => {
  afterEach(() => vi.restoreAllMocks());

  it("posts to an operator webhook the guard would refuse", async () => {
    const fetchMock = vi.fn().mockResolvedValue("ok" as unknown as Response);
    globalThis.fetch = fetchMock as unknown as typeof fetch;

    /*
     * A private address over plain http is exactly what assertOutboundUrl
     * refuses. An operator relay may be one, so this helper is the documented
     * exemption - and the timeout still applies.
     */
    expect(() => assertOutboundUrl("http://10.0.0.5/hook")).toThrow();

    await fetchTrustedWebhook(
      "http://10.0.0.5/hook",
      { method: "POST" },
      5000
    );

    expect(fetchMock).toHaveBeenCalledWith(
      "http://10.0.0.5/hook",
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });
});
