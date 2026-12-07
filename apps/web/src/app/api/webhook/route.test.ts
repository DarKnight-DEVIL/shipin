import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  env: { PAYPAL_WEBHOOK_ID: "WH-1" as string | undefined },
  verifyPayPalWebhook: vi.fn(),
  recordRateLimit: vi.fn(),
  sendNotification: vi.fn(),
  captureServerError: vi.fn(),
  settleAdditionalItemPayment: vi.fn(),
  docs: {} as Record<string, Record<string, unknown> | undefined>,
  txOverrides: {} as Record<string, { exists: boolean; data?: () => unknown }>,
  txGet: vi.fn(),
  txUpdate: vi.fn(),
  txSet: vi.fn(),
  txDelete: vi.fn(),
  ops: [] as string[],
}));

vi.mock("@/config/env", () => ({ serverEnv: mocks.env }));

vi.mock("@/lib/errorTracking", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/errorTracking")>();
  return {
    ...actual,
    captureServerError: (...args: unknown[]) =>
      mocks.captureServerError(...args),
  };
});
vi.mock("@/lib/paypal", () => ({
  verifyPayPalWebhook: mocks.verifyPayPalWebhook,
}));
vi.mock("@/lib/paypal/settleAdditionalItemPayment", () => ({
  settleAdditionalItemPayment: mocks.settleAdditionalItemPayment,
}));
vi.mock("@/lib/rateLimiter", () => ({
  apiRateLimiter: { record: mocks.recordRateLimit },
  isRateLimited: (result: { ok: boolean }) => !result.ok,
  addRateLimitHeaders: (headers: Headers) => {
    headers.set("X-RateLimit-Limit", "30");
  },
}));
vi.mock("@/features/notifications/services/notificationService", () => ({
  sendNotification: mocks.sendNotification,
}));
vi.mock("firebase-admin/firestore", () => ({
  FieldValue: {
    serverTimestamp: () => "__SERVER_TS__",
    increment: (value: number) => ({ __increment: value }),
  },
}));
vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    /*
     * The settlement writes the analytics counters through `adminDb.doc(path)`.
     * The double has to answer that call, or the counter write throws inside the
     * payment transaction and every settlement assertion sees a 500 that no code
     * path produces. The reference is only handed to `transaction.set`, so it
     * needs no read/write behaviour of its own.
     */
    doc: (path: string) => ({
      path,
      id: path.split("/").at(-1),
      __kind: "counter",
    }),
    collection: (name: string) => ({
      doc: (id?: string) => {
        const path = `${name}/${id ?? "generated"}`;
        return {
          path,
          id: id ?? "generated",
          get: async () => {
            const data = mocks.docs[path];
            return { exists: data !== undefined, data: () => data };
          },
          set: async (data: Record<string, unknown>) => {
            mocks.docs[path] = data;
          },
          // The notification outbox delivers through the ordinary document
          // API, not a transaction: a send that fails records the attempt and a
          // send that succeeds deletes the row.
          update: async (data: Record<string, unknown>) => {
            mocks.docs[path] = { ...(mocks.docs[path] ?? {}), ...data };
          },
          delete: async () => {
            delete mocks.docs[path];
          },
        };
      },
    }),
    /*
     * Firestore serialises transactions on a document and retries the loser. The double
     * queues them, so a test that fires two deliveries at once sees what production
     * sees - the second one re-reads the marker instead of racing the first.
     */
    runTransaction: (handler: (tx: unknown) => Promise<unknown>) => {
      const run = transactionQueue.then(() =>
        handler({
          get: async (ref: { path: string }) => {
            mocks.ops.push(`read:${ref.path}`);
            mocks.txGet(ref);

            const override = mocks.txOverrides[ref.path];
            if (override) return override;

            const data = mocks.docs[ref.path];
            return { exists: data !== undefined, data: () => data };
          },
          /*
           * Transaction writes land in `mocks.docs` as a real transaction would. Without
           * this the claim written by one delivery is invisible to the next, and the
           * duplicate-detection tests would be asserting on a state that cannot exist.
           */
          update: (ref: { path: string }, data: Record<string, unknown>) => {
            mocks.ops.push(`write:${ref.path}`);
            mocks.txUpdate(ref, data);
            mocks.docs[ref.path] = { ...(mocks.docs[ref.path] ?? {}), ...data };
          },
          set: (ref: { path: string }, data: Record<string, unknown>) => {
            mocks.ops.push(`write:${ref.path}`);
            mocks.txSet(ref, data);
            mocks.docs[ref.path] = { ...(mocks.docs[ref.path] ?? {}), ...data };
          },
          delete: (ref: { path: string }) => {
            mocks.ops.push(`write:${ref.path}`);
            mocks.txDelete(ref);
            delete mocks.docs[ref.path];
          },
        })
      );

      transactionQueue = run.then(
        () => undefined,
        () => undefined
      );

      return run;
    },
  },
}));

