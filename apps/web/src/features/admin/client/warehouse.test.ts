/**
 * The admin-side warehouse client.
 *
 * Every function calls its existing admin API route — the same routes the
 * panels' direct `updateDoc` writes used to bypass. The tests pin the
 * route, method and body for each, so a future edit cannot silently fall
 * back to a browser-side write.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  customerApi: vi.fn(),
  getAdminRequestPage: vi.fn(),
}));

vi.mock("@/lib/customerApiClient", () => ({
  customerApi: mocks.customerApi,
}));

vi.mock("@/features/admin/client/requestQueueClient", () => ({
  getAdminRequestPage: mocks.getAdminRequestPage,
}));

import {
  getWarehouseInventory,
  saveWarehouseInspection,
  startStorageTimer,
  updateWarehouseChecklist,
} from "./warehouse";

beforeEach(() => {
  mocks.customerApi.mockReset().mockResolvedValue({ success: true });
  mocks.getAdminRequestPage.mockReset().mockResolvedValue({
    requests: [],
    nextCursor: null,
    hasMore: false,
  });
});

describe("getWarehouseInventory", () => {
  it("pages the warehouse statuses through the admin API", async () => {
    mocks.getAdminRequestPage
      .mockResolvedValueOnce({
        requests: [{ id: "r-1", status: "packed" }],
        nextCursor: "cur-1",
        hasMore: true,
      })
      .mockResolvedValueOnce({
        requests: [{ id: "r-2", status: "warehouse_received" }],
        nextCursor: null,
        hasMore: false,
      });

    const inventory = await getWarehouseInventory();

    expect(inventory.map((r) => r.id)).toEqual(["r-1", "r-2"]);
    expect(mocks.getAdminRequestPage).toHaveBeenCalledTimes(2);
    expect(mocks.getAdminRequestPage).toHaveBeenLastCalledWith({
      statuses: [
        "warehouse_received",
        "ready_for_international_shipping",
        "packed",
      ],
      cursor: "cur-1",
    });
  });

  it("stops at the 20,000-row safety net instead of paging forever", async () => {
    // Every page claims there is more; the loop must cap itself.
    mocks.getAdminRequestPage.mockResolvedValue({
      requests: [{ id: "r" }],
      nextCursor: "next",
      hasMore: true,
    });

    const inventory = await getWarehouseInventory();

    expect(mocks.getAdminRequestPage).toHaveBeenCalledTimes(200);
    expect(inventory).toHaveLength(200);
  });

  it("wraps transport failures in a ShipIN error", async () => {
    mocks.getAdminRequestPage.mockRejectedValue(new Error("boom"));

    await expect(getWarehouseInventory()).rejects.toThrow();
  });
});

describe("saveWarehouseInspection", () => {
  it("posts the inspection to its route instead of writing Firestore directly", async () => {
    await saveWarehouseInspection("req-1", {
      weight: 2.4,
      length: 30,
      width: 20,
      height: 10,
      condition: "new",
    });

    expect(mocks.customerApi).toHaveBeenCalledWith(
      "/api/admin/requests/req-1/warehouse/inspection",
      {
        method: "POST",
        body: {
          weight: 2.4,
          length: 30,
          width: 20,
          height: 10,
          condition: "new",
        },
      }
    );
  });

  it("wraps route failures in a ShipIN error", async () => {
    mocks.customerApi.mockRejectedValue(new Error("boom"));

    await expect(
      saveWarehouseInspection("req-1", {
        weight: 1,
        length: 1,
        width: 1,
        height: 1,
        condition: "new",
      })
    ).rejects.toThrow();
  });
});

describe("startStorageTimer", () => {
  it("lets the route derive the grace window from the stored request", async () => {
    await startStorageTimer("req-1");

    expect(mocks.customerApi).toHaveBeenCalledWith(
      "/api/admin/requests/req-1/warehouse/storage-timer",
      { method: "POST" }
    );
  });

  it("wraps route failures in a ShipIN error", async () => {
    mocks.customerApi.mockRejectedValue(new Error("boom"));

    await expect(startStorageTimer("req-1")).rejects.toThrow();
  });
});

describe("updateWarehouseChecklist", () => {
  it("posts the checklist fields to their route", async () => {
    await updateWarehouseChecklist("req-1", { inspectionCompleted: true });

    expect(mocks.customerApi).toHaveBeenCalledWith(
      "/api/admin/requests/req-1/warehouse/checklist",
      { method: "POST", body: { inspectionCompleted: true } }
    );
  });

  it("wraps route failures in a ShipIN error", async () => {
    mocks.customerApi.mockRejectedValue(new Error("boom"));

    await expect(
      updateWarehouseChecklist("req-1", { measured: true })
    ).rejects.toThrow();
  });
});
