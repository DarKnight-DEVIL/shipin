/**
 * The notification outbox.
 *
 * What it has to prove, and why each part matters:
 *
 *  - the row is written with the caller's transaction, so a settlement and its
 *    notification cannot commit independently of each other;
 *  - a send that succeeds clears the row, and a send that fails leaves it with a
 *    later `nextAttemptAt` — the difference between "retried" and "lost";
 *  - delivery never throws, because the money is already committed by the time
 *    it runs and a throw would turn a settled payment into a webhook 500;
 *  - the drain reads only what is due, oldest first, bounded.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import type { Transaction } from "firebase-admin/firestore";

const mocks = vi.hoisted(() => ({
  sendNotification: vi.fn(),
  captureServerError: vi.fn(),
  store: new Map<string, Record<string, unknown>>(),
  due: [] as string[],
  failGet: new Set<string>(),
  failUpdate: new Set<string>(),
  failDelete: new Set<string>(),
  failSet: new Set<string>(),
  query: {
    where: [] as Array<[string, string, unknown]>,
    orderBy: [] as Array<[string, string]>,
    limit: [] as number[],
  },
}));

vi.mock("@/features/notifications/services/notificationService", () => ({
  sendNotification: mocks.sendNotification,
}));

vi.mock("@/lib/errorTracking", () => ({
  captureServerError: mocks.captureServerError,
}));

vi.mock("@/lib/firebaseAdmin", () => {
  const ref = (path: string) => ({
    path,
    id: path.split("/").pop(),
    get: async () => {
      if (mocks.failGet.has(path)) throw new Error("read unavailable");
      return {
        exists: mocks.store.has(path),
        data: () => mocks.store.get(path),
      };
    },
    delete: async () => {
      if (mocks.failDelete.has(path)) throw new Error("delete unavailable");
      mocks.store.delete(path);
    },
    set: async (data: Record<string, unknown>) => {
      if (mocks.failSet.has(path)) throw new Error("set unavailable");
      mocks.store.set(path, data);
    },
    update: async (patch: Record<string, unknown>) => {
      if (mocks.failUpdate.has(path)) throw new Error("update unavailable");
      mocks.store.set(path, { ...(mocks.store.get(path) ?? {}), ...patch });
    },
  });

  const query = {
    where: (field: string, op: string, value: unknown) => {
      mocks.query.where.push([field, op, value]);
      return query;
    },
    orderBy: (field: string, direction: string) => {
      mocks.query.orderBy.push([field, direction]);
      return query;
    },
    limit: (size: number) => {
      mocks.query.limit.push(size);
      return query;
    },
    get: async () => {
      const docs = mocks.due.map((id) => ({
        id,
        ref: ref(`notificationOutbox/${id}`),
      }));
      return { docs, size: docs.length };
    },
  };

  return {
    adminDb: {
      collection: (name: string) => ({
        ...query,
        doc: (id: string) => ref(`${name}/${id}`),
      }),
    },
  };
});

import { adminDb } from "@/lib/firebaseAdmin";

import {
  deliverNotificationOutboxEntry,
  drainNotificationOutbox,
  enqueueNotification,
  NOTIFICATION_OUTBOX_COLLECTION,
  NOTIFICATION_OUTBOX_DEAD_COLLECTION,
  OUTBOX_MAX_ATTEMPTS,
  OUTBOX_DRAIN_BUDGET_MS,
  OUTBOX_DRAIN_CEILING_MS,
  OUTBOX_DRAIN_LIMIT,
  OUTBOX_SEND_ALLOWANCE_MS,
  paymentReceivedOutboxId,
} from "./outbox";

const PAYMENT_NOTIFICATION = {
  type: "payment_received",
  userId: "user-1",
  requestId: "req-1",
  customerName: "Ada",
  title: "Payment received",
  message: "A payment has been received",
  timestamp: "2026-01-01T00:00:00.000Z",
  category: "payment" as const,
  channels: { inApp: true, email: true, whatsapp: true },
};

const NOW = 1_700_000_000_000;

const seed = (id: string, entry: Record<string, unknown>) => {
  mocks.store.set(`${NOTIFICATION_OUTBOX_COLLECTION}/${id}`, entry);
};

/**
 * A real reference from the fake Firestore, so the delivery path exercises the
 * same `get`/`update`/`delete` calls production makes.
 */
const ref = (id: string) =>
  adminDb.collection(NOTIFICATION_OUTBOX_COLLECTION).doc(id);