import { POST } from "./route";

/**
 * Transactions are queued, not run in parallel: Firestore serialises on a document and
 * retries the loser, and a double that lets two transactions interleave would report a
 * race that the real database prevents.
 */
let transactionQueue: Promise<void> = Promise.resolve();

const captureEvent = (overrides: Record<string, unknown> = {}) => ({
  // PayPal always sends an id, and the endpoint now refuses an event without one.
  id: "EV-DEFAULT",
  event_type: "PAYMENT.CAPTURE.COMPLETED",
  resource: {
    id: "CAPTURE-1",
    amount: { value: "104.92", currency_code: "USD" },
    supplementary_data: { related_ids: { order_id: "ORDER-1" } },
    ...overrides,
  },
});

/**
 * Writes the settlement made, ignoring the event marker.
 *
 * Claiming the event is a write of its own, so a bare `not.toHaveBeenCalled()` on the
 * transaction spies now says nothing about whether money moved.
 */
const settlementWrites = (spy: { mock: { calls: unknown[][] } }) =>
  spy.mock.calls.filter(
    ([ref]) =>
      !String((ref as { path?: string }).path).startsWith(
        "paypalWebhookEvents/"
      )
  );

const PAYPAL_HEADERS = {
  "paypal-transmission-id": "tx-1",
  "paypal-transmission-sig": "sig",
  "paypal-transmission-time": "2026-01-01T00:00:00Z",
  "paypal-cert-url": "https://api.paypal.com/cert",
  "paypal-auth-algo": "SHA256withRSA",
};

