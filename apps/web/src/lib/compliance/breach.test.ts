/**
 * Breach register: recording, status transitions and reporting.
 *
 * Firestore access is stubbed in this file rather than in a shared helper: the
 * suite runs with `isolate: false`, so a worker shares one module registry and
 * a file whose subject was already evaluated against a different
 * `@/lib/firebaseAdmin` mock would silently reuse that instance. Owning the mock
 * here keeps each file self-contained, and `vi.resetModules()` in the hoisted
 * block clears whatever a previous file left behind before these imports run.
 */
import { describe, it, expect, vi, beforeEach } from "vitest";

import { serverEnv } from "@/config/env";
import {
  recordBreach,
  updateBreach,
  updateBreachFiling,
  getBreach,
  getAllBreaches,
  getActiveBreaches,
} from "./breach";

// Runs before this file's imports are evaluated, so the subjects below bind to
// the stubs declared in this file.
const loggerMocks = vi.hoisted(() => ({
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({
  logger: loggerMocks,
  childLogger: () => loggerMocks,
}));

vi.hoisted(() => {
  vi.resetModules();
});

// ---------------------------------------------------------------------------
// Shared stubs for the Firestore-backed compliance modules.
// ---------------------------------------------------------------------------

function fakeDoc(data: Record<string, unknown>, exists = true) {
  const safeData = { id: "doc-id", ...data };
  const snap = {
    exists,
    data: () => safeData,
    id: safeData.id as string,
  };
  return {
    ...snap,
    get: () => Promise.resolve(snap),
    update: vi.fn().mockResolvedValue(undefined),
    set: vi.fn().mockResolvedValue(undefined),
    delete: vi.fn().mockResolvedValue(undefined),
  };
}

function fakeCollection(docs: ReturnType<typeof fakeDoc>[]) {
  return {
    doc: (id?: string) => docs.find((d) => d.data().id === id) || docs[0],
    add: vi.fn((_data?: Record<string, unknown>) => ({ id: "added-id" })),
    get: () => ({ docs, empty: docs.length === 0 }),
    where: () => fakeCollection(docs),
    orderBy: () => fakeCollection(docs),
    limit: () => fakeCollection(docs),
  };
}

function fakeBatch() {
  return {
    delete: () => {},
    update: () => {},
    commit: () => Promise.resolve(),
  };
}

// Top-level mocks — installed once via vi.mock so subjects imported at the
// top of this file resolve against these stubs automatically.
const mocks = vi.hoisted(() => ({
  adminDb: {
    collection: vi.fn(() => fakeCollection([])),
    batch: fakeBatch,
  },
  // Return a placeholder object that mimics FieldValue.serverTimestamp()'s .toDate()
  serverTimestamp: vi.fn(() => ({ toDate: () => new Date() })),
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: mocks.adminDb,
}));

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    serverTimestamp: mocks.serverTimestamp,
  },
}));

beforeEach(() => {
  mocks.adminDb.collection.mockReset();
  mocks.adminDb.collection.mockImplementation(() => fakeCollection([]));
  mocks.serverTimestamp.mockReset();
  mocks.serverTimestamp.mockImplementation(() => ({
    toDate: () => new Date(),
  }));
});

