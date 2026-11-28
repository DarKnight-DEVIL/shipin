/**
 * The page session is a best-effort side effect of signing in and out.
 *
 * Two properties matter and both are behavioural, not stylistic: minting must
 * go through the authenticated client (a bare fetch sent only the bearer token,
 * so the App Check gate rejected it in production), and neither call may throw
 * into the auth flow — a failed DELETE that raises would leave the user stuck on
 * a sign-out screen.
 */

import { describe, expect, it, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({ customerApi: vi.fn() }));

vi.mock("@/lib/customerApiClient", () => ({ customerApi: mocks.customerApi }));

import { endPageSession, startPageSession } from "./pageSessionClient";

beforeEach(() => {
  mocks.customerApi.mockReset().mockResolvedValue({ success: true });
});

describe("startPageSession", () => {
  it("posts through the authenticated client, so App Check travels with it", async () => {
    await startPageSession();

    expect(mocks.customerApi).toHaveBeenCalledWith("/api/auth/session", {
      method: "POST",
    });
  });

  it("lets a failure reach the caller, because sign-in must not be blocked by it", async () => {
    mocks.customerApi.mockRejectedValue(new Error("network"));

    // The login flow decides what to do; swallowing here would hide the reason
    // the session was never minted.
    await expect(startPageSession()).rejects.toThrow("network");
  });
});

describe("endPageSession", () => {
  it("deletes through the same client as the mint", async () => {
    await endPageSession();

    expect(mocks.customerApi).toHaveBeenCalledWith("/api/auth/session", {
      method: "DELETE",
    });
  });

  it("never throws, so sign-out cannot be blocked by a failed clear", async () => {
    mocks.customerApi.mockRejectedValue(new Error("network"));

    await expect(endPageSession()).resolves.toBeUndefined();
  });
});