beforeEach(() => {
  mocks.sendNotification.mockReset().mockResolvedValue(undefined);
  mocks.captureServerError.mockReset();
  mocks.store.clear();
  mocks.due = [];
  mocks.failGet.clear();
  mocks.failUpdate.clear();
  mocks.failDelete.clear();
  mocks.failSet.clear();
  mocks.query.where = [];
  mocks.query.orderBy = [];
  mocks.query.limit = [];
});

describe("enqueueNotification", () => {
  it("writes the row through the caller's transaction, due immediately", () => {
    const writes: Array<[unknown, Record<string, unknown>]> = [];
    const transaction = {
      set: (target: unknown, data: Record<string, unknown>) => {
        writes.push([target, data]);
      },
    } as unknown as Transaction;

    enqueueNotification(transaction, ref("x"), PAYMENT_NOTIFICATION, NOW);

    expect(writes).toHaveLength(1);
    // The reference is the one passed in; compare its path, not the object.
    expect((writes[0]?.[0] as { path: string }).path).toBe(
      `${NOTIFICATION_OUTBOX_COLLECTION}/x`
    );
    expect(writes[0]?.[1]).toEqual({
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW,
    });
  });
});

describe("paymentReceivedOutboxId", () => {
  it("is derived from the capture, so a replay queues the same row", () => {
    expect(paymentReceivedOutboxId("CAPTURE-1")).toBe(
      paymentReceivedOutboxId("CAPTURE-1")
    );
    expect(paymentReceivedOutboxId("CAPTURE-1")).not.toBe(
      paymentReceivedOutboxId("CAPTURE-2")
    );
  });
});

describe("deliverNotificationOutboxEntry", () => {
  it("sends the stored notification and deletes the row", async () => {
    seed("a", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW,
    });

    await expect(deliverNotificationOutboxEntry(ref("a"), NOW)).resolves.toBe(
      "sent"
    );

    expect(mocks.sendNotification).toHaveBeenCalledWith(PAYMENT_NOTIFICATION);
    expect(mocks.store.has(`${NOTIFICATION_OUTBOX_COLLECTION}/a`)).toBe(false);
  });

  it("keeps the row, with a backoff, when the send fails", async () => {
    seed("a", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW,
    });
    mocks.sendNotification.mockRejectedValue(new Error("mail down"));

    await expect(deliverNotificationOutboxEntry(ref("a"), NOW)).resolves.toBe(
      "failed"
    );

    expect(mocks.store.get(`${NOTIFICATION_OUTBOX_COLLECTION}/a`)).toEqual({
      notification: PAYMENT_NOTIFICATION,
      attempts: 1,
      nextAttemptAt: NOW + 60_000,
      lastError: "mail down",
    });
  });

  it("doubles the wait on a second failure", async () => {
    seed("a", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 1,
      nextAttemptAt: NOW,
    });
    mocks.sendNotification.mockRejectedValue(new Error("still down"));

    await deliverNotificationOutboxEntry(ref("a"), NOW);

    expect(
      mocks.store.get(`${NOTIFICATION_OUTBOX_COLLECTION}/a`)
    ).toMatchObject({ attempts: 2, nextAttemptAt: NOW + 120_000 });
  });

  it("caps the backoff at an hour", async () => {
    // Seven attempts is past the point where the doubling schedule reaches the
    // hourly ceiling; ten would now dead-letter instead of backing off.
    seed("a", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 6,
      nextAttemptAt: NOW,
    });
    mocks.sendNotification.mockRejectedValue(new Error("still down"));

    await deliverNotificationOutboxEntry(ref("a"), NOW);

    expect(
      mocks.store.get(`${NOTIFICATION_OUTBOX_COLLECTION}/a`)
    ).toMatchObject({ attempts: 7, nextAttemptAt: NOW + 60 * 60_000 });
  });

  it("does not send an entry that is already gone", async () => {
    await expect(
      deliverNotificationOutboxEntry(ref("gone"), NOW)
    ).resolves.toBe("missing");

    expect(mocks.sendNotification).not.toHaveBeenCalled();
  });

  it("leaves the row untouched when it cannot be read", async () => {
    seed("a", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW,
    });
    mocks.failGet.add(`${NOTIFICATION_OUTBOX_COLLECTION}/a`);

    await expect(deliverNotificationOutboxEntry(ref("a"), NOW)).resolves.toBe(
      "failed"
    );

    // Nothing was sent, so the row must stay due for the next run.
    expect(
      mocks.store.get(`${NOTIFICATION_OUTBOX_COLLECTION}/a`)
    ).toMatchObject({ attempts: 0, nextAttemptAt: NOW });
    expect(mocks.sendNotification).not.toHaveBeenCalled();
  });

  it("still resolves when the failure itself cannot be recorded", async () => {
    seed("a", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW,
    });
    mocks.sendNotification.mockRejectedValue(new Error("mail down"));
    mocks.failUpdate.add(`${NOTIFICATION_OUTBOX_COLLECTION}/a`);

    await expect(deliverNotificationOutboxEntry(ref("a"), NOW)).resolves.toBe(
      "failed"
    );
  });

  it("reports success when the row cannot be deleted after a send", async () => {
    seed("a", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW,
    });
    mocks.failDelete.add(`${NOTIFICATION_OUTBOX_COLLECTION}/a`);

    // The notification is out; a failed delete risks a duplicate on the next
    // run, which is logged rather than reported as a failed delivery.
    await expect(deliverNotificationOutboxEntry(ref("a"), NOW)).resolves.toBe(
      "sent"
    );
    expect(mocks.store.has(`${NOTIFICATION_OUTBOX_COLLECTION}/a`)).toBe(true);
  });
});

