/**
 * Tests for the admin-side shipments client.
 *
 * createShipment and addRequestToShipment are admin writes behind their
 * API routes now (they used to be direct browser-side Firestore writes in
 * the customer shipments client); the tests pin the route, method and
 * body. getAllUserShipments stays a client-side read through the
 * read-only customer shipments module and keeps the Firestore paging
 * harness for it.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  customerApi: vi.fn(),
  getDocs: vi.fn(),
}));

vi.mock("@/lib/customerApiClient", () => ({
  customerApi: mocks.customerApi,
}));

vi.mock("@/lib/firebaseDb", () => ({ db: {} }));

vi.mock("firebase/firestore", () => {
  // Refs are plain objects here; `withConverter` records the converter and
  // keeps the same path so the paging read under test keeps working.
  const refWithConverter = (path: string) =>
    Object.defineProperty({ path }, "withConverter", {
      value: vi.fn((converter: unknown) => ({ path, converter })),
      enumerable: false,
    });

  return {
    collection: vi.fn((_db: unknown, name: string) => refWithConverter(name)),
    query: vi.fn((ref: unknown) => ref),
    where: vi.fn(() => ({})),
    orderBy: vi.fn(() => ({})),
    limit: vi.fn(() => ({})),
    startAfter: vi.fn(() => ({})),
    getDocs: mocks.getDocs,
  };
});

import {
  createShipment,
  addRequestToShipment,
  getAllUserShipments,
} from "./shipments";
import { SHIPMENTS_PAGE_SIZE } from "@/features/shipments/client/shipments";

beforeEach(() => {
  mocks.customerApi
    .mockReset()
    .mockResolvedValue({ success: true, shipmentId: "ship-1" });
  mocks.getDocs.mockReset().mockResolvedValue({ docs: [] });
});

describe("createShipment", () => {
  it("starts the shipment through its route", async () => {
    await expect(createShipment("user-1")).resolves.toBe("ship-1");

    expect(mocks.customerApi).toHaveBeenCalledWith("/api/admin/shipments", {
      method: "POST",
      body: { userId: "user-1" },
    });
  });

  it("wraps route failures in a ShipIN error", async () => {
    mocks.customerApi.mockRejectedValue(new Error("boom"));

    await expect(createShipment("user-1")).rejects.toThrow();
  });
});

describe("addRequestToShipment", () => {
  it("links the request through its route", async () => {
    await addRequestToShipment("ship-1", "req-1");

    expect(mocks.customerApi).toHaveBeenCalledWith(
      "/api/admin/shipments/ship-1/requests",
      { method: "POST", body: { requestId: "req-1" } }
    );
  });

  it("surfaces a missing shipment as a ShipIN error", async () => {
    mocks.customerApi.mockRejectedValue(new Error("Shipment not found."));

    await expect(addRequestToShipment("ship-1", "req-1")).rejects.toThrow(
      "Shipment not found."
    );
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
