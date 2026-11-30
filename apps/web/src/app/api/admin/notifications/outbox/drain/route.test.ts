/**
 * `POST /api/admin/notifications/outbox/drain` — cron-driven outbox drain.
 *
 * The route is reachable without Firebase auth, so the shared-secret check is
 * the gate; the selection and retry behaviour live in the outbox itself and are
 * covered by `@/lib/notifications/outbox.test.ts`. What matters here is the
 * mapping: a queued failure must turn into a non-2xx so the scheduled run goes
 * red instead of a green run that delivered nothing.
 */

import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";
import crypto from "crypto";

const mocks = vi.hoisted(() => ({
  drainNotificationOutbox: vi.fn(),
  heartbeats: [] as Record<string, unknown>[],
}));

vi.mock("@/lib/notifications/outbox", () => ({
  drainNotificationOutbox: mocks.drainNotificationOutbox,
}));

// The route records a freshness heartbeat through `withCronHeartbeat`; that
// module has its own tests, so this one only checks the route's wiring.
vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: () => ({
      doc: () => ({
        set: async (value: Record<string, unknown>) => {
          mocks.heartbeats.push(value);
        },
      }),
    }),
  },
}));

import { POST } from "./route";

const CRON_SECRET = "cron-secret-value";
const URL = "http://localhost/api/admin/notifications/outbox/drain";

const sign = (timestamp: string, body = "", secret = CRON_SECRET) =>
  crypto
    .createHmac("sha256", secret)
    .update(`POST|/api/admin/notifications/outbox/drain|${timestamp}|${body}`)
    .digest("hex");

const signedRequest = (timestamp = String(Date.now())) =>
  new NextRequest(URL, {
    method: "POST",
    headers: {
      "x-cron-timestamp": timestamp,
      "x-cron-signature": sign(timestamp),
    },
  });

const bareRequest = () => new NextRequest(URL, { method: "POST" });

beforeEach(() => {
  vi.stubEnv("CRON_SECRET", CRON_SECRET);
  mocks.drainNotificationOutbox
    .mockReset()
    .mockResolvedValue({ scanned: 0, sent: 0, failed: 0 });
  mocks.heartbeats = [];
});

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("POST /api/admin/notifications/outbox/drain — authentication", () => {
  it("refuses to run without a configured cron secret", async () => {
    vi.stubEnv("CRON_SECRET", "");

    const response = await POST(signedRequest());

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      code: "CONFIG_ERROR",
    });
    expect(mocks.drainNotificationOutbox).not.toHaveBeenCalled();
  });

  it("rejects a request with no signature", async () => {
    const response = await POST(bareRequest());

    expect(response.status).toBe(401);
    expect(mocks.drainNotificationOutbox).not.toHaveBeenCalled();
  });

  it("rejects a stale timestamp even with a valid signature", async () => {
    const response = await POST(
      signedRequest(String(Date.now() - 6 * 60 * 1000))
    );

    expect(response.status).toBe(401);
    expect(mocks.drainNotificationOutbox).not.toHaveBeenCalled();
  });
});

describe("POST /api/admin/notifications/outbox/drain — results", () => {
  it("reports the counts of a clean run", async () => {
    mocks.drainNotificationOutbox.mockResolvedValue({
      scanned: 3,
      sent: 3,
      failed: 0,
    });

    const response = await POST(signedRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({
      success: true,
      scanned: 3,
      sent: 3,
      failed: 0,
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
    // A clean drain is a fresh run, which is what `/api/health` reports.
    expect(mocks.heartbeats).toEqual([
      { notificationOutbox: expect.any(Number) },
    ]);
  });

  it("fails the run when an entry stays queued", async () => {
    mocks.drainNotificationOutbox.mockResolvedValue({
      scanned: 2,
      sent: 1,
      failed: 1,
    });

    const response = await POST(signedRequest());

    // Non-2xx so the workflow goes red and the optional alert fires. The rows
    // are still there, so this reports a backlog rather than lost mail.
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      code: "OUTBOX_DRAIN_INCOMPLETE",
      failed: 1,
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
    // A backlog is not a fresh run; recording it would hide a stuck drain.
    expect(mocks.heartbeats).toEqual([]);
  });
});
