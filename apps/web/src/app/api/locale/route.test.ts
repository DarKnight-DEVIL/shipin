import { describe, it, expect } from "vitest";
import { NextRequest } from "next/server";

import { LOCALE_COOKIE } from "@/i18n/locales";

import { POST } from "./route";

function form(
  body: Record<string, string>,
  headers: Record<string, string> = {}
) {
  const data = new FormData();
  for (const [key, value] of Object.entries(body)) data.set(key, value);

  return new NextRequest("https://shipin.test/api/locale", {
    method: "POST",
    body: data,
    headers,
  });
}

describe("POST /api/locale", () => {
  it("sets the cookie and sends the customer back to the page they were on", async () => {
    const response = await POST(
      form(
        { locale: "hi" },
        { referer: "https://shipin.test/status?from=email" }
      )
    );

    expect(response.status).toBe(303);
    expect(response.headers.get("location")).toBe(
      "https://shipin.test/status?from=email"
    );
    expect(response.cookies.get(LOCALE_COOKIE)?.value).toBe("hi");
  });

  it("marks the cookie HttpOnly, Lax and a year long", async () => {
    const response = await POST(form({ locale: "hi" }));
    const cookie = response.cookies.get(LOCALE_COOKIE);

    expect(cookie?.httpOnly).toBe(true);
    expect(cookie?.sameSite).toBe("lax");
    expect(cookie?.maxAge).toBe(365 * 24 * 60 * 60);
  });

  it("refuses a language it does not ship", async () => {
    const response = await POST(form({ locale: "fr" }));

    expect(response.status).toBe(400);
    // The refusal must not set a cookie: an unknown value would otherwise be
    // stored and re-sent on every later request.
    expect(response.cookies.get(LOCALE_COOKIE)).toBeUndefined();
  });

  it("refuses a redirect that leaves the site", async () => {
    for (const hostile of [
      "//evil.example/x",
      "https://evil.example",
      "/\\evil.example",
    ]) {
      const response = await POST(form({ locale: "hi", next: hostile }));
      const location = response.headers.get("location") ?? "";

      expect(response.status, hostile).toBe(303);
      expect(location.startsWith("https://shipin.test/"), hostile).toBe(true);
      expect(location).not.toContain("evil.example");
    }
  });

  it("ignores a Referer from another origin", async () => {
    const response = await POST(
      form({ locale: "hi" }, { referer: "https://evil.example/phish" })
    );

    expect(response.headers.get("location")).toBe("https://shipin.test/");
  });

  it("goes home when there is no Referer at all", async () => {
    const response = await POST(form({ locale: "en" }));

    expect(response.headers.get("location")).toBe("https://shipin.test/");
  });

  it("is not cacheable", async () => {
    const response = await POST(form({ locale: "hi" }));

    expect(response.headers.get("cache-control")).toContain("no-store");
  });
});
