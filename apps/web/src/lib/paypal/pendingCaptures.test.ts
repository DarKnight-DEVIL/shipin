/**
 * The queue's whole value is its age and its resolution, so these tests pin
 * exactly those two properties: a re-delivered PENDING cannot reset the clock
 * (or the reconciler would never flag an abandoned capture), and only the first
 * final answer may resolve a row (a later REFUNDED must not rewrite a settled
 * COMPLETED).
 */

import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  docs: {} as Record<string, Record<string, unknown>>,
  reads: [] as string[],
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: (name: string) => ({
      doc: (id: string) => {
        const path = `${name}/${id}`;
        return { id, path };
      },
    }),
    runTransaction: async (
      handler: (tx: {
        get: (ref: { path: string }) => Promise<{
          exists: boolean;
          data: () => Record<string, unknown> | undefined;
        }>;
        set: (
          ref: { path: string },
          value: Record<string, unknown>,
          options?: { merge?: boolean }
        ) => void;
      }) => Promise<unknown>
    ) =>
      handler({
        get: async (ref) => {
          h.reads.push(ref.path);
          const data = h.docs[ref.path];
          return { exists: data !== undefined, data: () => data };
        },
        set: (ref, value, options) => {
          h.docs[ref.path] = options?.merge
            ? { ...(h.docs[ref.path] ?? {}), ...value }
            : value;
        },
      }),
  },
}));

vi.mock("firebase-admin/firestore", () => ({
  FieldValue: { serverTimestamp: () => "__SERVER_TS__" },
}));

import { recordPendingCapture, resolvePendingCapture } from "./pendingCaptures";

const CAPTURE = "CAPTURE-P1";
const PATH = `paypalPendingCaptures/${CAPTURE}`;

const input = {
  captureId: CAPTURE,
  orderId: "ORDER-1",
  requestId: "req-1",
  amount: 104.92,
  currency: "USD",
};

beforeEach(() => {
  for (const key of Object.keys(h.docs)) delete h.docs[key];
  h.reads = [];
});

describe("recordPendingCapture", () => {
  it("queues the capture with its order, request and first-seen timestamp", async () => {
    await recordPendingCapture(input);

    expect(h.docs[PATH]).toEqual({
      captureId: CAPTURE,
      orderId: "ORDER-1",
      requestId: "req-1",
      amount: 104.92,
      currency: "USD",
      status: "pending",
      receivedAt: "__SERVER_TS__",
    });
  });

  it("leaves an already-queued capture untouched, so a retry cannot reset its age", async () => {
    h.docs[PATH] = {
      status: "pending",
      receivedAt: "FIRST-SEEN",
      orderId: "ORDER-1",
      requestId: "req-1",
    };

    await recordPendingCapture({ ...input, orderId: "ORDER-2" });

    expect(h.docs[PATH]).toEqual({
      status: "pending",
      receivedAt: "FIRST-SEEN",
      orderId: "ORDER-1",
      requestId: "req-1",
    });
  });

  it("does not resurrect a row that already reached a final answer", async () => {
    h.docs[PATH] = { status: "completed", resolvedAt: "earlier" };

    await recordPendingCapture(input);

    expect(h.docs[PATH]).toEqual({
      status: "completed",
      resolvedAt: "earlier",
    });
  });
});

describe("resolvePendingCapture", () => {
  it("marks the queued capture with the final status", async () => {
    h.docs[PATH] = {
      status: "pending",
      receivedAt: "FIRST-SEEN",
      orderId: "ORDER-1",
    };

    await resolvePendingCapture(CAPTURE, "completed");

    expect(h.docs[PATH]).toEqual({
      status: "completed",
      receivedAt: "FIRST-SEEN",
      orderId: "ORDER-1",
      resolvedAt: "__SERVER_TS__",
    });
  });

  it("keeps the first final answer when a later delivery disagrees", async () => {
    h.docs[PATH] = { status: "completed", resolvedAt: "first" };

    await resolvePendingCapture(CAPTURE, "denied");

    expect(h.docs[PATH]).toEqual({ status: "completed", resolvedAt: "first" });
  });

  it("is a no-op for a capture that never went through PENDING", async () => {
    await expect(
      resolvePendingCapture("CAPTURE-NEVER-PENDING", "completed")
    ).resolves.toBeUndefined();

    expect(
      h.docs["paypalPendingCaptures/CAPTURE-NEVER-PENDING"]
    ).toBeUndefined();
  });

  it("is a no-op for an empty capture id", async () => {
    await resolvePendingCapture("", "completed");

    expect(h.reads).toEqual([]);
  });
});
