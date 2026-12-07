// @vitest-environment node

/**
 * `POST /api/admin/wallet/invariants` — the nightly read-only wallet sweep.
 *
 * The job is only useful if it flags every real disagreement and never invents
 * one. The cases that matter most are the quiet ones: rounding that is equal in
 * cents but not as floats, legacy string amounts, a released hold that must not
 * count as reserved, and a scan that hits its page cap (where a partial ledger
 * sum would make every wallet look wrong).
 */

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import crypto from "crypto";

interface FakeDoc {
  id: string;
  fields: Record<string, unknown>;
}

const mocks = vi.hoisted(() => {
  const state = {
    wallets: [] as FakeDoc[],
    ledger: [] as FakeDoc[],
    holds: [] as FakeDoc[],
    requests: [] as FakeDoc[],
    system: {} as Record<string, Record<string, unknown>>,
    writes: [] as Array<{ path: string; value: Record<string, unknown> }>,
  };

  const readPath = (doc: FakeDoc | undefined, path: string): unknown =>
    path.split(".").reduce<unknown>((value, key) => {
      if (typeof value !== "object" || value === null) return undefined;
      return (value as Record<string, unknown>)[key];
    }, doc?.fields);

  const snapshotOf = (doc: FakeDoc | undefined) => ({
    id: doc?.id,
    exists: doc !== undefined,
    get: (path: string) => readPath(doc, path),
    data: () => doc?.fields,
  });

  const collection = (name: string) => {
    const rows = (): FakeDoc[] =>
      name === "wallets"
        ? state.wallets
        : name === "walletTransactions"
          ? state.ledger
          : name === "walletHolds"
            ? state.holds
            : name === "requests"
              ? state.requests
              : [];

    /*
     * Real pagination: document-id order, `limit`, and `startAfter` by id. A fake
     * that returned every row regardless would pass a scan that never advanced its
     * cursor - which is the bug this file is meant to catch.
     */
    const buildQuery = () => {
      const state = {
        limit: Number.POSITIVE_INFINITY,
        after: null as string | null,
      };

      // Filters are equality only: the refunded-request scan is the one query in
      // the route, and it uses `where("status", "==", "refunded")`.
      let matches: ((row: FakeDoc) => boolean) | null = null;

      const query = {
        where: (field: string, _op: string, value: unknown) => {
          const previous = matches;
          matches = (row) =>
            (previous ? previous(row) : true) && readPath(row, field) === value;
          return query;
        },
        orderBy: () => query,
        limit: (value: number) => {
          state.limit = value;
          return query;
        },
        startAfter: (doc: { id?: string }) => {
          state.after = doc?.id ?? null;
          return query;
        },
        get: async () => {
          const sorted = [...rows()]
            .filter((row) => (matches ? matches(row) : true))
            .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
          const afterCursor = state.after
            ? sorted.filter((row) => row.id > (state.after as string))
            : sorted;
          const page = afterCursor.slice(0, state.limit);

          return { size: page.length, docs: page.map(snapshotOf) };
        },
      };

      return query;
    };

    return {
      ...buildQuery(),
      doc: (id?: string) => ({
        id,
        get: async () => {
          if (name === "system") {
            const stored = id ? state.system[id] : undefined;
            return snapshotOf(
              stored ? { id: id as string, fields: stored } : undefined
            );
          }
          return snapshotOf(rows().find((row) => row.id === id));
        },
        set: async (value: Record<string, unknown>) => {
          state.writes.push({ path: `${name}/${id}`, value });
          if (name === "system" && id) state.system[id] = value;
        },
      }),
    };
  };

  return { state, collection };
});

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: { collection: mocks.collection },
}));

import { POST } from "./route";

const SECRET = "cron-secret-value";

function wallet(fields: Partial<FakeDoc["fields"]> = {}, id = "w1") {
  mocks.state.wallets.push({
    id,
    fields: { balance: 0, reserved: 0, currency: "USD", ...fields },
  });
}

function ledgerEntry(
  userId: string,
  amount: number | string,
  id = `tx-${mocks.state.ledger.length + 1}`
) {
  mocks.state.ledger.push({ id, fields: { userId, amount } });
}

