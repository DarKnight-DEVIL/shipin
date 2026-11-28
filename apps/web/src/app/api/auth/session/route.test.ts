import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const h = vi.hoisted(() => ({
  requireAuthAccount: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({
  requireAuthAccount: (...args: unknown[]) => h.requireAuthAccount(...args),
}));

vi.mock("@/lib/pageSession", () => ({
  createPageSessionToken: () => ({ token: "minted-token", expiresAt: 123 }),
  createPageSessionCookieHeader: (token: string) =>
    `shipin_page_session=${token}; Path=/; HttpOnly; SameSite=Strict`,
  clearPageSessionCookieHeader: () =>
    "shipin_page_session=; Path=/; Max-Age=0; Expires=Thu, 01 Jan 1970 00:00:00 GMT",
}));

import { DELETE, POST } from "./route";

const request = () =>
  new Request("http://localhost/api/auth/session", { method: "POST" });

beforeEach(() => {
  h.requireAuthAccount.mockReset();
});

describe("POST /api/auth/session", () => {
  it("mints a cookie for an authenticated caller", async () => {
    h.requireAuthAccount.mockResolvedValue({
      token: { uid: "admin-1" },
      profile: { role: "admin" },
    });

    const response = await POST(request() as never);

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain(
      "shipin_page_session=minted-token"
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("sets nothing when the caller is refused", async () => {
    h.requireAuthAccount.mockResolvedValue(
      NextResponse.json(
        { success: false, code: "AUTHENTICATION_REQUIRED" },
        { status: 401 }
      )
    );

    const response = await POST(request() as never);

    expect(response.status).toBe(401);
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});

describe("DELETE /api/auth/session", () => {
  it("clears the cookie for an authenticated caller", async () => {
    h.requireAuthAccount.mockResolvedValue({
      token: { uid: "admin-1" },
      profile: { role: "customer" },
    });

    const response = await DELETE(request() as never);

    expect(response.status).toBe(200);
    expect(response.headers.get("set-cookie")).toContain("Max-Age=0");
  });

  it("does not clear anything for an unauthenticated caller", async () => {
    h.requireAuthAccount.mockResolvedValue(
      NextResponse.json(
        { success: false, code: "AUTHENTICATION_REQUIRED" },
        { status: 401 }
      )
    );

    const response = await DELETE(request() as never);

    expect(response.status).toBe(401);
    expect(response.headers.get("set-cookie")).toBeNull();
  });
});
