// @vitest-environment node

/**
 * The admin layout is the server-side gate for every /admin page.
 *
 * These tests pin the things that used to be missing: no page session and no
 * admin role must both end in a redirect, and the admin shell must only be
 * returned when Firestore confirms the role.
 */

import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  cookieValue: undefined as string | undefined,
  session: null as null | { uid: string; expiresAt: number },
  profile: null as null | Record<string, unknown>,
  redirects: [] as string[],
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) =>
      name === "shipin_page_session" && h.cookieValue !== undefined
        ? { name, value: h.cookieValue }
        : undefined,
  }),
}));

vi.mock("next/navigation", () => ({
  redirect: (url: string) => {
    h.redirects.push(url);
    throw new Error(`NEXT_REDIRECT:${url}`);
  },
}));

vi.mock("@/lib/pageSession", () => ({
  PAGE_SESSION_COOKIE: "shipin_page_session",
  verifyPageSessionToken: () => h.session,
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: () => ({
      doc: () => ({
        get: async () => ({
          exists: h.profile !== null,
          data: () => h.profile,
        }),
      }),
    }),
  },
}));

vi.mock("./AdminShell", () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import AdminLayout from "./layout";

beforeEach(() => {
  h.cookieValue = undefined;
  h.session = null;
  h.profile = null;
  h.redirects = [];
});

describe("admin layout gate", () => {
  it("redirects to sign-in when there is no page session", async () => {
    await expect(AdminLayout({ children: <p>admin</p> })).rejects.toThrow(
      "NEXT_REDIRECT:/login?next=%2Fadmin%2Fdashboard"
    );

    expect(h.redirects).toHaveLength(1);
  });

  it("redirects when the cookie is present but does not verify", async () => {
    h.cookieValue = "forged";
    h.session = null;

    await expect(AdminLayout({ children: <p>admin</p> })).rejects.toThrow(
      "NEXT_REDIRECT:/login"
    );
  });

  it("redirects a signed-in customer to the customer app", async () => {
    h.cookieValue = "valid";
    h.session = { uid: "customer-1", expiresAt: 0 };
    h.profile = { role: "customer" };

    await expect(AdminLayout({ children: <p>admin</p> })).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard"
    );
  });

  it("redirects an admin whose account is banned", async () => {
    h.cookieValue = "valid";
    h.session = { uid: "admin-1", expiresAt: 0 };
    h.profile = { role: "admin", banned: true };

    await expect(AdminLayout({ children: <p>admin</p> })).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard"
    );
  });

  it("redirects when the profile document is missing", async () => {
    h.cookieValue = "valid";
    h.session = { uid: "ghost", expiresAt: 0 };
    h.profile = null;

    await expect(AdminLayout({ children: <p>admin</p> })).rejects.toThrow(
      "NEXT_REDIRECT:/dashboard"
    );
  });

  it("renders the admin shell for a verified administrator", async () => {
    h.cookieValue = "valid";
    h.session = { uid: "admin-1", expiresAt: 0 };
    h.profile = { role: "admin" };

    const result = await AdminLayout({ children: <p>admin</p> });

    expect(h.redirects).toHaveLength(0);
    expect(result).toBeTruthy();
  });
});