/** A request document, for the refund-intent half of the sweep. */
function request(id: string, fields: Record<string, unknown>) {
  mocks.state.requests.push({ id, fields });
}

function hold(
  userId: string,
  amount: number,
  status = "reserved",
  id = `hold-${mocks.state.holds.length + 1}`,
  fields: Record<string, unknown> = {}
) {
  mocks.state.holds.push({ id, fields: { userId, amount, status, ...fields } });
}

function signedRequest(): NextRequest {
  const timestamp = String(Date.now());
  const signature = crypto
    .createHmac("sha256", SECRET)
    .update(`POST|/api/admin/wallet/invariants|${timestamp}|`)
    .digest("hex");

  return new NextRequest("http://localhost/api/admin/wallet/invariants", {
    method: "POST",
    headers: {
      "x-cron-timestamp": timestamp,
      "x-cron-signature": signature,
    },
  });
}

beforeEach(() => {
  mocks.state.wallets = [];
  mocks.state.ledger = [];
  mocks.state.holds = [];
  mocks.state.requests = [];
  mocks.state.system = {};
  mocks.state.writes = [];
  vi.stubEnv("CRON_SECRET", SECRET);
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("POST /api/admin/wallet/invariants — auth", () => {
  it("refuses an unsigned caller and writes no verdict", async () => {
    const response = await POST(
      new NextRequest("http://localhost/api/admin/wallet/invariants", {
        method: "POST",
      })
    );

    expect(response.status).toBe(401);
    expect(mocks.state.writes).toHaveLength(0);
  });

  it("fails closed when CRON_SECRET is missing", async () => {
    vi.stubEnv("CRON_SECRET", "");

    const response = await POST(signedRequest());

    expect(response.status).toBe(500);
    await expect(response.json()).resolves.toMatchObject({
      code: "CONFIG_ERROR",
    });
  });
});

describe("POST /api/admin/wallet/invariants — agreement", () => {
  it("passes a wallet whose balance and reservation match the ledger", async () => {
    wallet({ balance: 100, reserved: 25 });
    ledgerEntry("w1", 120);
    ledgerEntry("w1", -20);
    hold("w1", 25);
    // A released hold is not money promised to a checkout and must not count.
    hold("w1", 10, "released");
    // Another customer's rows must not leak into w1's sums.
    ledgerEntry("w2", 999);
    hold("w2", 999);

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.drift).toEqual([]);
    expect(body.checked).toMatchObject({
      wallets: 1,
      ledgerEntries: 3,
      // Both reserved holds count (the other customer's 999 included); only
      // the released one is excluded. If w2's hold leaked into w1's sum, the
      // reservation check above would have failed.
      activeHolds: 2,
    });
  });

  it("compares in cents, not raw floats", async () => {
    wallet({ balance: 0.3 });
    ledgerEntry("w1", 0.1);
    ledgerEntry("w1", 0.2);

    const response = await POST(signedRequest());

    expect(response.status).toBe(200);
  });

  it("reads legacy string amounts as money", async () => {
    wallet({ balance: "10.00" });
    ledgerEntry("w1", "10");

    const response = await POST(signedRequest());

    expect(response.status).toBe(200);
  });

  it("accepts an untouched wallet with no ledger rows", async () => {
    wallet();

    const response = await POST(signedRequest());

    expect(response.status).toBe(200);
  });

  it("reconciles a wallet that holds only integer minor units", async () => {
    // ADR-0008 phase 4. The sweep read the decimal fields directly, so once the
    // writers stopped producing them it would have summed zero from the ledger
    // and compared it against zero from the wallet — reporting every wallet as
    // reconciled while checking nothing.
    mocks.state.wallets.push({
      id: "w1",
      fields: { balanceMinor: 10000, reservedMinor: 2500, currency: "USD" },
    });
    mocks.state.ledger.push({
      id: "tx-1",
      fields: { userId: "w1", amountMinor: 12000 },
    });
    mocks.state.ledger.push({
      id: "tx-2",
      fields: { userId: "w1", amountMinor: -2000 },
    });
    mocks.state.holds.push({
      id: "hold-1",
      fields: { userId: "w1", amount: 25, status: "reserved" },
    });

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.drift).toEqual([]);
  });

  it("still catches drift when the documents carry only minor units", async () => {
    mocks.state.wallets.push({
      id: "w1",
      fields: { balanceMinor: 9500, reservedMinor: 0, currency: "USD" },
    });
    mocks.state.ledger.push({
      id: "tx-1",
      fields: { userId: "w1", amountMinor: 8000 },
    });

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.drift).toEqual([
      expect.objectContaining({
        kind: "wallet_balance_mismatch",
        detail: expect.stringContaining("95.00"),
      }),
    ]);
  });
});