describe("compliance breach ops", () => {
  it("recordBreach returns an id and writes the expected fields", async () => {
    const collection = fakeCollection([]);
    mocks.adminDb.collection.mockImplementation(() => collection);
    collection.add.mockReturnValue({ id: "breach-1" });

    const id = await recordBreach({
      severity: "high",
      description: "Test breach",
      affectedCategories: ["account"],
      estimatedAffectedUsers: 10,
      discoveredAt: new Date("2026-01-01"),
      reportedToBoard: false,
      reportedToUsers: false,
    });

    expect(id).toBe("breach-1");
    expect(collection.add).toHaveBeenCalledWith(
      expect.objectContaining({
        severity: "high",
        description: "Test breach",
        estimatedAffectedUsers: 10,
        reportedToBoard: false,
        reportedToUsers: false,
        status: "open",
      })
    );
  });

  function criticalBreach() {
    return {
      severity: "critical" as const,
      description: "Critical breach",
      affectedCategories: ["payment"],
      estimatedAffectedUsers: 1,
      discoveredAt: new Date(),
      reportedToBoard: true,
      reportedToUsers: false,
    };
  }

  it("recordBreach logs a critical breach at error level", async () => {
    const collection = fakeCollection([]);
    mocks.adminDb.collection.mockImplementation(() => collection);
    collection.add.mockReturnValue({ id: "breach-2" });
    loggerMocks.error.mockReset();

    await recordBreach(criticalBreach());

    expect(loggerMocks.error).toHaveBeenCalledWith(
      "CRITICAL BREACH RECORDED",
      expect.objectContaining({ breachId: "breach-2", severity: "critical" })
    );
  });

  it("recordBreach pages the configured webhook for a critical breach", async () => {
    const collection = fakeCollection([]);
    mocks.adminDb.collection.mockImplementation(() => collection);
    collection.add.mockReturnValue({ id: "breach-3" });
    serverEnv.BREACH_ALERT_WEBHOOK_URL = "https://alerts.example.test/hook";
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 200 }));

    await recordBreach(criticalBreach());

    expect(fetchSpy).toHaveBeenCalledWith(
      "https://alerts.example.test/hook",
      expect.objectContaining({ method: "POST" })
    );
    const body = JSON.parse(
      (fetchSpy.mock.calls[0][1] as RequestInit).body as string
    );
    expect(body.breachId).toBe("breach-3");
    fetchSpy.mockRestore();
    serverEnv.BREACH_ALERT_WEBHOOK_URL = "";
  });

  it("logs a rejected alert webhook response", async () => {
    const collection = fakeCollection([]);
    mocks.adminDb.collection.mockImplementation(() => collection);
    collection.add.mockReturnValue({ id: "breach-5" });
    serverEnv.BREACH_ALERT_WEBHOOK_URL = "https://alerts.example.test/hook";
    loggerMocks.error.mockReset();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response(null, { status: 500 }));

    await recordBreach(criticalBreach());

    expect(loggerMocks.error).toHaveBeenCalledWith(
      "Breach alert webhook rejected the notification",
      expect.objectContaining({ breachId: "breach-5", status: 500 })
    );
    fetchSpy.mockRestore();
    serverEnv.BREACH_ALERT_WEBHOOK_URL = "";
  });

  it("a failed alert webhook does not fail the breach record", async () => {
    const collection = fakeCollection([]);
    mocks.adminDb.collection.mockImplementation(() => collection);
    collection.add.mockReturnValue({ id: "breach-4" });
    vi.stubEnv("BREACH_ALERT_WEBHOOK_URL", "https://alerts.example.test/hook");
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue(new Error("network down"));

    await expect(recordBreach(criticalBreach())).resolves.toBe("breach-4");
    fetchSpy.mockRestore();
    vi.unstubAllEnvs();
  });

  it("updateBreach updates only the requested fields", async () => {
    const stored: Record<string, unknown> = { severity: "low", id: "b-1" };
    const collection = fakeCollection([fakeDoc(stored)]);
    mocks.adminDb.collection.mockImplementation(() => collection);

    await updateBreach("b-1", {
      status: "resolved",
      reportedToBoard: true,
    });

    expect(mocks.adminDb.collection).toHaveBeenCalledWith("dataBreaches");
    expect(collection.doc("b-1").update).toHaveBeenCalledOnce();
  });

  it("getBreach returns null for a missing doc", async () => {
    const collection = fakeCollection([fakeDoc({}, false)]);
    mocks.adminDb.collection.mockImplementation(() => collection);

    const result = await getBreach("missing");
    expect(result).toBeNull();
  });

  it("getBreach maps a stored record to the typed shape", async () => {
    const stored: Record<string, unknown> = {
      severity: "high",
      description: "Stored breach",
      affectedCategories: ["account"],
      estimatedAffectedUsers: 5,
      reportedToBoard: true,
      reportedToUsers: true,
      status: "contained",
    };
    const collection = fakeCollection([fakeDoc(stored)]);
    mocks.adminDb.collection.mockImplementation(() => collection);

    const result = await getBreach("b-1");
    expect(result).toEqual(
      expect.objectContaining({
        id: "doc-id",
        severity: "high",
        description: "Stored breach",
        estimatedAffectedUsers: 5,
        reportedToBoard: true,
        reportedToUsers: true,
        status: "contained",
      })
    );
  });

  it("getAllBreaches returns every doc in the query result", async () => {
    const stored: Record<string, unknown> = {
      severity: "low",
      description: "Low breach",
      affectedCategories: [],
      estimatedAffectedUsers: 0,
      reportedToBoard: false,
      reportedToUsers: false,
      status: "open",
    };
    const collection = fakeCollection([fakeDoc(stored)]);
    mocks.adminDb.collection.mockImplementation(() => collection);

    const result = await getAllBreaches(undefined, 50);
    expect(result).toHaveLength(1);
    expect(result[0].severity).toBe("low");
  });

  it("getAllBreaches filters by status when one is given", async () => {
    const stored: Record<string, unknown> = {
      severity: "open",
      description: "Filtered",
      affectedCategories: [],
      estimatedAffectedUsers: 0,
      reportedToBoard: false,
      reportedToUsers: false,
      status: "open",
    };
    mocks.adminDb.collection.mockImplementation(() =>
      fakeCollection([fakeDoc(stored)])
    );

    const records = await getAllBreaches("open");

    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({ description: "Filtered" });
  });

  it("getActiveBreaches only returns open or contained records", async () => {
    const stored: Record<string, unknown> = {
      severity: "high",
      description: "Active breach",
      affectedCategories: ["payment"],
      estimatedAffectedUsers: 0,
      reportedToBoard: false,
      reportedToUsers: false,
      status: "open",
    };
    const collection = fakeCollection([fakeDoc(stored)]);
    mocks.adminDb.collection.mockImplementation(() => collection);

    const result = await getActiveBreaches();
    expect(result).toHaveLength(1);
    expect(result[0].status).toBe("open");
  });

  it("recordBreach fixes the Rule 7 and CERT-In deadlines on the document", async () => {
    const collection = fakeCollection([]);
    mocks.adminDb.collection.mockImplementation(() => collection);
    collection.add.mockReturnValue({ id: "breach-6" });

    await recordBreach({
      severity: "medium",
      description: "Deadline test",
      affectedCategories: ["account"],
      estimatedAffectedUsers: 1,
      discoveredAt: new Date("2026-01-01T00:00:00.000Z"),
      reportedToBoard: false,
      reportedToUsers: false,
    });

    expect(collection.add).toHaveBeenCalledWith(
      expect.objectContaining({
        boardReportDueAt: new Date("2026-01-04T00:00:00.000Z"),
        certInReportDueAt: new Date("2026-01-01T06:00:00.000Z"),
        filing: {
          principalsNotifiedAt: null,
          boardIntimatedAt: null,
          boardDetailedReportAt: null,
          boardExtensionGranted: false,
          certInReportedAt: null,
          notes: null,
        },
      })
    );
  });

  it("updateBreachFiling writes nested timestamps and mirrors the legacy booleans", async () => {
    const collection = fakeCollection([fakeDoc({ id: "b-2" })]);
    mocks.adminDb.collection.mockImplementation(() => collection);

    await updateBreachFiling("b-2", {
      principalsNotifiedAt: new Date("2026-01-01T01:00:00.000Z"),
      boardDetailedReportAt: new Date("2026-01-03T12:00:00.000Z"),
      boardExtensionGranted: true,
      notes: "Extension requested in writing",
    });

    expect(collection.doc("b-2").update).toHaveBeenCalledWith(
      expect.objectContaining({
        "filing.principalsNotifiedAt": new Date("2026-01-01T01:00:00.000Z"),
        "filing.boardDetailedReportAt": new Date("2026-01-03T12:00:00.000Z"),
        "filing.boardExtensionGranted": true,
        "filing.notes": "Extension requested in writing",
        reportedToUsers: true,
        reportedToBoard: true,
      })
    );
  });

  it("getBreach exposes the stored deadlines and filing record", async () => {
    const collection = fakeCollection([
      fakeDoc({
        severity: "high",
        description: "With filing",
        boardReportDueAt: {
          toDate: () => new Date("2026-01-04T00:00:00.000Z"),
        },
        certInReportDueAt: {
          toDate: () => new Date("2026-01-01T06:00:00.000Z"),
        },
        filing: {
          principalsNotifiedAt: {
            toDate: () => new Date("2026-01-01T01:00:00.000Z"),
          },
          boardExtensionGranted: false,
        },
        status: "open",
      }),
    ]);
    mocks.adminDb.collection.mockImplementation(() => collection);

    const result = await getBreach("b-1");

    expect(result?.boardReportDueAt).toEqual(
      new Date("2026-01-04T00:00:00.000Z")
    );
    expect(result?.certInReportDueAt).toEqual(
      new Date("2026-01-01T06:00:00.000Z")
    );
    expect(result?.filing?.principalsNotifiedAt).toEqual(
      new Date("2026-01-01T01:00:00.000Z")
    );
  });

  it("reads Date and ISO-string timestamps and ignores junk", async () => {
    const collection = fakeCollection([
      fakeDoc({
        severity: "medium",
        description: "Mixed timestamp shapes",
        discoveredAt: "2026-01-01T00:00:00.000Z",
        containedAt: new Date("2026-01-02T00:00:00.000Z"),
        createdAt: "not-a-date",
        updatedAt: 42,
        status: "contained",
      }),
    ]);
    mocks.adminDb.collection.mockImplementation(() => collection);

    const result = await getBreach("b-1");

    expect(result?.discoveredAt).toEqual(new Date("2026-01-01T00:00:00.000Z"));
    expect(result?.containedAt).toEqual(new Date("2026-01-02T00:00:00.000Z"));
    expect(result?.createdAt).toBeInstanceOf(Date);
    expect(result?.updatedAt).toBeInstanceOf(Date);
    expect(result?.filing).toBeNull();
  });

  it("logs the unknown-error fallback when the webhook throws a non-Error", async () => {
    const collection = fakeCollection([]);
    mocks.adminDb.collection.mockImplementation(() => collection);
    collection.add.mockReturnValue({ id: "breach-7" });
    serverEnv.BREACH_ALERT_WEBHOOK_URL = "https://alerts.example.test/hook";
    loggerMocks.error.mockReset();
    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockRejectedValue("network down");

    await recordBreach(criticalBreach());

    expect(loggerMocks.error).toHaveBeenCalledWith(
      "Breach alert webhook failed",
      expect.objectContaining({ error: "Unknown error" })
    );
    fetchSpy.mockRestore();
    serverEnv.BREACH_ALERT_WEBHOOK_URL = "";
  });

  it("writes only the filing fields that were supplied", async () => {
    const collection = fakeCollection([fakeDoc({ id: "b-3" })]);
    mocks.adminDb.collection.mockImplementation(() => collection);

    await updateBreachFiling("b-3", {
      boardExtensionGranted: false,
      notes: "Logged for the register",
    });

    const written = collection.doc("b-3").update.mock.calls[0][0];
    expect(written).toEqual(
      expect.objectContaining({
        "filing.boardExtensionGranted": false,
        "filing.notes": "Logged for the register",
      })
    );
    expect(written).not.toHaveProperty("reportedToUsers");
    expect(written).not.toHaveProperty("reportedToBoard");
  });
});
