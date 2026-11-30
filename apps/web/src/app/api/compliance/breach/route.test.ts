/**
 * `GET|POST|PATCH /api/compliance/breach` — DPDP breach register.
 *
 * A breach record is regulatory evidence, so the route must refuse a partial
 * record (no severity, no categories, no discovery date) instead of writing
 * something that cannot be notified to the Data Protection Board.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest, NextResponse } from "next/server";

const mocks = vi.hoisted(() => ({
  admin: vi.fn(),
  recordBreach: vi.fn(),
  updateBreach: vi.fn(),
  updateBreachFiling: vi.fn(),
  getAllBreaches: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ requireAdmin: mocks.admin }));
vi.mock("@/lib/compliance/breach", () => ({
  recordBreach: mocks.recordBreach,
  updateBreach: mocks.updateBreach,
  updateBreachFiling: mocks.updateBreachFiling,
  getAllBreaches: mocks.getAllBreaches,
}));

import { GET, PATCH, POST } from "./route";

const request = (method: string, body?: unknown) =>
  new NextRequest("http://localhost/api/compliance/breach", {
    method,
    ...(body === undefined
      ? {}
      : { body: typeof body === "string" ? body : JSON.stringify(body) }),
  });

const validRecord = {
  action: "record",
  severity: "high",
  description: "S3 bucket misconfiguration",
  affectedCategories: ["shipping"],
  estimatedAffectedUsers: 42,
  discoveredAt: "2026-03-01T00:00:00.000Z",
};

beforeEach(() => {
  mocks.admin.mockReset().mockResolvedValue({ uid: "admin-1" });
  mocks.recordBreach.mockReset().mockResolvedValue("breach-1");
  mocks.updateBreach.mockReset().mockResolvedValue(undefined);
  mocks.updateBreachFiling.mockReset().mockResolvedValue(undefined);
  mocks.getAllBreaches.mockReset().mockResolvedValue([]);
});

describe("GET /api/compliance/breach", () => {
  it("rejects a non-admin caller", async () => {
    mocks.admin.mockResolvedValue(
      NextResponse.json({ error: "nope" }, { status: 403 })
    );

    expect((await GET(request("GET"))).status).toBe(403);
  });

  it("lists the most recent breaches with their filing status", async () => {
    mocks.getAllBreaches.mockResolvedValue([
      {
        id: "breach-1",
        severity: "critical",
        description: "Exposed bucket",
        status: "open",
        cyberIncident: true,
        discoveredAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
        boardReportDueAt: new Date(Date.now() - 4 * 24 * 60 * 60 * 1000),
        certInReportDueAt: new Date(Date.now() - 7 * 24 * 60 * 60 * 1000),
        filing: null,
      },
    ]);

    const body = await (await GET(request("GET"))).json();

    expect(mocks.getAllBreaches).toHaveBeenCalledWith(undefined, 100);
    expect(body.success).toBe(true);
    expect(body.breaches[0]).toMatchObject({
      id: "breach-1",
      filingStatus: {
        boardReportOverdue: true,
        certInOverdue: true,
        principalsNotified: false,
        complete: false,
      },
    });
  });
});

describe("POST /api/compliance/breach", () => {
  it("rejects a non-admin caller", async () => {
    mocks.admin.mockResolvedValue(
      NextResponse.json({ error: "nope" }, { status: 403 })
    );

    expect((await POST(request("POST", validRecord))).status).toBe(403);
    expect(mocks.recordBreach).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(request("POST", "{oops"));
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("VALIDATION_ERROR");
  });

  it.each([
    { ...validRecord, severity: "catastrophic" },
    { ...validRecord, description: "" },
    { ...validRecord, affectedCategories: [] },
    { ...validRecord, affectedCategories: "shipping" },
    { ...validRecord, estimatedAffectedUsers: -1 },
    { ...validRecord, estimatedAffectedUsers: "many" },
    { ...validRecord, discoveredAt: undefined },
  ])("rejects %j", async (payload) => {
    const response = await POST(request("POST", payload));

    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Invalid request body.");
    expect(mocks.recordBreach).not.toHaveBeenCalled();
  });

  it("records a breach with the optional detail fields", async () => {
    const response = await POST(
      request("POST", {
        ...validRecord,
        containedAt: "2026-03-02T00:00:00.000Z",
        rootCause: "Public-read ACL",
        remediationSteps: ["Revoke ACL", "Rotate keys"],
        cyberIncident: true,
        reportedToBoard: true,
        reportedToUsers: false,
      })
    );
    const body = await response.json();

    expect(response.status).toBe(201);
    expect(body.breachId).toBe("breach-1");
    expect(body.message).toMatch(/72-hour notification/);
    expect(mocks.recordBreach).toHaveBeenCalledWith({
      severity: "high",
      description: "S3 bucket misconfiguration",
      affectedCategories: ["shipping"],
      estimatedAffectedUsers: 42,
      cyberIncident: true,
      discoveredAt: new Date("2026-03-01T00:00:00.000Z"),
      containedAt: new Date("2026-03-02T00:00:00.000Z"),
      rootCause: "Public-read ACL",
      remediationSteps: ["Revoke ACL", "Rotate keys"],
      reportedToBoard: true,
      reportedToUsers: false,
    });
  });

  it("defaults the optional fields when they are absent", async () => {
    await POST(request("POST", { ...validRecord }));

    expect(mocks.recordBreach).toHaveBeenCalledWith(
      expect.objectContaining({
        containedAt: undefined,
        rootCause: undefined,
        remediationSteps: undefined,
        cyberIncident: false,
        reportedToBoard: false,
        reportedToUsers: false,
      })
    );
  });

  it("rejects an unknown action", async () => {
    const response = await POST(request("POST", { action: "delete" }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Invalid request body.");
  });
});

describe("PATCH /api/compliance/breach", () => {
  it("rejects a non-admin caller", async () => {
    mocks.admin.mockResolvedValue(
      NextResponse.json({ error: "nope" }, { status: 403 })
    );

    expect(
      (await PATCH(request("PATCH", { breachId: "breach-1" }))).status
    ).toBe(403);
    expect(mocks.updateBreach).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON", async () => {
    const response = await PATCH(request("PATCH", "{oops"));
    expect(response.status).toBe(400);
    expect((await response.json()).code).toBe("VALIDATION_ERROR");
  });

  it("requires a breach id", async () => {
    const response = await PATCH(request("PATCH", { status: "contained" }));
    expect(response.status).toBe(400);
    expect((await response.json()).error).toBe("Invalid request body.");
  });

  it("applies only the supplied fields", async () => {
    const response = await PATCH(
      request("PATCH", {
        breachId: "breach-1",
        status: "contained",
        containedAt: "2026-03-02T00:00:00.000Z",
        rootCause: "Public-read ACL",
        remediationSteps: ["Revoke ACL"],
        reportedToBoard: true,
        reportedToUsers: true,
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.updateBreach).toHaveBeenCalledWith("breach-1", {
      containedAt: new Date("2026-03-02T00:00:00.000Z"),
      rootCause: "Public-read ACL",
      remediationSteps: ["Revoke ACL"],
      reportedToBoard: true,
      reportedToUsers: true,
      status: "contained",
    });
  });

  it("sends an empty update when no optional field is provided", async () => {
    await PATCH(request("PATCH", { breachId: "breach-1" }));

    expect(mocks.updateBreach).toHaveBeenCalledWith("breach-1", {});
  });

  it("records the Rule 7 filing timestamps alongside the register update", async () => {
    const response = await PATCH(
      request("PATCH", {
        breachId: "breach-1",
        filing: {
          principalsNotifiedAt: "2026-03-01T07:00:00.000Z",
          boardIntimatedAt: "2026-03-01T06:30:00.000Z",
          boardDetailedReportAt: "2026-03-03T12:00:00.000Z",
          certInReportedAt: "2026-03-01T08:00:00.000Z",
          boardExtensionGranted: false,
          notes: "Filed by the founder",
        },
      })
    );

    expect(response.status).toBe(200);
    expect(mocks.updateBreachFiling).toHaveBeenCalledWith("breach-1", {
      principalsNotifiedAt: new Date("2026-03-01T07:00:00.000Z"),
      boardIntimatedAt: new Date("2026-03-01T06:30:00.000Z"),
      boardDetailedReportAt: new Date("2026-03-03T12:00:00.000Z"),
      boardExtensionGranted: false,
      certInReportedAt: new Date("2026-03-01T08:00:00.000Z"),
      notes: "Filed by the founder",
    });
  });

  it("does not touch the filing record when none is supplied", async () => {
    await PATCH(request("PATCH", { breachId: "breach-1", status: "resolved" }));

    expect(mocks.updateBreachFiling).not.toHaveBeenCalled();
  });
});
