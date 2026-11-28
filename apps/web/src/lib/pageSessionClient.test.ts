/**
 * The page session is a best-effort side effect of signing in and out.
 *
 * These cases deliberately do not mock `customerApi`. The bug this guards was
 * invisible to a module mock: the clear used to be a hand-built fetch that sent
 * the bearer token alone, so with App Check enforced in production the DELETE
 * was rejected and the cookie survived sign-out. Only asserting the headers that
 * actually reach `fetch` catches that regression, so the real client runs and
 * the network boundary is the mock.
 *
 * The other property is behavioural: neither call may throw into the auth flow —
 * a failed DELETE that raises would leave the user stuck on a sign-out screen.
 */

import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";

const state = vi.hoisted(() => ({
  currentUser: null as null | { getIdToken: () => Promise<string> },
  appCheckToken: "app-check-token" as string | null,
}));

vi.mock("@/lib/firebase", () => ({
  get auth() {
    return { currentUser: state.currentUser };
  },
  db: {},
  app: {},
  getAppCheckToken: async () => state.appCheckToken,
}));

// Imported per test instead of statically: with a shared module registry the
// first file to import the client decides which `@/lib/firebase` mock it binds
// to, so a static import can inherit another file's auth stub.
let endPageSession: typeof import("./pageSessionClient").endPageSession;
let startPageSession: typeof import("./pageSessionClient").startPageSession;

const fetchMock = vi.fn();

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

beforeEach(async () => {
  vi.resetModules();
  ({ endPageSession, startPageSession } = await import("./pageSessionClient"));
  state.currentUser = { getIdToken: vi.fn(async () => "customer-token") };
  state.appCheckToken = "app-check-token";
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("endPageSession", () => {
  it("sends the App Check attestation with the DELETE", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true }));

    await endPageSession();

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [path, init] = fetchMock.mock.calls[0];
    expect(path).toBe("/api/auth/session");
    expect(init.method).toBe("DELETE");
    // The route runs the customer gate, so it verifies App Check as well as the
    // token. This header is the whole point of the fix.
    expect(init.headers["X-Firebase-AppCheck"]).toBe("app-check-token");
    expect(init.headers.Authorization).toBe("Bearer customer-token");
  });

  it("never throws when the DELETE is rejected, so sign-out cannot hang", async () => {
    fetchMock.mockResolvedValue(
      jsonResponse(
        { success: false, error: "Rejected", code: "APP_CHECK_FAILED" },
        401
      )
    );

    await expect(endPageSession()).resolves.toBeUndefined();
  });

  it("never throws when the DELETE cannot reach the server", async () => {
    fetchMock.mockRejectedValue(new TypeError("offline"));

    await expect(endPageSession()).resolves.toBeUndefined();
  });
});

describe("startPageSession", () => {
  it("posts through the authenticated client, so App Check travels with it", async () => {
    fetchMock.mockResolvedValue(jsonResponse({ success: true }));

    await startPageSession();

    const [path, init] = fetchMock.mock.calls[0];
    expect(path).toBe("/api/auth/session");
    expect(init.method).toBe("POST");
    expect(init.headers["X-Firebase-AppCheck"]).toBe("app-check-token");
  });

  it("lets a failure reach the caller, because sign-in must not be blocked by it", async () => {
    fetchMock.mockRejectedValue(new TypeError("offline"));

    // The login flow decides what to do; swallowing here would hide the reason
    // the session was never minted.
    await expect(startPageSession()).rejects.toMatchObject({
      code: "NETWORK_ERROR",
    });
  });
});
