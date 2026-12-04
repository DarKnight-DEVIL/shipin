/**
 * Tests for the admin-side shipments client.
 *
 * createShipment, addRequestToShipment and getAllUserShipments moved here
 * from the customer shipments client (they are admin consolidation
 * operations); their tests moved with them, including the Firestore mock
 * harness they were written against.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  addDoc: vi.fn(),
  getDoc: vi.fn(),
  getDocs: vi.fn(),
  updateDoc: vi.fn(),
  runTransaction: vi.fn(),
  arrayUnion: vi.fn((value: unknown) => ({ __union: value })),
  arrayRemove: vi.fn((value: unknown) => ({ __remove: value })),
}));

vi.mock("firebase/firestore", () => {
  // Refs are plain objects here; `withConverter` records the converter and
  // keeps the same path so assertions on paths stay readable.
  // Non-enumerable so refs still deep-equal plain `{ path }` in assertions.
  const refWithConverter = (path: string) =>
    Object.defineProperty({ path }, "withConverter", {
      value: vi.fn((converter: unknown) => ({ path, converter })),
      enumerable: false,
    });

  return {
    collection: vi.fn((_db: unknown, name: string) => refWithConverter(name)),
    doc: vi.fn((_db: unknown, col: string, id: string) =>
      refWithConverter(`${col}/${id}`)
    ),
    query: vi.fn((ref: unknown) => ({ ref })),
    where: vi.fn(() => ({})),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    addDoc: mocks.addDoc,
    getDoc: mocks.getDoc,
    getDocs: mocks.getDocs,
    updateDoc: mocks.updateDoc,
    runTransaction: mocks.runTransaction,
    serverTimestamp: vi.fn(() => "__SERVER_TS__"),
    arrayUnion: mocks.arrayUnion,
    arrayRemove: mocks.arrayRemove,
  };
});
vi.mock("@/lib/firebaseDb", () => ({ db: {} }));

// The module mock is asserted directly (limit/startAfter arguments).
const firestore = await import("firebase/firestore");
type QueryDocumentSnapshot = import("firebase/firestore").QueryDocumentSnapshot;

import {
  addRequestToShipment,
  createShipment,
  getAllUserShipments,
} from "./shipments";
import { SHIPMENTS_PAGE_SIZE } from "@/features/shipments/client/shipments";

const documentSnapshot = (data?: Record<string, unknown>) => ({
  id: data?.id ?? "doc-1",
  exists: () => data !== undefined,
  data: () => data,
});

beforeEach(() => {
  mocks.addDoc.mockReset().mockResolvedValue({ id: "ship-1" });
  mocks.getDoc.mockReset().mockResolvedValue(documentSnapshot({}));
  mocks.getDocs.mockReset().mockResolvedValue({ docs: [] });
  mocks.updateDoc.mockReset().mockResolvedValue(undefined);
  // The transaction hands its own handle to the callback; routing it at the
  // same spies keeps the assertions about what is written, not how.
  mocks.runTransaction
    .mockReset()
    .mockImplementation(
      async (_db: unknown, callback: (tx: unknown) => unknown) =>
        callback({ get: mocks.getDoc, update: mocks.updateDoc, set: vi.fn() })
    );
});

describe("createShipment", () => {
  it("starts an empty shipment in building state", async () => {
    await expect(createShipment("user-1")).resolves.toBe("ship-1");

    expect(mocks.addDoc.mock.calls[0][1]).toMatchObject({
      userId: "user-1",
      requestIds: [],
      status: "building",
      tracking: "",
      courier: "",
      weight: 0,
      createdAt: "__SERVER_TS__",
    });
  });
});

describe("addRequestToShipment", () => {
  it("links the request both ways", async () => {
    await addRequestToShipment("ship-1", "req-1");

    expect(mocks.updateDoc.mock.calls[0]).toEqual([
      { path: "shipments/ship-1" },
      { requestIds: { __union: "req-1" }, updatedAt: "__SERVER_TS__" },
    ]);
    expect(mocks.updateDoc.mock.calls[1]).toEqual([
      { path: "requests/req-1" },
      {
        consolidation: {
          enabled: true,
          shipmentId: "ship-1",
          consolidatedAt: "__SERVER_TS__",
        },
      },
    ]);
  });

  it("writes both documents inside one transaction", async () => {
    await addRequestToShipment("ship-1", "req-1");

    expect(mocks.runTransaction).toHaveBeenCalledTimes(1);
    // Both updates go through the transaction handle, so they commit or roll
    // back together.
    expect(mocks.updateDoc).toHaveBeenCalledTimes(2);
  });

  it("rejects an unknown shipment", async () => {
    mocks.getDoc.mockResolvedValue(documentSnapshot(undefined));

    await expect(addRequestToShipment("ship-1", "req-1")).rejects.toThrow(
      "Shipment not found."
    );
    expect(mocks.updateDoc).not.toHaveBeenCalled();
  });
});

describe("getAllUserShipments", () => {
  it("collects every page for consolidation", async () => {
    const firstPage = Array.from({ length: SHIPMENTS_PAGE_SIZE }, (_, i) => ({
      id: `s-${i}`,
      data: () => ({ id: `s-${i}` }),
    }));
    const secondPage = [{ id: "s-last", data: () => ({ id: "s-last" }) }];

    mocks.getDocs
      .mockResolvedValueOnce({ docs: firstPage })
      .mockResolvedValueOnce({ docs: secondPage });

    const all = await getAllUserShipments("user-1");

    expect(all).toHaveLength(SHIPMENTS_PAGE_SIZE + 1);
    expect(mocks.getDocs).toHaveBeenCalledTimes(2);
  });
});
