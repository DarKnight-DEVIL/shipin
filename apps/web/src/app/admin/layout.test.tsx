// @vitest-environment happy-dom

/**
 * Admin sign-out.
 *
 * Two cookies outlive `signOut(auth)` on their own: the MFA elevation and the
 * page session that lets the server render the admin shell. A logout that only
 * clears Firebase leaves the account able to walk back into /admin without a
 * fresh challenge for the rest of each window. The ordering is the requirement:
 * both DELETEs need the ID token, so they have to run *before* sign-out takes
 * that token away.
 */

import React from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  signOut: vi.fn(),
  endMfaSession: vi.fn(),
  endPageSession: vi.fn(),
  getIdToken: vi.fn(),
  currentUser: null as null | { getIdToken: () => Promise<string> },
  replace: vi.fn(),
}));

vi.mock("@/lib/firebase", () => ({
  get auth() {
    return { currentUser: h.currentUser };
  },
}));

vi.mock("firebase/auth", () => ({
  signOut: (...args: unknown[]) => h.signOut(...args),
}));

vi.mock("@/lib/mfaSessionClient", () => ({
  endMfaSession: (...args: unknown[]) => h.endMfaSession(...args),
}));

vi.mock("@/lib/pageSessionClient", () => ({
  endPageSession: (...args: unknown[]) => h.endPageSession(...args),
}));

vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/dashboard",
  useRouter: () => ({ replace: h.replace }),
}));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: unknown; children: unknown }) =>
    React.createElement(
      "a",
      { href: String(href) },
      children as React.ReactNode
    ),
}));

vi.mock("@/components/ui", () => ({
  ErrorBoundary: ({ children }: { children: React.ReactNode }) => (
    <>{children}</>
  ),
  AppCheckBanner: () => null,
  RetryNotice: () => null,
}));

vi.mock("./AdminGuard", () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

vi.mock("@/components/admin/AdminMfaGate", () => ({
  default: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

import AdminShell from "./AdminShell";

beforeEach(() => {
  h.signOut.mockReset().mockResolvedValue(undefined);
  h.endMfaSession.mockReset().mockResolvedValue(undefined);
  h.endPageSession.mockReset().mockResolvedValue(undefined);
  h.getIdToken.mockReset().mockResolvedValue("token-1");
  h.replace.mockReset();
  h.currentUser = { getIdToken: () => h.getIdToken() };
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("AdminShell: sign-out", () => {
  it("ends both sessions before signing out", async () => {
    render(
      <AdminShell>
        <p>admin content</p>
      </AdminShell>
    );

    fireEvent.click(screen.getByRole("button", { name: /log ?out/i }));

    await waitFor(() => expect(h.signOut).toHaveBeenCalledTimes(1));

    expect(h.endMfaSession).toHaveBeenCalledWith("token-1");
    expect(h.endPageSession).toHaveBeenCalledWith("token-1");
    // Ordering is the whole point: after signOut the token is gone.
    expect(h.endMfaSession.mock.invocationCallOrder[0]).toBeLessThan(
      h.signOut.mock.invocationCallOrder[0]
    );
    expect(h.endPageSession.mock.invocationCallOrder[0]).toBeLessThan(
      h.signOut.mock.invocationCallOrder[0]
    );
  });

  it("still signs out when the elevation cannot be ended", async () => {
    h.endMfaSession.mockRejectedValue(new Error("network down"));

    render(
      <AdminShell>
        <p>admin content</p>
      </AdminShell>
    );

    fireEvent.click(screen.getByRole("button", { name: /log ?out/i }));

    // A stuck sign-out would leave the admin with no way out at all.
    await waitFor(() => expect(h.signOut).toHaveBeenCalledTimes(1));
  });

  it("still signs out when the page session cannot be ended", async () => {
    h.endPageSession.mockRejectedValue(new Error("network down"));

    render(
      <AdminShell>
        <p>admin content</p>
      </AdminShell>
    );

    fireEvent.click(screen.getByRole("button", { name: /log ?out/i }));

    await waitFor(() => expect(h.signOut).toHaveBeenCalledTimes(1));
  });

  it("signs out without session calls when there is no session", async () => {
    h.currentUser = null;

    render(
      <AdminShell>
        <p>admin content</p>
      </AdminShell>
    );

    fireEvent.click(screen.getByRole("button", { name: /log ?out/i }));

    await waitFor(() => expect(h.signOut).toHaveBeenCalledTimes(1));
    expect(h.endMfaSession).not.toHaveBeenCalled();
    expect(h.endPageSession).not.toHaveBeenCalled();
  });
});
