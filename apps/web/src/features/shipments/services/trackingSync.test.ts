import { describe, it, expect, vi, beforeEach } from "vitest";

const mocks = vi.hoisted(() => ({
  whereGet: vi.fn(),
  docGet: vi.fn(),
  update: vi.fn(),
  set: vi.fn(),
  commit: vi.fn(),
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: () => ({
      where: () => ({ limit: () => ({ get: mocks.whereGet }) }),
      doc: (id: string) => ({
        id,
        get: mocks.docGet,
        update: mocks.update,
        set: mocks.set,
      }),
    }),
    doc: (path: string) => ({ id: path, set: mocks.set }),
    batch: () => ({
      update: mocks.update,
      set: mocks.set,
      commit: mocks.commit,
    }),
  },
}));

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    serverTimestamp: () => "__TS__",
    increment: (value: number) => `__INC_${value}__`,
  },
}));

import {
  mergeEvents,
  resolveTracking,
  MAX_STORED_EVENTS,
  TRACKING_CACHE_TTL_MS,
  TRACKING_LOOKUP_CACHE_TTL_MS,
  TRACKING_LOOKUP_TTL_JITTER,
  clearTrackingLookupCacheForTests,
  type PublicTrackingEvent,
} from "./trackingSync";
import type { TrackingProvider } from "@/features/shipments/carriers";
import { CarrierRequestError } from "@/features/shipments/carriers";

const NOW = new Date("2026-06-01T12:00:00Z").getTime();
const now = () => NOW;

const event = (code: string, hoursAgo: number, location?: string) => ({
  code,
  description: `${code} happened`,
  occurredAt: new Date(NOW - hoursAgo * 3600_000).toISOString(),
  ...(location ? { location } : {}),
});

function provider(overrides: Partial<TrackingProvider> = {}): TrackingProvider {
  return {
    id: "placeholder",
    placeholder: true,
    fetchTracking: vi
      .fn()
      .mockResolvedValue({ carrierStatus: "in_transit", events: [] }),
    ...overrides,
  };
}

function found(data: Record<string, unknown>, id = "req-1") {
  mocks.whereGet.mockResolvedValue({
    empty: false,
    docs: [{ id, data: () => data }],
  });
}

const shipped = (overrides: Record<string, unknown> = {}) => ({
  status: "shipped",
  createdAt: new Date(NOW - 5 * 86_400_000).toISOString(),
  statusHistory: { shipped: new Date(NOW - 4 * 86_400_000).toISOString() },
  tracking: {
    internalTrackingId: "SHP-2026-000001",
    carrier: "India Post",
    trackingNumber: "EE123456789IN",
    lastSyncedAt: new Date(NOW - 60_000).toISOString(),
    events: [event("SHIPPED", 20, "Mumbai")],
  },
  ...overrides,
});