const request = (
  body: unknown,
  headers: Record<string, string> = PAYPAL_HEADERS
) =>
  new NextRequest("http://localhost/api/webhook", {
    method: "POST",
    headers,
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

function seedOrder(overrides: Record<string, unknown> = {}) {
  mocks.docs["paypalPaymentOrders/ORDER-1"] = {
    status: "created",
    baseAmount: 100,
    totalRequired: 104.92,
    paypalAmount: 104.92,
    requestId: "req-1",
    userId: "user-1",
    walletApplied: 0,
    ...overrides,
  };
}

function seedRequest(overrides: Record<string, unknown> = {}) {
  mocks.docs["requests/req-1"] = {
    status: "awaiting_payment",
    userId: "user-1",
    customerName: "Ada",
    ...overrides,
  };
}

beforeEach(() => {
  mocks.env.PAYPAL_WEBHOOK_ID = "WH-1";
  mocks.docs = {};
  mocks.txOverrides = {};
  mocks.ops = [];
  mocks.verifyPayPalWebhook.mockReset().mockResolvedValue(true);
  mocks.recordRateLimit.mockReset().mockResolvedValue({
    ok: true,
    limit: 30,
    remaining: 29,
    reset: Date.now() + 60_000,
  });
  mocks.sendNotification.mockReset().mockResolvedValue(undefined);
  mocks.captureServerError.mockReset();
  mocks.settleAdditionalItemPayment.mockReset().mockResolvedValue({ ok: true });
  mocks.txGet.mockReset();
  mocks.txUpdate.mockReset();
  mocks.txSet.mockReset();
  mocks.txDelete.mockReset();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("POST /api/webhook", () => {
  it("refuses to run without a configured webhook id", async () => {
    mocks.env.PAYPAL_WEBHOOK_ID = "";
    vi.resetModules();
    const { POST: unconfigured } = await import("./route");

    const response = await unconfigured(request(captureEvent()));

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      code: "CONFIGURATION_ERROR",
    });
    expect(mocks.verifyPayPalWebhook).not.toHaveBeenCalled();
  });

  it("rejects an oversized body before reading it", async () => {
    // This route is excluded from the proxy matcher, so it enforces the same
    // 1 MB ceiling itself, before a byte is buffered for signature
    // verification. The header is set explicitly: a locally constructed
    // Request does not materialise content-length from its body.
    const response = await POST(
      new NextRequest("http://localhost/api/webhook", {
        method: "POST",
        headers: {
          ...PAYPAL_HEADERS,
          "content-length": String(1024 * 1024 + 1),
        },
      })
    );

    expect(response.status).toBe(413);
    await expect(response.json()).resolves.toMatchObject({
      code: "REQUEST_BODY_TOO_LARGE",
    });
    expect(mocks.verifyPayPalWebhook).not.toHaveBeenCalled();
  });

  it("rejects an invalid signature and counts it for the error watch", async () => {
    mocks.verifyPayPalWebhook.mockResolvedValue(false);

    const response = await POST(request(captureEvent()));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "INVALID_SIGNATURE",
    });
    expect(console.warn).toHaveBeenCalled();
    // One failure is logged; the threshold over these counts is what pages.
    expect(mocks.captureServerError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        code: "PAYPAL_WEBHOOK_INVALID_SIGNATURE",
        severity: "warning",
      })
    );
  });

  it("rejects a body that is not JSON", async () => {
    const response = await POST(request("{not json"));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "INVALID_JSON",
    });
    // Garbage is refused before the signature check: the real verification
    // helper cannot succeed on an unparseable body, so calling it would only
    // spend an OAuth token discovering that.
    expect(mocks.verifyPayPalWebhook).not.toHaveBeenCalled();
  });

  it("refuses a signed event that carries no id", async () => {
    const { id: _dropped, ...withoutId } = captureEvent();

    const response = await POST(request(withoutId));

    /*
     * Without an id there is nothing to deduplicate on, so the retry PayPal sends would
     * be processed as a brand new event. The capture handler happens to be idempotent,
     * but that is a property of one event type, not of the endpoint.
     */
    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "MISSING_EVENT_ID",
    });
    expect(mocks.sendNotification).not.toHaveBeenCalled();
    expect(Object.keys(mocks.docs)).toHaveLength(0);
  });

  it("refuses an event whose id is not a string", async () => {
    const response = await POST(request({ ...captureEvent(), id: 12345 }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "MISSING_EVENT_ID",
    });
  });

  it("refuses an id that Firestore cannot use as a document id", async () => {
    // A slash would throw inside the Firestore client, which reads as a 500 and makes
    // PayPal retry a body it will never accept.
    const response = await POST(request({ ...captureEvent(), id: "EV/1" }));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "INVALID_EVENT_ID",
    });
    expect(mocks.sendNotification).not.toHaveBeenCalled();
  });

  it("alerts on a signed event without an id instead of only logging it", async () => {
    await POST(request({ event_type: "PAYMENT.CAPTURE.COMPLETED" }));

    expect(
      mocks.captureServerError.mock.calls.map(
        ([, options]) => (options as { code?: string } | undefined)?.code
      )
    ).toContain("PAYPAL_WEBHOOK_MISSING_EVENT_ID");
  });

  it("trims an id so a padded retry is still recognised", async () => {
    const first = await POST(request({ ...captureEvent(), id: "EV-TRIM" }));
    const retry = await POST(request({ ...captureEvent(), id: "  EV-TRIM  " }));

    expect(first.status).toBe(200);
    await expect(retry.json()).resolves.toMatchObject({ duplicate: true });
  });

  it("acknowledges events it does not process", async () => {
    const response = await POST(
      request({ id: "EV-REFUNDED", event_type: "PAYMENT.CAPTURE.REFUNDED" })
    );

    expect(response.status).toBe(200);
    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });

  it("acknowledges a capture without an order id", async () => {
    const response = await POST(
      request(captureEvent({ supplementary_data: {}, links: [] }))
    );

    expect(response.status).toBe(200);
    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });

  it("refuses a capture with no id instead of settling under a shared key", async () => {
    seedOrder();
    seedRequest();

    const response = await POST(request(captureEvent({ id: undefined })));

    const nonString = await POST(request(captureEvent({ id: 12345 })));
    expect(nonString.status).toBe(500);

    /*
     * The ledger document and the receipt row are both keyed on the capture id.
     * An empty one would write `paypal_` and `payment-received_`, so the next
     * id-less capture would look already settled or skip its wallet debit.
     * PayPal always sends the id; refuse and let the delivery retry.
     */
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      code: "WEBHOOK_PROCESSING_ERROR",
    });
    expect(settlementWrites(mocks.txSet)).toHaveLength(0);
    expect(settlementWrites(mocks.txUpdate)).toHaveLength(0);
    // The claim is released, so the retry is not treated as a duplicate.
    expect(mocks.docs["paypalWebhookEvents/EV-DEFAULT"]).toBeUndefined();
  });

  it("finds the order id from the links when the related id is absent", async () => {
    seedOrder();
    seedRequest();

    const response = await POST(
      request(
        captureEvent({
          supplementary_data: {},
          links: [
            { rel: "order", href: "https://api.paypal.com/orders/ORDER-1" },
          ],
        })
      )
    );

    expect(response.status).toBe(200);
    expect(mocks.txUpdate).toHaveBeenCalled();
  });

  it("ignores an order it never stored", async () => {
    const response = await POST(request(captureEvent()));

    expect(response.status).toBe(200);
    expect(mocks.txUpdate).not.toHaveBeenCalled();
    expect(console.warn).toHaveBeenCalled();
  });

  it("is idempotent for an already completed order", async () => {
    seedOrder({ status: "completed" });
    seedRequest();

    await POST(request(captureEvent()));

    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });

  it("processes exactly one of two simultaneous deliveries", async () => {
    seedOrder();
    seedRequest();

    // The first delivery claimed the event and is still inside its handler. A second
    // thread checks the marker at this exact moment - the window the old
    // check-then-write opened, in which both would have processed.
    const [first, second] = await Promise.all([
      POST(request(captureEvent())),
      POST(request(captureEvent())),
    ]);

    const bodies = await Promise.all([first.json(), second.json()]);
    const duplicates = bodies.filter((body) => body.duplicate === true);

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(duplicates).toHaveLength(1);

    // One settlement, not two: the order was marked completed exactly once.
    const orderMarks = mocks.txUpdate.mock.calls.filter(
      ([ref]) =>
        String((ref as { path?: string }).path) ===
        "paypalPaymentOrders/ORDER-1"
    );
    expect(orderMarks).toHaveLength(1);
  });

  it("takes over a claim whose attempt died, instead of losing the event", async () => {
    seedOrder();
    seedRequest();
    mocks.docs["paypalWebhookEvents/EV-STALE"] = {
      status: "claimed",
      claimId: "attempt-that-died",
      claimedAt: Date.now() - 10 * 60 * 1000,
      eventType: "PAYMENT.CAPTURE.COMPLETED",
    };

    const response = await POST(request({ ...captureEvent(), id: "EV-STALE" }));

    expect(response.status).toBe(200);
    // Not a duplicate: the claim was stale, so this delivery did the work.
    await expect(response.json()).resolves.not.toMatchObject({
      duplicate: true,
    });
    expect(mocks.docs["paypalWebhookEvents/EV-STALE"]).toMatchObject({
      status: "processed",
    });
    expect(mocks.txUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: "paypalWebhookEvents/EV-STALE" }),
      expect.objectContaining({ claimId: expect.any(String) })
    );
  });

  it("keeps a claim that is still fresh, however often it is retried", async () => {
    seedOrder();
    seedRequest();
    mocks.docs["paypalWebhookEvents/EV-LIVE"] = {
      status: "claimed",
      claimId: "attempt-in-progress",
      claimedAt: Date.now(),
    };

    const response = await POST(request({ ...captureEvent(), id: "EV-LIVE" }));

    await expect(response.json()).resolves.toMatchObject({ duplicate: true });
    expect(settlementWrites(mocks.txUpdate)).toHaveLength(0);
  });

  it("treats a marker written before this change as processed", async () => {
    // Older markers carry no status: they were only ever written after success, so
    // they must still deduplicate across the deploy.
    mocks.docs["paypalWebhookEvents/EV-LEGACY"] = {
      eventType: "PAYMENT.CAPTURE.COMPLETED",
      processedAt: "__SERVER_TS__",
    };

    const response = await POST(
      request({ ...captureEvent(), id: "EV-LEGACY" })
    );

    await expect(response.json()).resolves.toMatchObject({ duplicate: true });
  });

  it("releases the claim when processing fails, so the retry can work", async () => {
    // The capture pays less than the order requires, which is the drift the handler
    // refuses to settle.
    seedOrder();
    seedRequest();
    const mismatched = captureEvent({
      amount: { value: "99.00", currency_code: "USD" },
    });

    const failed = await POST(request({ ...mismatched, id: "EV-RETRY" }));

    expect(failed.status).toBe(500);
    // The claim is gone, not left behind: a stuck marker would make PayPal's retry look
    // like a duplicate and drop the event.
    expect(mocks.docs["paypalWebhookEvents/EV-RETRY"]).toBeUndefined();

    // And the retry therefore gets to process it - with the right amount this time.
    seedOrder();
    const retried = await POST(request({ ...captureEvent(), id: "EV-RETRY" }));

    expect(retried.status).toBe(200);
    expect(mocks.docs["paypalWebhookEvents/EV-RETRY"]).toMatchObject({
      status: "processed",
    });
  });

  it("skips a PayPal event id it has already processed", async () => {
    mocks.docs["paypalWebhookEvents/EV-1"] = {
      eventType: "PAYMENT.CAPTURE.COMPLETED",
    };

    const response = await POST(request({ ...captureEvent(), id: "EV-1" }));
    const body = await response.json();

    expect(body).toMatchObject({ received: true, duplicate: true });
    expect(mocks.sendNotification).not.toHaveBeenCalled();
  });

  it("records a processed event id so a retry is skipped", async () => {
    const response = await POST(
      request({ event_type: "PAYMENT.CAPTURE.REFUNDED", id: "EV-2" })
    );

    expect(response.status).toBe(200);
    expect(mocks.docs["paypalWebhookEvents/EV-2"]).toMatchObject({
      eventType: "PAYMENT.CAPTURE.REFUNDED",
    });
  });

  it("returns 500 for a capture whose amount differs so PayPal retries", async () => {
    seedOrder();

    const response = await POST(
      request({
        ...captureEvent({ amount: { value: "99.00", currency_code: "USD" } }),
        id: "EV-MISMATCH",
      })
    );

    // Returning 200 here would mark the event processed and hide the drift.
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      code: "WEBHOOK_PROCESSING_ERROR",
    });
    expect(mocks.txUpdate).not.toHaveBeenCalled();
    expect(console.error).toHaveBeenCalledWith(
      "PayPal capture amount mismatch:",
      expect.objectContaining({ orderId: "ORDER-1" })
    );
    expect(mocks.docs["paypalWebhookEvents/EV-MISMATCH"]).toBeUndefined();
  });

  it("reads every document before its first write", async () => {
    seedOrder();
    seedRequest();

    await POST(request(captureEvent()));

    // The claim and the pending-capture resolution are their own transactions, so
    // the ordering guarantee is checked on the settlement's documents only.
    const settlementOps = mocks.ops.filter((op) => {
      const path = op.slice(op.indexOf(":") + 1);
      return (
        !path.startsWith("paypalWebhookEvents/") &&
        !path.startsWith("paypalPendingCaptures/")
      );
    });
    const firstWrite = settlementOps.findIndex((op) => op.startsWith("write:"));
    const lastRead = settlementOps.reduce(
      (last, op, index) => (op.startsWith("read:") ? index : last),
      -1
    );

    expect(firstWrite).toBeGreaterThan(-1);
    // Firestore transactions reject a read after a write.
    expect(firstWrite).toBeGreaterThan(lastRead);
    expect(mocks.ops.filter((op) => op.startsWith("read:"))).toEqual(
      expect.arrayContaining([
        "read:requests/req-1",
        "read:paypalPaymentOrders/ORDER-1",
      ])
    );
  });

  it("marks the request paid with the same payment shape as settlement", async () => {
    seedOrder();
    seedRequest();

    const response = await POST(request(captureEvent()));

    const requestUpdate = mocks.txUpdate.mock.calls.find(
      ([ref]) => ref.path === "requests/req-1"
    );

    expect(requestUpdate?.[1]).toMatchObject({
      status: "paid",
      payment: {
        provider: "paypal",
        paymentMethod: "paypal",
        orderId: "ORDER-1",
        captureId: "CAPTURE-1",
        amount: 104.92,
        amountPaid: 104.92,
        paypalAmount: 104.92,
        walletAmount: 0,
        quoteAmount: 100,
        currency: "USD",
        status: "completed",
      },
    });
    expect(mocks.sendNotification).toHaveBeenCalledWith(
      expect.objectContaining({ userId: "user-1", type: "payment_received" })
    );
    await expect(response.json()).resolves.toEqual({
      received: true,
      success: true,
    });
  });

  it("stops writing the decimal fields once MONEY_MINOR_ONLY is on", async () => {
    // ADR-0008 phase 4. Flipping the switch must remove the decimals from what
    // is written, not just add the integer ones. `restoreAllMocks` does not undo
    // `stubEnv`, so the mode is unset explicitly rather than leaking into the
    // next test in this file.
    vi.stubEnv("MONEY_MINOR_ONLY", "1");

    try {
      // paypalAmount is the share after the wallet part, so a wallet of 20 on a
      // 104.92 total is a PayPal capture of 84.92.
      seedOrder({
        walletApplied: 20,
        walletHoldId: "hold-1",
        paypalAmount: 84.92,
      });
      seedRequest();
      mocks.docs["wallets/user-1"] = {
        balance: 50,
        reserved: 20,
        balanceMinor: 5000,
      };
      mocks.docs["walletHolds/hold-1"] = {
        userId: "user-1",
        amount: 20,
        status: "reserved",
      };

      await POST(
        request(
          captureEvent({ amount: { value: "84.92", currency_code: "USD" } })
        )
      );

      const walletWrite = mocks.txSet.mock.calls.find(
        ([ref]) => ref?.path === "wallets/user-1"
      );
      expect(Object.keys(walletWrite?.[1] ?? {})).not.toContain("balance");
      expect(walletWrite?.[1]).toEqual(
        expect.objectContaining({ balanceMinor: 3000, reservedMinor: 0 })
      );

      const ledgerWrite = mocks.txSet.mock.calls.find(
        ([ref]) => ref?.path === "walletTransactions/paypal_CAPTURE-1"
      );
      expect(Object.keys(ledgerWrite?.[1] ?? {})).not.toContain("amount");
      expect(ledgerWrite?.[1]).toEqual(
        expect.objectContaining({ amountMinor: -2000, balanceAfterMinor: 3000 })
      );
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("uses the request's customer name, not the payment order", async () => {
    seedOrder();
    seedRequest({ customerName: "Grace" });

    await POST(request(captureEvent()));

    expect(mocks.sendNotification).toHaveBeenCalledWith(
      expect.objectContaining({ customerName: "Grace" })
    );
  });

  it("debits the wallet once into a deterministic ledger document and releases the hold", async () => {
    seedOrder({
      walletApplied: 20,
      walletHoldId: "hold-1",
      paypalAmount: 84.92,
    });
    seedRequest();
    mocks.docs["wallets/user-1"] = { balance: 50, reserved: 20 };
    mocks.docs["walletHolds/hold-1"] = {
      userId: "user-1",
      amount: 20,
      status: "reserved",
    };

    await POST(
      request(
        captureEvent({ amount: { value: "84.92", currency_code: "USD" } })
      )
    );

    // Wallet starts at 50, applies 20, so new balance is 30 and nothing is
    // reserved once the hold is consumed.
    expect(mocks.txSet).toHaveBeenCalledWith(
      expect.objectContaining({ path: "wallets/user-1" }),
      expect.objectContaining({ balance: 30, balanceMinor: 3000, reserved: 0 })
    );
    expect(mocks.txSet).toHaveBeenCalledWith(
      expect.objectContaining({ path: "walletTransactions/paypal_CAPTURE-1" }),
      expect.objectContaining({
        amount: -20,
        amountMinor: -2000,
        type: "payment",
        balanceAfter: 30,
        balanceAfterMinor: 3000,
        userId: "user-1",
      })
    );
    expect(mocks.txDelete).toHaveBeenCalledWith(
      expect.objectContaining({ path: "walletHolds/hold-1" })
    );
  });

  it("debits a wallet written in integer minor units", async () => {
    // ADR-0008: after the wallet migration the document holds `balanceMinor`.
    // Phase 2 is the read side, so the same debit has to work off either form.
    seedOrder({
      walletApplied: 20,
      walletHoldId: "hold-1",
      paypalAmount: 84.92,
    });
    seedRequest();
    mocks.docs["wallets/user-1"] = { balanceMinor: 5000, reserved: 20 };
    mocks.docs["walletHolds/hold-1"] = {
      userId: "user-1",
      amount: 20,
      status: "reserved",
    };

    await POST(
      request(
        captureEvent({ amount: { value: "84.92", currency_code: "USD" } })
      )
    );

    expect(mocks.txSet).toHaveBeenCalledWith(
      expect.objectContaining({ path: "wallets/user-1" }),
      expect.objectContaining({ balance: 30 })
    );
    expect(mocks.txSet).toHaveBeenCalledWith(
      expect.objectContaining({ path: "walletTransactions/paypal_CAPTURE-1" }),
      expect.objectContaining({ amount: -20, balanceAfter: 30 })
    );
  });

  it("does not debit the wallet twice when the ledger entry already exists", async () => {
    seedOrder({
      walletApplied: 20,
      walletHoldId: "hold-1",
      paypalAmount: 84.92,
    });
    seedRequest();
    mocks.docs["wallets/user-1"] = { balance: 30, reserved: 0 };
    mocks.docs["walletTransactions/paypal_CAPTURE-1"] = { amount: -20 };

    await POST(
      request(
        captureEvent({ amount: { value: "84.92", currency_code: "USD" } })
      )
    );

    expect(mocks.txSet).not.toHaveBeenCalledWith(
      expect.objectContaining({ path: "wallets/user-1" }),
      expect.anything()
    );
  });

  it("returns 500 when the wallet document is missing so the debit is not skipped", async () => {
    seedOrder({ walletApplied: 20, paypalAmount: 84.92 });
    seedRequest();

    const response = await POST(
      request(
        captureEvent({ amount: { value: "84.92", currency_code: "USD" } })
      )
    );

    // The order says wallet credit was used; silently skipping the debit
    // would leave the payment half-settled, so this must trigger a retry.
    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      code: "WEBHOOK_PROCESSING_ERROR",
    });
    expect(settlementWrites(mocks.txSet)).toHaveLength(0);
  });

  it("returns 500 when the wallet cannot cover the reserved amount", async () => {
    seedOrder({
      walletApplied: 20,
      walletHoldId: "hold-1",
      paypalAmount: 84.92,
    });
    seedRequest();
    mocks.docs["wallets/user-1"] = { balance: 5, reserved: 20 };

    const response = await POST(
      request(
        captureEvent({ amount: { value: "84.92", currency_code: "USD" } })
      )
    );

    expect(response.status).toBe(500);
    expect(settlementWrites(mocks.txSet)).toHaveLength(0);
  });

  it("stops when the request disappeared", async () => {
    seedOrder();

    await POST(request(captureEvent()));

    expect(mocks.txUpdate).not.toHaveBeenCalled();
  });

  it("settles an add-on order whose request is already paid", async () => {
    // The add-on is bought after the main payment, so the request standing at
    // "paid" is the normal case, not the already-settled one. The old main-path
    // early return marked the order completed without recording the item, so
    // the add-on stayed awaiting_payment and could be charged a second time.
    seedOrder({
      paymentType: "additional_item",
      additionalItemRequestId: "item-1",
      baseAmount: 50,
      totalRequired: 52.5,
      paypalAmount: 52.5,
    });
    seedRequest({
      status: "paid",
      payment: { status: "completed", orderId: "MAIN-ORDER" },
    });

    const response = await POST(
      request(
        captureEvent({ amount: { value: "52.50", currency_code: "USD" } })
      )
    );

    expect(response.status).toBe(200);
    expect(mocks.settleAdditionalItemPayment).toHaveBeenCalledTimes(1);
    expect(mocks.settleAdditionalItemPayment).toHaveBeenCalledWith(
      expect.objectContaining({
        additionalItemRequestId: "item-1",
        orderID: "ORDER-1",
        captureId: "CAPTURE-1",
        capturedAmount: 52.5,
        capturedCurrency: "USD",
      })
    );
    // The webhook itself must not have written the main payment block or the
    // completed order — that is the settlement service's job.
    const requestData = mocks.docs["requests/req-1"];
    expect(requestData?.status).toBe("paid");
    expect(
      (requestData as { payment?: { orderId?: string } }).payment?.orderId
    ).toBe("MAIN-ORDER");
    expect(mocks.docs["paypalPaymentOrders/ORDER-1"]?.status).toBe("created");
  });

  it("is idempotent for an already completed add-on order", async () => {
    seedOrder({
      status: "completed",
      paymentType: "additional_item",
      additionalItemRequestId: "item-1",
    });
    seedRequest({ status: "paid" });

    const response = await POST(request(captureEvent()));

    expect(response.status).toBe(200);
    expect(mocks.settleAdditionalItemPayment).not.toHaveBeenCalled();
  });

  it("returns 500 when the add-on settlement refuses, so PayPal retries", async () => {
    seedOrder({
      paymentType: "additional_item",
      additionalItemRequestId: "item-1",
      baseAmount: 50,
      totalRequired: 52.5,
      paypalAmount: 52.5,
    });
    seedRequest({ status: "paid" });
    mocks.settleAdditionalItemPayment.mockResolvedValue({
      ok: false,
      status: 400,
      error: "This additional item is not awaiting payment.",
    });

    const response = await POST(
      request(
        captureEvent({ amount: { value: "52.50", currency_code: "USD" } })
      )
    );

    expect(response.status).toBe(500);
    // The claim is released so the retry can process the event again.
    expect(mocks.docs["paypalWebhookEvents/EV-DEFAULT"]).toBeUndefined();
  });

  it("returns 500 for an add-on order without an item reference so PayPal retries", async () => {
    seedOrder({ paymentType: "additional_item" });
    seedRequest({ status: "paid" });

    const response = await POST(
      request(
        captureEvent({ amount: { value: "52.50", currency_code: "USD" } })
      )
    );

    expect(response.status).toBe(500);
    expect(mocks.settleAdditionalItemPayment).not.toHaveBeenCalled();
  });

  it("marks the payment order complete without moving money when the request is already paid", async () => {
    seedOrder({ walletApplied: 20, paypalAmount: 84.92 });
    seedRequest({ status: "paid" });

    await POST(
      request(
        captureEvent({ amount: { value: "84.92", currency_code: "USD" } })
      )
    );

    expect(settlementWrites(mocks.txUpdate)).toHaveLength(1);
    expect(mocks.txUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ path: "paypalPaymentOrders/ORDER-1" }),
      expect.objectContaining({ status: "completed" })
    );
    // No ledger entry, no wallet movement: the order mark is the whole write.
    expect(settlementWrites(mocks.txSet)).toHaveLength(0);
  });

  it("returns 500 when processing throws so PayPal retries (idempotent handler)", async () => {
    seedOrder();
    seedRequest();
    mocks.txUpdate.mockImplementation(() => {
      throw new Error("transaction aborted");
    });

    const response = await POST(request(captureEvent()));

    // Returns 500 so PayPal retries the delivery.
    expect(response.status).toBe(500);
    expect(console.error).toHaveBeenCalledWith(
      "Webhook processing error:",
      expect.any(Error)
    );
    await expect(response.json()).resolves.toMatchObject({
      success: false,
      code: "WEBHOOK_PROCESSING_ERROR",
    });
  });

  it("queues the payment notification inside the settlement transaction", async () => {
    seedOrder();
    seedRequest();

    await POST(request(captureEvent()));

    // Written with the money movement, not after it: the settlement and its
    // notification commit or abort together, so a mail outage cannot leave a
    // paid request with no notification and no record of one.
    const queued = mocks.txSet.mock.calls.find(
      ([ref]) =>
        (ref as { path?: string }).path ===
        "notificationOutbox/payment-received_CAPTURE-1"
    );

    expect(queued?.[1]).toMatchObject({
      notification: {
        userId: "user-1",
        requestId: "req-1",
        type: "payment_received",
        customerName: "Ada",
      },
      attempts: 0,
    });
  });

  it("keeps the queued notification and acknowledges when the immediate send fails", async () => {
    seedOrder();
    seedRequest();
    mocks.sendNotification.mockRejectedValue(new Error("mail down"));

    const response = await POST(request(captureEvent()));

    // A 500 here would make PayPal redeliver a payment that already settled;
    // the row is durable, so the hourly drain retries the notification instead.
    expect(response.status).toBe(200);
    expect(
      mocks.docs["notificationOutbox/payment-received_CAPTURE-1"]
    ).toMatchObject({ attempts: 1, lastError: "mail down" });
    expect(
      mocks.docs["notificationOutbox/payment-received_CAPTURE-1"]?.nextAttemptAt
    ).toBeGreaterThan(Date.now());
  });

  it("clears the queued notification once it has been sent", async () => {
    seedOrder();
    seedRequest();

    await POST(request(captureEvent()));

    expect(mocks.sendNotification).toHaveBeenCalledTimes(1);
    expect(
      mocks.docs["notificationOutbox/payment-received_CAPTURE-1"]
    ).toBeUndefined();
  });

  it("rejects a flood with 429 before spending a PayPal verification call", async () => {
    mocks.recordRateLimit.mockResolvedValue({
      ok: false,
      limit: 30,
      remaining: 0,
      reset: Date.now() + 60_000,
    });

    const response = await POST(request(captureEvent()));

    expect(response.status).toBe(429);
    expect(response.headers.get("X-RateLimit-Limit")).toBe("30");
    expect(mocks.verifyPayPalWebhook).not.toHaveBeenCalled();
  });

  it("fails open when the limiter store is unavailable", async () => {
    mocks.recordRateLimit.mockResolvedValue({
      ok: false,
      unavailable: true,
      limit: 30,
      remaining: 0,
      reset: Date.now() + 60_000,
    });

    const response = await POST(request(captureEvent()));

    expect(response.status).not.toBe(429);
    expect(mocks.verifyPayPalWebhook).toHaveBeenCalled();
  });

  it("rejects a delivery without PayPal signature headers before verification", async () => {
    const response = await POST(request(captureEvent(), {}));

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toMatchObject({
      code: "INVALID_SIGNATURE",
    });
    expect(mocks.verifyPayPalWebhook).not.toHaveBeenCalled();
  });

  describe("PAYMENT.CAPTURE.PENDING", () => {
    const pendingEvent = (resource: Record<string, unknown> = {}) => ({
      id: "EV-PENDING-1",
      event_type: "PAYMENT.CAPTURE.PENDING",
      resource: {
        id: "CAPTURE-P1",
        amount: { value: "104.92", currency_code: "usd" },
        supplementary_data: { related_ids: { order_id: "ORDER-1" } },
        ...resource,
      },
    });

    it("queues the capture with its order and request for the daily reconciler", async () => {
      seedOrder();
      seedRequest();

      const response = await POST(request(pendingEvent()));

      expect(response.status).toBe(200);
      expect(mocks.docs["paypalPendingCaptures/CAPTURE-P1"]).toMatchObject({
        captureId: "CAPTURE-P1",
        orderId: "ORDER-1",
        requestId: "req-1",
        amount: 104.92,
        currency: "USD",
        status: "pending",
      });
    });

    it("does not restart the age of a capture PayPal already queued", async () => {
      seedOrder();
      seedRequest();
      mocks.docs["paypalPendingCaptures/CAPTURE-P2"] = {
        status: "pending",
        receivedAt: "FIRST-SEEN",
        orderId: "ORDER-1",
        requestId: "req-1",
      };

      await POST(
        request({
          ...pendingEvent({ id: "CAPTURE-P2" }),
          id: "EV-PENDING-2",
        })
      );

      expect(mocks.docs["paypalPendingCaptures/CAPTURE-P2"]).toMatchObject({
        receivedAt: "FIRST-SEEN",
      });
    });

    it("marks the queued capture completed when the settlement succeeds", async () => {
      seedOrder();
      seedRequest();
      mocks.docs["paypalPendingCaptures/CAPTURE-1"] = {
        status: "pending",
        receivedAt: "FIRST-SEEN",
        orderId: "ORDER-1",
        requestId: "req-1",
      };

      const response = await POST(request(captureEvent()));

      expect(response.status).toBe(200);
      expect(mocks.docs["paypalPendingCaptures/CAPTURE-1"]).toMatchObject({
        status: "completed",
      });
    });

    it("marks a denied capture denied so it stops being reported", async () => {
      mocks.docs["paypalPendingCaptures/CAPTURE-3"] = {
        status: "pending",
        receivedAt: "FIRST-SEEN",
      };

      const response = await POST(
        request({
          id: "EV-DENIED-1",
          event_type: "PAYMENT.CAPTURE.DENIED",
          resource: { id: "CAPTURE-3" },
        })
      );

      expect(response.status).toBe(200);
      expect(mocks.docs["paypalPendingCaptures/CAPTURE-3"]).toMatchObject({
        status: "denied",
        receivedAt: "FIRST-SEEN",
      });
    });

    it("acknowledges a PENDING body without a capture id instead of retrying forever", async () => {
      const response = await POST(
        request({
          id: "EV-PENDING-NOID",
          event_type: "PAYMENT.CAPTURE.PENDING",
          resource: { amount: { value: "1.00", currency_code: "USD" } },
        })
      );

      expect(response.status).toBe(200);
      expect(mocks.captureServerError).toHaveBeenCalled();
    });
  });
});