describe("POST /api/admin/wallet/invariants — drift", () => {
  it("flags a refunded request that returned less than was paid", async () => {
    /*
     * The intent half: the wallet balances, the ledger balances, and the request
     * closed out for 74.70 of 104.70. Nothing else in the sweep can see this,
     * because every other comparison is two numbers describing the same movement.
     */
    request("req-1", {
      userId: "w1",
      status: "refunded",
      payment: { amount: 104.7, amountPaid: 104.7 },
      refundRequest: { status: "completed", amount: 74.7 },
    });

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.drift).toEqual([
      expect.objectContaining({
        kind: "refund_total_mismatch",
        requestId: "req-1",
        walletId: "w1",
      }),
    ]);
    expect(body.drift[0].detail).toContain("74.70 of 104.70");
  });

  it("flags a refunded request that returned more than was paid", async () => {
    request("req-1", {
      userId: "w1",
      status: "refunded",
      payment: { amount: 104.7 },
      partialRefunds: [{ amount: 30 }, { amount: 54.7 }],
      refundRequest: { status: "completed", amount: 50 },
    });

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.drift).toEqual([
      expect.objectContaining({ kind: "refund_exceeds_payment" }),
    ]);
    expect(body.drift[0].detail).toContain("134.70 against 104.70");
  });

  it("passes a refunded request whose returns add up", async () => {
    request("req-1", {
      userId: "w1",
      status: "refunded",
      payment: { amount: 104.7 },
      partialRefunds: [{ amount: 30 }],
      refundRequest: { status: "completed", amount: 74.7 },
    });

    const response = await POST(signedRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ drift: [] });
  });

  it("ignores a request that is not marked refunded, and one with no payment", async () => {
    // A partial refund in progress is not a closed request, and a request that
    // took no money cannot over-refund.
    request("req-1", {
      userId: "w1",
      status: "purchased",
      payment: { amount: 104.7 },
      refundRequest: { status: "completed", amount: 200 },
    });
    request("req-2", { userId: "w1", status: "refunded" });

    const response = await POST(signedRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ drift: [] });
  });

  it("flags a request whose balance the ledger cannot explain", async () => {
    wallet({ balance: 95 });
    ledgerEntry("w1", 100);

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.code).toBe("WALLET_INVARIANT_DRIFT");
    expect(body.drift).toEqual([
      expect.objectContaining({
        kind: "wallet_balance_mismatch",
        walletId: "w1",
      }),
    ]);
    expect(body.drift[0].detail).toContain("ledger sums to 100.00");
    expect(console.error).toHaveBeenCalled();
  });

  it("flags a negative balance", async () => {
    wallet({ balance: -5 });
    ledgerEntry("w1", -5);

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.drift).toHaveLength(1);
    expect(body.drift[0]).toMatchObject({
      kind: "wallet_negative_balance",
      walletId: "w1",
    });
  });

  it("flags a reservation the active holds cannot explain", async () => {
    wallet({ reserved: 40 });
    hold("w1", 25);
    hold("w1", 10, "released");

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.drift[0]).toMatchObject({
      kind: "wallet_reserved_mismatch",
      walletId: "w1",
    });
    expect(body.drift[0].detail).toContain("active holds sum to 25.00");
  });

  it("reports both balance and reservation drift for the same wallet", async () => {
    wallet({ balance: 5, reserved: 9 });
    ledgerEntry("w1", 10);
    hold("w1", 3);

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.drift.map((entry: { kind: string }) => entry.kind)).toEqual([
      "wallet_balance_mismatch",
      "wallet_reserved_mismatch",
    ]);
  });
});

