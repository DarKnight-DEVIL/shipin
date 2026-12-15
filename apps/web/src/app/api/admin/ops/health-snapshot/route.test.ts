import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { createHmac } from "node:crypto";

const mocks = vi.hoisted(() => ({
  recordHealthSnapshot: vi.fn(),
}));

vi.mock("@/lib/healthHistory", () => ({
  recordHealthSnapshot: mocks.recordHealthSnapshot,
}));

// The heartbeat wrapper writes to Firestore after the handler; the write itself
// is covered by its own tests, so here it must not reach the network.
vi.mock("@/lib/cronHeartbeat", () => ({
  withCronHeartbeat: (_job: string, handler: (request: Request) => unknown) =>
    handler,
}));

import { POST } from "./route";

const SECRET = "test-cron-secret";

function signedRequest(path = "/api/admin/ops/health-snapshot"): NextRequest {
  const timestamp = String(Date.now());
  const payload = "";
  const signature = createHmac("sha256", SECRET)
    .update(`POST|${path}|${timestamp}|${payload}`)
    .digest("hex");

  return new NextRequest(`https://x.test${path}`, {
    method: "POST",
    headers: {
      "x-cron-timestamp": timestamp,
      "x-cron-signature": signature,
    },
  });
}

describe("POST /api/admin/ops/health-snapshot", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.CRON_SECRET = SECRET;
    mocks.recordHealthSnapshot.mockResolvedValue({
      written: true,
      pruned: 0,
      snapshot: { at: "2026-12-15T09:00:00.000Z", status: "healthy" },
    });
  });

  it("records the snapshot for a signed caller", async () => {
    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.success).toBe(true);
    expect(body.snapshot.status).toBe("healthy");
    expect(mocks.recordHealthSnapshot).toHaveBeenCalledTimes(1);
  });

  it("refuses an unsigned caller", async () => {
    // The edge lets cron routes through (no Firebase session exists for a
    // scheduler), so the handler is the only thing checking the signature.
    const response = await POST(
      new NextRequest("https://x.test/api/admin/ops/health-snapshot", {
        method: "POST",
      })
    );

    expect(response.status).toBe(401);
    expect(mocks.recordHealthSnapshot).not.toHaveBeenCalled();
  });

  it("refuses when CRON_SECRET is not configured", async () => {
    delete process.env.CRON_SECRET;

    const response = await POST(signedRequest());

    expect(response.status).toBe(500);
    const body = await response.json();
    expect(body.code).toBe("CONFIG_ERROR");
  });

  it("reports a failed write as a failed run, never as a quiet success", async () => {
    // A 200 here would leave the status pages saying "no history yet" while the
    // truth is that the record was never written.
    mocks.recordHealthSnapshot.mockResolvedValue({ written: false, pruned: 0 });

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(body.code).toBe("SNAPSHOT_WRITE_FAILED");
  });
});
