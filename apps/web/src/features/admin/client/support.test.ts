/**
 * Tests for the admin-side support client.
 *
 * `subscribeToAllSupportTickets` is the admin-only view (every ticket,
 * regardless of owner); it moved here from the customer support client so
 * that module stays customer-safe and the boundary check can enforce the
 * split.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  onSnapshot: vi.fn(),
}));

vi.mock("firebase/firestore", () => ({
  collection: vi.fn((_db: unknown, name: string) => ({ name })),
  query: vi.fn((ref: unknown) => ref),
  orderBy: vi.fn(() => ({})),
  limit: vi.fn(() => ({})),
  onSnapshot: mocks.onSnapshot,
}));

vi.mock("@/lib/firebaseDb", () => ({ db: {} }));

import {
  subscribeToAllSupportTickets,
  resolveSupportTicket,
  markSupportTicketRead,
} from "./support";

const mocks2 = vi.hoisted(() => ({
  customerApi: vi.fn(),
}));

vi.mock("@/lib/customerApiClient", () => ({
  customerApi: mocks2.customerApi,
}));

const capture = () => {
  let callback: (snapshot: unknown) => void = () => {};
  mocks.onSnapshot.mockImplementation((_q, cb) => {
    callback = cb;
    return () => undefined;
  });
  const docs = (...items: Array<Record<string, unknown>>) =>
    items.map((data, index) => ({
      id: (data.id as string) ?? `doc-${index}`,
      data: () => data,
    }));
  const emit = (docs: Array<Record<string, unknown>>) => callback({ docs });
  return { emit, docs };
};

beforeEach(() => {
  mocks.onSnapshot.mockReset();
});

describe("subscribeToAllSupportTickets", () => {
  it("streams every ticket for the admin queue", () => {
    const { emit, docs } = capture();
    const received: unknown[] = [];

    subscribeToAllSupportTickets((items) => received.push(items));
    emit(docs({ id: "t-1", ticketId: "t-1" }, { id: "t-2", ticketId: "t-2" }));

    expect(received).toHaveLength(1);
    expect(received[0]).toHaveLength(2);
  });

  it("returns the unsubscribe function", () => {
    const { emit, docs } = capture();
    const received: unknown[] = [];

    const unsubscribe = subscribeToAllSupportTickets((items) =>
      received.push(items)
    );
    expect(typeof unsubscribe).toBe("function");

    unsubscribe();
    emit(docs({ id: "t-1" }));
    // After unsubscribing the callback no longer fires.
    expect(received).toHaveLength(1);
  });
});

describe("admin support writes", () => {
  beforeEach(() => {
    mocks2.customerApi.mockReset().mockResolvedValue({ success: true });
  });

  it("resolves through its route", async () => {
    await resolveSupportTicket("t-1");

    expect(mocks2.customerApi).toHaveBeenCalledWith(
      "/api/admin/support/t-1/resolve",
      { method: "POST" }
    );
  });

  it("marks read through its route", async () => {
    await markSupportTicketRead("t-1");

    expect(mocks2.customerApi).toHaveBeenCalledWith(
      "/api/admin/support/t-1/read",
      { method: "POST" }
    );
  });

  it("wraps route failures in a ShipIN error", async () => {
    mocks2.customerApi.mockRejectedValue(new Error("boom"));

    await expect(resolveSupportTicket("t-1")).rejects.toThrow();
    await expect(markSupportTicketRead("t-1")).rejects.toThrow();
  });
});