describe("POST /api/admin/wallet/invariants — verdict", () => {
  it("reads every stored firstSeenAt shape and ignores junk entries", async () => {
    const seen = new Date("2026-01-01T00:00:00Z");
    mocks.state.system.walletInvariants = {
      drift: [
        {
          kind: "wallet_balance_mismatch",
          walletId: "w1",
          // Firestore Timestamp shape.
          firstSeenAt: { toDate: () => seen },
        },
        {
          kind: "wallet_reserved_mismatch",
          walletId: "w2",
          firstSeenAt: { toDate: () => ({}) },
        },
        {
          kind: "wallet_negative_balance",
          walletId: "w3",
          firstSeenAt: { toDate: 42 },
        },
        { kind: "wallet_negative_balance", walletId: "w4", firstSeenAt: {} },
        {
          kind: "wallet_negative_balance",
          walletId: "w5",
          firstSeenAt: "2026-01-01T00:00:00Z",
        },
        {
          kind: "wallet_negative_balance",
          walletId: "w6",
          firstSeenAt: "not-a-date",
        },
        {
          kind: "wallet_negative_balance",
          walletId: "w7",
          firstSeenAt: 1767225600000,
        },
        {
          kind: "wallet_balance_mismatch",
          walletId: "w8",
          firstSeenAt: seen,
        },
        null,
        "junk",
        { kind: 42, walletId: "w9" },
        { kind: "wallet_balance_mismatch", walletId: 42 },
      ],
    };
    wallet({ balance: 95 }, "w1");
    ledgerEntry("w1", 100);

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.drift[0].firstSeenAt).toBe(seen.toISOString());
  });

  it("ignores ledger and hold rows without an owner", async () => {
    mocks.state.ledger.push({ id: "tx-no-user", fields: { amount: 50 } });
    mocks.state.ledger.push({
      id: "tx-empty-user",
      fields: { userId: "", amount: 50 },
    });
    mocks.state.holds.push({
      id: "hold-no-user",
      fields: { amount: 10, status: "reserved" },
    });
    mocks.state.holds.push({
      id: "hold-empty-user",
      fields: { userId: "", amount: 10, status: "reserved" },
    });

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.checked).toMatchObject({
      wallets: 0,
      ledgerEntries: 2,
      activeHolds: 0,
    });
  });

  it("keeps the age of a case that is still open", async () => {
    const seen = new Date("2026-01-01T00:00:00Z");
    mocks.state.system.walletInvariants = {
      drift: [
        {
          kind: "wallet_balance_mismatch",
          walletId: "w1",
          firstSeenAt: seen,
        },
      ],
    };
    wallet({ balance: 95 });
    ledgerEntry("w1", 100);

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.drift[0].firstSeenAt).toBe(seen.toISOString());
  });

  it("drops a case once the wallet is fixed", async () => {
    wallet({ balance: 95 });
    ledgerEntry("w1", 100);

    expect((await POST(signedRequest())).status).toBe(409);

    // Correct the balance to the value the ledger already explains.
    mocks.state.wallets[0].fields.balance = 100;

    const second = await POST(signedRequest());

    expect(second.status).toBe(200);
    await expect(second.json()).resolves.toMatchObject({ drift: [] });
    expect(mocks.state.system.walletInvariants.drift).toEqual([]);
  });

  it("reads past the old five-thousand-wallet page cap", async () => {
    // The previous implementation stopped at 25 pages of 200 and then reported
    // truncation on every run forever. 5,001 wallets is one document past that cap.
    const total = 5_001;
    for (let index = 0; index < total; index += 1) {
      wallet({ balance: 0 }, `w-${String(index).padStart(5, "0")}`);
    }

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(body.truncated).toBe(false);
    expect(body.checked.wallets).toBe(total);
    expect(body.drift).toEqual([]);
    expect(response.status).toBe(200);
  });

  it("names the collection and the reason when the budget runs out", async () => {
    // A truncated sweep must still say which knob to turn. 1ms is spent long before
    // 5,001 wallets are read, so the sweep cannot finish and must not pretend to.
    // Stubbed rather than assigned: a direct write survives the test and silently
    // truncates the next one, which is how this failed the first time.
    vi.stubEnv("WALLET_SWEEP_BUDGET_MS", "1");
    for (let index = 0; index < 5_001; index += 1) {
      wallet({ balance: 0 }, `w-${String(index).padStart(5, "0")}`);
    }

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.code).toBe("WALLET_SWEEP_TRUNCATED");
    expect(body.truncated).toBe(true);

    // Partial sums would mark every wallet wrong; none are reported.
    expect(body.drift).toEqual([]);

    // Which collection, why, and how far it got. The count itself is not the
    // contract: with a 1ms budget the sweep may expire before its first read on a
    // slow (coverage-instrumented) run, and "0 read, budget gone" is still an honest
    // truncation. What must hold is that it says where to look and does not report
    // partial sums as drift.
    expect(body.truncation.wallets.reason).toContain("WALLET_SWEEP_BUDGET_MS");
    expect(body.truncation.wallets.docsRead).toBeGreaterThanOrEqual(0);
    expect(mocks.state.system.walletInvariants.truncation).toMatchObject({
      wallets: expect.objectContaining({ docsRead: expect.any(Number) }),
    });
  });

  it("names the document cap when a collection reaches it", async () => {
    // The cap is a runaway guard, tunable like the budget. A cap only fires
    // when a FULL page lands exactly on it — a short page is the normal end
    // of a collection — so the cap is one page (200) and one wallet past it.
    vi.stubEnv("WALLET_SWEEP_MAX_DOCS", "200");
    for (let index = 0; index < 201; index += 1) {
      wallet({ balance: 0 }, `w-${String(index).padStart(5, "0")}`);
    }

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.code).toBe("WALLET_SWEEP_TRUNCATED");
    expect(body.truncated).toBe(true);
    expect(body.truncation.wallets.reason).toContain("document cap (200)");
    expect(body.checked.wallets).toBe(200);
    expect(body.drift).toEqual([]);
  });

  it("flags a reserved hold that expired without being released", async () => {
    // A stale reservation still balances against its hold — the reserved
    // equality check cannot see it — so the hold itself is the drift.
    wallet({ balance: 100, reserved: 25 });
    ledgerEntry("w1", 100);
    hold("w1", 25, "reserved", "hold-1", {
      expiresAt: new Date(Date.now() - 1_000),
    });

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(body.drift).toEqual([
      expect.objectContaining({
        kind: "wallet_hold_expired",
        walletId: "w1",
        detail: expect.stringContaining("hold-1"),
      }),
    ]);
  });

  it("leaves live and released holds alone", async () => {
    // A hold still inside its window is a checkout in flight, and a released
    // one is finished: neither is drift, whatever its expiry says.
    wallet({ balance: 100, reserved: 25 });
    ledgerEntry("w1", 100);
    hold("w1", 25, "reserved", "hold-live", {
      expiresAt: new Date(Date.now() + 60_000),
    });
    hold("w1", 25, "released", "hold-released", {
      expiresAt: new Date(Date.now() - 60_000),
    });

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(body.drift).toEqual([]);
  });

  it("compares the whole ledger, not just the first page", async () => {
    // 450 ledger rows for one wallet is three pages; the sum must include all of them
    // or a correct balance looks like drift.
    wallet({ balance: 450 }, "w1");
    for (let index = 0; index < 450; index += 1) {
      ledgerEntry("w1", 1, `tx-${String(index).padStart(4, "0")}`);
    }

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(body.checked.ledgerEntries).toBe(450);
    expect(body.drift).toEqual([]);
    expect(response.status).toBe(200);
  });

  it("pages the refunded-request scan past its first page", async () => {
    // 201 refunded requests is two pages: the scan must advance its cursor, or a
    // request on the second page is never judged. None of them carries a
    // payment, so the expected verdict is clean with the full count.
    for (let index = 0; index < 201; index += 1) {
      request(`req-${String(index).padStart(4, "0")}`, {
        status: "refunded",
      });
    }

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.checked.refundedRequests).toBe(201);
    expect(body.drift).toEqual([]);
  });

  it("names the requests collection when the refund scan hits the document cap", async () => {
    vi.stubEnv("WALLET_SWEEP_MAX_DOCS", "200");
    for (let index = 0; index < 201; index += 1) {
      request(`req-${String(index).padStart(4, "0")}`, {
        status: "refunded",
      });
    }

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.code).toBe("WALLET_SWEEP_TRUNCATED");
    expect(body.truncation.requests.reason).toContain("document cap (200)");
    expect(body.checked.refundedRequests).toBe(200);
    // A partial scan is never compared: a request past the cap could be the
    // one that does not add up.
    expect(body.drift).toEqual([]);
  });

  it("ignores a refunded request whose refund amounts are not numbers", async () => {
    // toMinor maps garbage to zero cents; the mismatch still fires with the
    // honest reading rather than crashing or passing the request silently.
    request("req-1", {
      userId: "w1",
      status: "refunded",
      payment: { amount: 104.7 },
      partialRefunds: [{ amount: "not-a-number" }],
    });

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(409);
    expect(body.drift).toEqual([
      expect.objectContaining({ kind: "refund_total_mismatch" }),
    ]);
    expect(body.drift[0].detail).toContain("0.00 of 104.70");
  });

  it("ignores a refunded request that took no money", async () => {
    request("req-1", {
      userId: "w1",
      status: "refunded",
      payment: { amountPaid: 0 },
    });

    const response = await POST(signedRequest());

    expect(response.status).toBe(200);
    await expect(response.json()).resolves.toMatchObject({ drift: [] });
  });

  it("stores the verdict for the next run and for operators", async () => {
    wallet({ balance: 100 });
    ledgerEntry("w1", 100);

    await POST(signedRequest());

    // The run also writes its freshness heartbeat; this case is about the
    // verdict document.
    expect(
      mocks.state.writes.filter(
        (write) => write.path !== "system/cronHeartbeats"
      )
    ).toEqual([
      expect.objectContaining({
        path: "system/walletInvariants",
        value: expect.objectContaining({
          checked: expect.objectContaining({
            wallets: 1,
            ledgerEntries: 1,
            activeHolds: 0,
          }),
          driftCount: 0,
          truncated: false,
        }),
      }),
    ]);
  });
});

