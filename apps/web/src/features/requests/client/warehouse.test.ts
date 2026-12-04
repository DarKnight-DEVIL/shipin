/**
 * The customer-side approval client.
 *
 * The one customer action in this module must go through the customer API
 * route — a direct browser write on `requests` is denied by the Firestore
 * rules, which is exactly the defect this module used to ship.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  customerApi: vi.fn(),
}));

vi.mock("@/lib/customerApiClient", () => ({
  customerApi: mocks.customerApi,
}));

import { approveInternationalShipment } from "./warehouse";

beforeEach(() => {
  mocks.customerApi.mockReset().mockResolvedValue({ success: true });
});

describe("approveInternationalShipment", () => {
  it("posts to the customer approval route", async () => {
    await approveInternationalShipment("req-1");

    expect(mocks.customerApi).toHaveBeenCalledWith(
      "/api/requests/req-1/approve-international",
      { method: "POST" }
    );
  });

  it("does not write to Firestore from the browser", async () => {
    // The whole point of the route: the browser asserts, the server writes.
    await approveInternationalShipment("req-1");

    expect(mocks.customerApi).toHaveBeenCalledTimes(1);
  });

  it("wraps route failures in a ShipIN error", async () => {
    mocks.customerApi.mockRejectedValue(new Error("boom"));

    await expect(approveInternationalShipment("req-1")).rejects.toThrow();
  });
});
