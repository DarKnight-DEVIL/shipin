import { describe, expect, it, vi } from "vitest";

/**
 * The Cloudflare Workers detection is load-bearing for the Firestore
 * transport: on workerd only REST works, so a false negative breaks every
 * server read at runtime and a false positive swaps transports on the money
 * paths. The check is Cloudflare's own recommended one
 * (navigator.userAgent === "Cloudflare-Workers").
 *
 * The suite-wide setup mocks @/lib/firebaseAdmin (it would otherwise read
 * real credentials), so these tests pull the actual module with
 * importActual and only stub the navigator global.
 */

type AdminModule = typeof import("./firebaseAdmin");

function actual(): Promise<AdminModule> {
  return vi.importActual("./firebaseAdmin");
}

describe("isCloudflareWorkers", () => {
  it("is false in the normal Node/vitest environment", async () => {
    const { isCloudflareWorkers } = await actual();
    expect(isCloudflareWorkers()).toBe(false);
  });

  it("is true when the runtime reports the Cloudflare Workers user agent", async () => {
    vi.stubGlobal("navigator", { userAgent: "Cloudflare-Workers" });
    const { isCloudflareWorkers } = await actual();
    expect(isCloudflareWorkers()).toBe(true);
    vi.unstubAllGlobals();
  });

  it("is false for any other user agent", async () => {
    vi.stubGlobal("navigator", { userAgent: "Vercel" });
    const { isCloudflareWorkers } = await actual();
    expect(isCloudflareWorkers()).toBe(false);
    vi.unstubAllGlobals();
  });
});