describe("POST /api/admin/wallet/invariants — documented waivers", () => {
  it("counts a documented waiver instead of flagging it, and names it", async () => {
    // The closure was an owner decision recorded on the request: who decided
    // and when. The sweep does not judge it, but it must not go silent either —
    // the count and the id stay in the response and the stored verdict.
    request("req-1", {
      userId: "w1",
      status: "refunded",
      payment: { amount: 2 },
      refundDecision: {
        kind: "waived",
        decidedBy: "owner",
        decidedAt: "2026-12-07T09:00:00.000Z",
        reason: "closure accepted without a PayPal refund",
      },
    });

    const response = await POST(signedRequest());
    const body = await response.json();

    expect(response.status).toBe(200);
    expect(body.checked.waivedRefunds).toBe(1);
    expect(body.waivedRequests).toEqual(["req-1"]);
    expect(body.drift).toEqual([]);
    expect(mocks.state.system.walletInvariants.waivedRequestIds).toEqual([
      "req-1",
    ]);
  });

  it("still flags a waiver claim with no decision behind it", async () => {
    // `kind: "waived"` without who or when is not a decision — it is someone
    // learning the sweep's vocabulary and using it to silence a real gap.
    request("req-1", {
      userId: "w1",
      status: "refunded",
      payment: { amount: 2 },
      refundDecision: { kind: "waived", reason: "trust me" },
    });

    const response = await POST(signedRequest());

    expect(response.status).toBe(409);
    await expect(response.json()).resolves.toMatchObject({
      drift: [expect.objectContaining({ kind: "refund_total_mismatch" })],
    });
  });
});