describe("drainNotificationOutbox", () => {
  it("reads only due entries, oldest first, bounded", async () => {
    mocks.due = ["a", "b"];
    seed("a", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW,
    });
    seed("b", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW,
    });

    await drainNotificationOutbox({ now: NOW });

    expect(mocks.query.where).toEqual([["nextAttemptAt", "<=", NOW]]);
    expect(mocks.query.orderBy).toEqual([["nextAttemptAt", "asc"]]);
    expect(mocks.query.limit).toEqual([OUTBOX_DRAIN_LIMIT]);
  });

  it("counts what it sent and what stayed queued", async () => {
    mocks.due = ["a", "b", "c"];
    seed("a", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW,
    });
    seed("b", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW,
    });
    seed("c", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW,
    });
    mocks.sendNotification
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error("mail down"))
      .mockResolvedValueOnce(undefined);

    await expect(drainNotificationOutbox({ now: NOW })).resolves.toEqual({
      scanned: 3,
      sent: 2,
      failed: 1,
      deadLettered: 0,
      skipped: 0,
    });

    // The failure keeps its row and the successes clear theirs.
    expect(mocks.store.has(`${NOTIFICATION_OUTBOX_COLLECTION}/a`)).toBe(false);
    expect(mocks.store.has(`${NOTIFICATION_OUTBOX_COLLECTION}/b`)).toBe(true);
    expect(mocks.store.has(`${NOTIFICATION_OUTBOX_COLLECTION}/c`)).toBe(false);
  });

  it("stops starting sends once the budget is spent", async () => {
    mocks.due = ["a", "b", "c"];
    seed("a", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW,
    });
    seed("b", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW,
    });
    seed("c", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW,
    });

    let elapsed = 0;
    const clock = () => elapsed;
    // Each send takes just over half the drain budget, so two of them fit
    // inside it and the pre-send check stops the third from starting. Deriving
    // the send time from the budget (rather than a hard-coded 10s) keeps the
    // case honest when the budget changes — e.g. when a provider timeout is
    // added or dropped, as the old SMTP fallback used to be.
    mocks.sendNotification.mockImplementation(async () => {
      elapsed += OUTBOX_DRAIN_BUDGET_MS / 2 + 1;
    });

    await expect(drainNotificationOutbox({ now: NOW, clock })).resolves.toEqual(
      {
        scanned: 3,
        sent: 2,
        failed: 0,
        deadLettered: 0,
        skipped: 1,
      }
    );

    expect(mocks.sendNotification).toHaveBeenCalledTimes(2);
    // The untouched entry is still due, so the next run continues the queue.
    expect(mocks.store.has(`${NOTIFICATION_OUTBOX_COLLECTION}/c`)).toBe(true);
  });

  it("leaves a full send's worth of room inside the route ceiling", () => {
    // The route's maxDuration is 60s; a send that starts at the last permitted
    // moment must still fit, or the run is killed mid-send.
    expect(OUTBOX_DRAIN_BUDGET_MS + OUTBOX_SEND_ALLOWANCE_MS).toBe(
      OUTBOX_DRAIN_CEILING_MS
    );
    expect(OUTBOX_DRAIN_CEILING_MS).toBe(60_000);
  });

  it("honours a caller-supplied limit", async () => {
    await drainNotificationOutbox({ limit: 5, now: NOW });

    expect(mocks.query.limit).toEqual([5]);
  });
  it("dead-letters an entry once its retry budget is spent", async () => {
    // Ten failures across four and a half hours of backoff is every transient
    // outage a provider plausibly has; the eleventh is a poisoned payload.
    seed("poison", {
      notification: PAYMENT_NOTIFICATION,
      attempts: OUTBOX_MAX_ATTEMPTS - 1,
      nextAttemptAt: NOW - 1,
      lastError: "earlier failure",
    });
    mocks.sendNotification.mockRejectedValue(new Error("recipient rejected"));

    const outcome = await deliverNotificationOutboxEntry(ref("poison"), NOW);

    expect(outcome).toBe("dead-lettered");
    // Out of the retry path, payload kept for inspection or manual re-send.
    expect(mocks.store.has(`${NOTIFICATION_OUTBOX_COLLECTION}/poison`)).toBe(
      false
    );
    const dead = mocks.store.get(
      `${NOTIFICATION_OUTBOX_DEAD_COLLECTION}/poison`
    );
    expect(dead?.attempts).toBe(OUTBOX_MAX_ATTEMPTS);
    expect(dead?.lastError).toBe("recipient rejected");
    expect(dead?.notification).toEqual(PAYMENT_NOTIFICATION);
    expect(dead?.deadLetteredAt).toBeInstanceOf(Date);
    // One critical event, fingerprinted so a backlog is one incident.
    expect(mocks.captureServerError).toHaveBeenCalledTimes(1);
    const [, options] = mocks.captureServerError.mock.calls[0];
    expect(options.code).toBe("NOTIFICATION_DEAD_LETTER");
    expect(options.severity).toBe("critical");
  });

  it("does not dead-letter a first or early failure", async () => {
    seed("young", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW - 1,
    });
    mocks.sendNotification.mockRejectedValue(new Error("mail down"));

    const outcome = await deliverNotificationOutboxEntry(ref("young"), NOW);

    expect(outcome).toBe("failed");
    expect(
      mocks.store.has(`${NOTIFICATION_OUTBOX_DEAD_COLLECTION}/young`)
    ).toBe(false);
    expect(mocks.store.has(`${NOTIFICATION_OUTBOX_COLLECTION}/young`)).toBe(
      true
    );
    expect(mocks.captureServerError).not.toHaveBeenCalled();
  });

  it("keeps the entry live when the dead-letter write fails, so nothing is lost", async () => {
    seed("stuck", {
      notification: PAYMENT_NOTIFICATION,
      attempts: OUTBOX_MAX_ATTEMPTS - 1,
      nextAttemptAt: NOW - 1,
    });
    mocks.sendNotification.mockRejectedValue(new Error("mail down"));
    mocks.failSet.add(`${NOTIFICATION_OUTBOX_DEAD_COLLECTION}/stuck`);

    const outcome = await deliverNotificationOutboxEntry(ref("stuck"), NOW);

    expect(outcome).toBe("failed");
    // Still in the live queue: the next run retries it and dead-letters again.
    expect(mocks.store.has(`${NOTIFICATION_OUTBOX_COLLECTION}/stuck`)).toBe(
      true
    );
    expect(
      mocks.store.has(`${NOTIFICATION_OUTBOX_DEAD_COLLECTION}/stuck`)
    ).toBe(false);
  });

  it("counts dead-lettered entries in the drain summary", async () => {
    mocks.due = ["poison", "ok"];
    seed("poison", {
      notification: PAYMENT_NOTIFICATION,
      attempts: OUTBOX_MAX_ATTEMPTS - 1,
      nextAttemptAt: NOW - 1,
    });
    seed("ok", {
      notification: PAYMENT_NOTIFICATION,
      attempts: 0,
      nextAttemptAt: NOW - 1,
    });
    mocks.sendNotification
      .mockRejectedValueOnce(new Error("recipient rejected"))
      .mockResolvedValueOnce(undefined);

    const result = await drainNotificationOutbox({ now: NOW });

    expect(result.deadLettered).toBe(1);
    expect(result.sent).toBe(1);
    expect(result.failed).toBe(0);
  });
});