beforeEach(() => {
  // The lookup cache is process-wide, so one case must not serve another's doc.
  clearTrackingLookupCacheForTests();
  mocks.whereGet.mockReset();
  mocks.docGet.mockReset().mockResolvedValue({ exists: false });
  mocks.update.mockReset().mockResolvedValue(undefined);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

describe("resolveTracking", () => {
  it("returns null for an unknown tracking id", async () => {
    mocks.whereGet.mockResolvedValue({ empty: true, docs: [] });

    await expect(resolveTracking("SHP-NOPE", { now })).resolves.toBeNull();
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("still resolves links minted before the proxy existed", async () => {
    mocks.whereGet.mockResolvedValue({ empty: true, docs: [] });
    mocks.docGet.mockResolvedValue({
      exists: true,
      id: "SHP-LEGACY-1",
      data: () => ({
        status: "packed",
        tracking: { lastSyncedAt: new Date(NOW).toISOString() },
      }),
    });

    const result = await resolveTracking("SHP-LEGACY-1", { now });

    expect(result?.trackingId).toBe("SHP-LEGACY-1");
    expect(result?.source).toBe("cache");
  });

  it("serves a fresh cache without touching the carrier", async () => {
    found(shipped());
    const feed = provider();

    const result = await resolveTracking("SHP-2026-000001", {
      provider: feed,
      now,
    });

    expect(feed.fetchTracking).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      source: "cache",
      syncPaused: false,
      trackingId: "SHP-2026-000001",
      carrier: "India Post",
    });
    expect(result?.events).toHaveLength(1);
  });

  it("projects only the public stage timestamps out of statusHistory", async () => {
    // The request document's history also records quote, payment, refund and
    // warehouse transitions. They are not the parcel's public timeline, and
    // the tracking endpoint used to return the whole object.
    found(
      shipped({
        statusHistory: {
          quote_accepted: "2026-04-20T00:00:00.000Z",
          shipped: "2026-05-01T00:00:00.000Z",
          out_for_delivery: "2026-05-03T00:00:00.000Z",
          delivered: "2026-05-04T00:00:00.000Z",
          refund_requested: "2026-05-02T00:00:00.000Z",
          internalNote: "secret",
        },
      })
    );

    const result = await resolveTracking("SHP-2026-000001", {
      provider: provider(),
      now,
    });

    expect(result?.statusHistory).toEqual({
      shipped: "2026-05-01T00:00:00.000Z",
      out_for_delivery: "2026-05-03T00:00:00.000Z",
      delivered: "2026-05-04T00:00:00.000Z",
    });
  });

  it("never polls a delivered shipment again", async () => {
    found(
      shipped({
        tracking: {
          internalTrackingId: "SHP-2026-000001",
          trackingNumber: "EE123456789IN",
          syncPaused: true,
          deliveredAt: new Date(NOW - 86_400_000).toISOString(),
        },
      })
    );

    const feed = provider();
    const result = await resolveTracking("SHP-2026-000001", {
      provider: feed,
      now,
    });

    expect(feed.fetchTracking).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      syncPaused: true,
      syncPauseReason: "delivered",
      source: "cache",
    });
  });

  it("never polls a request that is already closed", async () => {
    found({ status: "rejected" });
    const feed = provider();

    const result = await resolveTracking("SHP-2026-000001", {
      provider: feed,
      now,
    });

    expect(feed.fetchTracking).not.toHaveBeenCalled();
    expect(result?.syncPauseReason).toBe("terminal_status");
  });

  it("does not poll before a carrier number exists", async () => {
    found({
      status: "packed",
      tracking: { internalTrackingId: "SHP-2026-000001" },
    });
    const feed = provider();

    const result = await resolveTracking("SHP-2026-000001", {
      provider: feed,
      now,
    });

    expect(feed.fetchTracking).not.toHaveBeenCalled();
    expect(result).toMatchObject({
      syncPaused: true,
      syncPauseReason: "no_carrier_number",
    });
    expect(result?.notice).toMatch(/handed over/i);
  });

  it("still returns the scans it already has while it waits for a carrier number", async () => {
    /*
     * Pausing the poll must not blank the page: a parcel re-booked under a new
     * consignment keeps the history it was already given. The notice explains the pause;
     * the events stay so the customer is not shown an empty timeline that looks like
     * lost data.
     */
    found({
      status: "shipped",
      tracking: {
        internalTrackingId: "SHP-2026-000001",
        // No trackingNumber anywhere.
        events: [
          event("SHIPPED", 20, "Mumbai"),
          event("IN_TRANSIT", 4, "Pune"),
        ],
      },
    });

    const result = await resolveTracking("SHP-2026-000001", {
      provider: provider(),
      now,
    });

    expect(result?.events).toHaveLength(2);
    expect(result?.events.map((e) => e.code)).toEqual([
      "IN_TRANSIT",
      "SHIPPED",
    ]);
    expect(result?.syncPauseReason).toBe("no_carrier_number");
    expect(result?.notice).toBe(
      "Carrier tracking will appear once the parcel is handed over."
    );
  });

  it("reads the carrier number from the parent document when tracking has none", async () => {
    // Parcels created before the tracking sub-object existed carry the number at the
    // top level; that must still count, or every one of them pauses forever.
    found({
      status: "shipped",
      trackingNumber: "EE123456789IN",
      tracking: { internalTrackingId: "SHP-2026-000001" },
    });
    const feed = provider({
      fetchTracking: vi.fn().mockResolvedValue({
        carrierStatus: "in_transit",
        events: [event("IN_TRANSIT", 1)],
      }),
    });

    const result = await resolveTracking("SHP-2026-000001", {
      provider: feed,
      now,
    });

    expect(feed.fetchTracking).toHaveBeenCalledWith("EE123456789IN");
    expect(result?.syncPauseReason).toBeNull();
  });

  it("does not write a synthetic snapshot, and does not advance the request", async () => {
    // The scans are invented: storing them puts fiction in the customer's
    // timeline for good, and once CEPT credentials arrive the merge would keep
    // them beside real scans. A synthetic status must not close the last leg
    // either - that write moves the status machine.
    found(
      shipped({
        status: "out_for_delivery",
        tracking: {
          internalTrackingId: "SHP-2026-000001",
          trackingNumber: "EE123456789IN",
          lastSyncedAt: new Date(NOW - TRACKING_CACHE_TTL_MS - 1).toISOString(),
        },
      })
    );

    const feed = provider({
      fetchTracking: vi.fn().mockResolvedValue({
        carrierStatus: "item_delivered",
        events: [event("ITEM_DELIVERED", 1)],
      }),
    });

    const result = await resolveTracking("SHP-2026-000001", {
      provider: feed,
      now,
    });

    expect(mocks.update).not.toHaveBeenCalled();
    expect(result).toMatchObject({ source: "placeholder", syncPaused: false });
    expect(result?.notice).toMatch(/not connected yet/i);
  });

  it("shows the history already recorded instead of synthetic scans", async () => {
    found(
      shipped({
        tracking: {
          internalTrackingId: "SHP-2026-000001",
          trackingNumber: "EE123456789IN",
          lastSyncedAt: new Date(NOW - TRACKING_CACHE_TTL_MS - 1).toISOString(),
          events: [event("SHIPPED", 20, "Mumbai")],
        },
      })
    );

    const feed = provider({
      fetchTracking: vi.fn().mockResolvedValue({
        carrierStatus: "in_transit",
        events: [event("SYNTHETIC_CUSTOMS", 2)],
      }),
    });

    const result = await resolveTracking("SHP-2026-000001", {
      provider: feed,
      now,
    });

    expect(result?.events.map((entry) => entry.code)).toEqual(["SHIPPED"]);
    expect(result?.notice).toMatch(/last status we recorded/i);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("syncs a stale cache and stores the merged history", async () => {
    found(
      shipped({
        tracking: {
          internalTrackingId: "SHP-2026-000001",
          trackingNumber: "EE123456789IN",
          lastSyncedAt: new Date(NOW - TRACKING_CACHE_TTL_MS - 1).toISOString(),
          events: [event("SHIPPED", 20, "Mumbai")],
        },
      })
    );

    const feed = provider({
      placeholder: false,
      id: "indiapost",
      fetchTracking: vi.fn().mockResolvedValue({
        carrierStatus: "in_transit",
        events: [
          event("IN_TRANSIT", 2, "Chennai"),
          event("SHIPPED", 20, "Mumbai"),
        ],
        estimatedDelivery: "2026-06-08",
      }),
    });

    const result = await resolveTracking("SHP-2026-000001", {
      provider: feed,
      now,
    });

    expect(feed.fetchTracking).toHaveBeenCalledWith("EE123456789IN");

    const update = mocks.update.mock.calls[0][1];
    expect(update["tracking.carrierStatus"]).toBe("in_transit");
    expect(update["tracking.lastSyncedAt"]).toBe("__TS__");
    expect(update["tracking.estimatedDelivery"]).toBe("2026-06-08");
    expect(update["tracking.events"]).toHaveLength(2);

    expect(result).toMatchObject({ source: "carrier", syncPaused: false });
    expect(result?.events[0].code).toBe("IN_TRANSIT");
  });

  it("closes the last leg when the carrier reports delivery", async () => {
    found(
      shipped({
        status: "out_for_delivery",
        tracking: {
          internalTrackingId: "SHP-2026-000001",
          trackingNumber: "EE123456789IN",
          lastSyncedAt: new Date(NOW - TRACKING_CACHE_TTL_MS - 1).toISOString(),
        },
      })
    );

    const feed = provider({
      placeholder: false,
      id: "indiapost",
      fetchTracking: vi.fn().mockResolvedValue({
        carrierStatus: "item_delivered",
        events: [event("ITEM_DELIVERED", 1, "Bengaluru")],
      }),
    });

    const result = await resolveTracking("SHP-2026-000001", {
      provider: feed,
      now,
    });

    const update = mocks.update.mock.calls[0][1];
    expect(update["tracking.syncPaused"]).toBe(true);
    expect(update["tracking.deliveredAt"]).toBe("__TS__");
    expect(update.status).toBe("delivered");
    expect(update["statusHistory.delivered"]).toBe("__TS__");

    expect(result).toMatchObject({
      status: "delivered",
      syncPaused: true,
      syncPauseReason: "delivered",
      source: "carrier",
    });
  });

  it("keeps the admin status when delivery arrives on an earlier leg", async () => {
    found(
      shipped({
        tracking: {
          internalTrackingId: "SHP-2026-000001",
          trackingNumber: "EE123456789IN",
          lastSyncedAt: new Date(NOW - TRACKING_CACHE_TTL_MS - 1).toISOString(),
        },
      })
    );

    const feed = provider({
      placeholder: false,
      id: "indiapost",
      fetchTracking: vi.fn().mockResolvedValue({
        carrierStatus: "delivered",
        events: [event("ITEM_DELIVERED", 1)],
      }),
    });

    await resolveTracking("SHP-2026-000001", { provider: feed, now });

    const update = mocks.update.mock.calls[0][1];
    expect(update.status).toBeUndefined();
    expect(update["tracking.syncPaused"]).toBe(true);
  });

  it("falls back to the cached answer when the carrier fails", async () => {
    found(
      shipped({
        tracking: {
          internalTrackingId: "SHP-2026-000001",
          trackingNumber: "EE123456789IN",
          lastSyncedAt: new Date(NOW - TRACKING_CACHE_TTL_MS - 1).toISOString(),
          events: [event("SHIPPED", 20)],
        },
      })
    );

    const feed = provider({
      fetchTracking: vi
        .fn()
        .mockRejectedValue(new CarrierRequestError("India Post", "down", 503)),
    });

    const result = await resolveTracking("SHP-2026-000001", {
      provider: feed,
      now,
    });

    expect(result?.source).toBe("cache");
    expect(result?.notice).toMatch(/temporarily unavailable/i);
    expect(mocks.update).not.toHaveBeenCalled();
  });

  it("surfaces a carrier failure when there is nothing cached", async () => {
    found(
      shipped({
        tracking: {
          internalTrackingId: "SHP-2026-000001",
          trackingNumber: "EE123456789IN",
          lastSyncedAt: new Date(NOW - TRACKING_CACHE_TTL_MS - 1).toISOString(),
        },
      })
    );

    const feed = provider({
      fetchTracking: vi
        .fn()
        .mockRejectedValue(new CarrierRequestError("India Post", "down")),
    });

    await expect(
      resolveTracking("SHP-2026-000001", { provider: feed, now })
    ).rejects.toBeInstanceOf(CarrierRequestError);
  });

  it("ignores unusable stored events", async () => {
    found(
      shipped({
        tracking: {
          internalTrackingId: "SHP-2026-000001",
          lastSyncedAt: new Date(NOW).toISOString(),
          events: [
            {
              code: "OK",
              description: "fine",
              occurredAt: new Date(NOW).toISOString(),
            },
            { description: "no code" },
            null,
          ],
        },
      })
    );

    const result = await resolveTracking("SHP-2026-000001", {
      provider: provider(),
      now,
    });

    expect(result?.events).toHaveLength(1);
  });
});

describe("mergeEvents", () => {
  const stored: PublicTrackingEvent[] = [
    { code: "A", description: "a", occurredAt: "2026-01-01T00:00:00.000Z" },
  ];

  it("dedupes and sorts newest first", () => {
    const merged = mergeEvents(stored, [
      { code: "A", description: "a", occurredAt: "2026-01-01T00:00:00.000Z" },
      { code: "B", description: "b", occurredAt: "2026-01-02T00:00:00.000Z" },
    ]);

    expect(merged.map((item) => item.code)).toEqual(["B", "A"]);
  });

  it("treats a missing stored history as empty", () => {
    const merged = mergeEvents(undefined, [
      { code: "A", description: "a", occurredAt: "2026-01-01T00:00:00.000Z" },
    ]);

    expect(merged.map((item) => item.code)).toEqual(["A"]);
  });

  it("caps the stored history", () => {
    const many = Array.from({ length: 50 }, (_, index) => ({
      code: `E${index}`,
      description: "x",
      occurredAt: new Date(NOW - index * 1000).toISOString(),
    }));

    expect(mergeEvents([], many)).toHaveLength(MAX_STORED_EVENTS);
  });
});

describe("forced refresh (admin)", () => {
  const paused = (overrides: Record<string, unknown> = {}) => ({
    status: "delivered",
    tracking: {
      internalTrackingId: "SHP-2026-000001",
      trackingNumber: "EE123456789IN",
      syncPaused: true,
      deliveredAt: new Date(NOW - 86_400_000).toISOString(),
      lastSyncedAt: new Date(NOW - 60_000).toISOString(),
      events: [event("ITEM_DELIVERED", 24)],
    },
    ...overrides,
  });

  it("pulls the carrier even when polling is paused as delivered", async () => {
    found(paused());

    const feed = provider({
      placeholder: false,
      id: "indiapost",
      fetchTracking: vi.fn().mockResolvedValue({
        carrierStatus: "item_delivered",
        events: [event("ITEM_DELIVERED", 24), event("DELIVERY_UPDATED", 1)],
      }),
    });

    const result = await resolveTracking("SHP-2026-000001", {
      provider: feed,
      now,
      force: true,
    });

    expect(feed.fetchTracking).toHaveBeenCalledWith("EE123456789IN");
    expect(result?.events).toHaveLength(2);
    expect(result?.syncPaused).toBe(true);
    expect(mocks.update).toHaveBeenCalledTimes(1);
  });

  it("reopens polling when the carrier no longer reports delivery", async () => {
    found(
      paused({
        status: "shipped",
        tracking: {
          internalTrackingId: "SHP-2026-000001",
          trackingNumber: "EE123456789IN",
          syncPaused: true,
          deliveredAt: new Date(NOW - 86_400_000).toISOString(),
        },
      })
    );

    const feed = provider({
      placeholder: false,
      id: "indiapost",
      fetchTracking: vi.fn().mockResolvedValue({
        carrierStatus: "in_transit",
        events: [event("IN_TRANSIT", 2)],
      }),
    });

    const result = await resolveTracking("SHP-2026-000001", {
      provider: feed,
      now,
      force: true,
    });

    expect(mocks.update.mock.calls[0][1]["tracking.syncPaused"]).toBe(false);
    expect(result?.syncPaused).toBe(false);
    expect(result?.syncPauseReason).toBeNull();
  });

  it("does not pull a closed request back into the pipeline", async () => {
    found(paused({ status: "refunded" }));

    const feed = provider({
      placeholder: false,
      id: "indiapost",
      fetchTracking: vi.fn().mockResolvedValue({
        carrierStatus: "item_delivered",
        events: [event("ITEM_DELIVERED", 24)],
      }),
    });

    const result = await resolveTracking("SHP-2026-000001", {
      provider: feed,
      now,
      force: true,
    });

    expect(mocks.update.mock.calls[0][1].status).toBeUndefined();
    expect(result?.status).toBe("refunded");
    expect(result?.syncPaused).toBe(true);
  });
});

describe("tracking lookup cache", () => {
  it("serves a second poll from memory instead of re-reading the request", async () => {
    found(shipped());
    const p = provider();

    await resolveTracking("SHP-2026-000001", { provider: p, now });
    await resolveTracking("SHP-2026-000001", { provider: p, now });

    expect(mocks.whereGet).toHaveBeenCalledTimes(1);
  });

  it("re-reads once the entry is older than the TTL", async () => {
    found(shipped());
    const p = provider();

    await resolveTracking("SHP-2026-000001", { provider: p, now });

    // The cache is aged by wall-clock time, not by the `now` the caller passes
    // into the projection, so the test advances Date.now.
    const clock = vi
      .spyOn(Date, "now")
      // Past the longest possible TTL: an entry may live up to +20% with
      // jitter, so advancing exactly the TTL is no longer an expiry.
      .mockReturnValue(
        Date.now() +
          TRACKING_LOOKUP_CACHE_TTL_MS * (1 + TRACKING_LOOKUP_TTL_JITTER) +
          1
      );

    try {
      await resolveTracking("SHP-2026-000001", { provider: p, now });
    } finally {
      clock.mockRestore();
    }

    expect(mocks.whereGet).toHaveBeenCalledTimes(2);
  });

  it("never caches a miss, so a brand-new shipment resolves immediately", async () => {
    mocks.whereGet.mockResolvedValue({ empty: true, docs: [] });
    const p = provider();

    await expect(
      resolveTracking("SHP-NEW", { provider: p, now })
    ).resolves.toBeNull();

    found(shipped());

    await expect(
      resolveTracking("SHP-NEW", { provider: p, now })
    ).resolves.toMatchObject({ trackingId: "SHP-2026-000001" });
  });

  it("bypasses the cache when force asks for the source of truth", async () => {
    found(shipped());
    const p = provider();

    await resolveTracking("SHP-2026-000001", { provider: p, now });
    await resolveTracking("SHP-2026-000001", { provider: p, now, force: true });

    expect(mocks.whereGet).toHaveBeenCalledTimes(2);
  });
});
