import { describe, it, expect, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  getAdminAuthError: vi.fn(),
  collection: vi.fn(),
  get: vi.fn(),
  recordAdminAudit: vi.fn(),
}));

vi.mock("@/lib/adminAuth", () => ({
  requireAdmin: mocks.requireAdmin,
  getAdminAuthError: mocks.getAdminAuthError,
}));

vi.mock("@/lib/firebaseAdmin", () => ({
  adminDb: {
    collection: mocks.collection,
  },
}));

vi.mock("@/lib/adminAudit", () => ({
  recordAdminAudit: mocks.recordAdminAudit,
}));

import { GET } from "./route";

const context = (type: string) => ({ params: Promise.resolve({ type }) });

const REQUEST_URL = (type: string, query = "") =>
  new NextRequest(`http://localhost:3000/api/admin/reports/${type}${query}`, {
    method: "GET",
  });

/** One Firestore doc shaped like a request with a captured payment. */
const requestDoc = (overrides: Record<string, unknown> = {}, id = "req-1") => ({
  id,
  data: () => ({
    createdAt: { toDate: () => new Date("2026-11-01T10:00:00Z") },
    status: "delivered",
    // The field POST /api/requests actually writes (`customerEmail` was never
    // written by any code path).
    email: "customer@shipin.test",
    trackingId: "SHP-1",
    payment: {
      provider: "paypal",
      orderId: "order-1",
      amount: 100,
      amountPaid: 100,
      walletAmount: 40,
      paypalAmount: 60,
      processingFee: 2.9,
      currency: "USD",
      paidAt: { toDate: () => new Date("2026-11-01T10:05:00Z") },
    },
    ...overrides,
  }),
});

/**
 * A query whose builder methods all return the same object, so `where`,
 * `orderBy`, `limit` and `startAfter` can be chained in any order.
 */
function queryChain(get: () => unknown) {
  const chain: Record<string, unknown> = {};
  for (const method of ["where", "orderBy", "limit", "startAfter"]) {
    chain[method] = () => chain;
  }
  chain.get = get;
  return chain;
}

function page(docs: unknown[]) {
  return { empty: docs.length === 0, size: docs.length, docs };
}

function pagedCollection(pages: unknown[][]) {
  const cursors: unknown[] = [];
  let call = 0;
  const chain: Record<string, unknown> = {};
  for (const method of ["where", "orderBy", "limit"]) {
    chain[method] = () => chain;
  }
  chain.startAfter = (cursor: unknown) => {
    cursors.push(cursor);
    return chain;
  };
  chain.get = async () => page(pages[Math.min(call++, pages.length - 1)]);
  mocks.collection.mockReturnValue(chain);
  return cursors;
}

function mockRequestsCollection(docs: unknown[]) {
  mocks.collection.mockReturnValue(queryChain(mocks.get));
  mocks.get.mockResolvedValue(page(docs));
}

describe("GET /api/admin/reports/[type]", () => {
  beforeEach(() => {
    for (const fn of Object.values(mocks)) fn.mockReset();
    mocks.requireAdmin.mockResolvedValue({
      uid: "admin-1",
      email: "admin@shipin.test",
    });
    mocks.getAdminAuthError.mockReturnValue({
      status: 403,
      error: "Access denied.",
    });
    mocks.recordAdminAudit.mockResolvedValue(undefined);
  });

  it("refuses a caller without administrator access", async () => {
    mocks.requireAdmin.mockRejectedValue(new Error("ADMIN_ACCESS_REQUIRED"));

    const res = await GET(REQUEST_URL("payments"), context("payments"));

    expect(res.status).toBe(403);
  });

  it("refuses an unknown report type", async () => {
    const res = await GET(REQUEST_URL("secrets"), context("secrets"));

    expect(res.status).toBe(400);
  });

  it("refuses an inverted or oversized date range", async () => {
    const res = await GET(
      REQUEST_URL("payments", "?from=2026-11-10&to=2026-11-01"),
      context("payments")
    );

    expect(res.status).toBe(400);
  });

  it("serves the payments report as CSV with the split columns", async () => {
    mockRequestsCollection([requestDoc()]);

    const res = await GET(REQUEST_URL("payments"), context("payments"));
    const text = await res.text();

    expect(res.status).toBe(200);
    expect(res.headers.get("content-type")).toContain("text/csv");
    expect(res.headers.get("content-disposition")).toContain("shipin-payments");

    const lines = text.split("\r\n");
    expect(lines[0]).toContain("walletAmount,paypalAmount,processingFee");
    expect(lines[1]).toContain("order-1");
    expect(lines[1]).toContain("40");
    expect(lines[1]).toContain("60");
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: "report.exported",
        targetId: "payments",
      })
    );
  });

  it("exports the customer email from the field the request creator writes", async () => {
    mockRequestsCollection([
      requestDoc({ email: "created@shipin.test" }, "req-created"),
      // A document that predates the creator's field still resolves through the
      // legacy `customerEmail` fallback instead of exporting a blank cell.
      requestDoc(
        { email: undefined, customerEmail: "legacy@shipin.test" },
        "req-legacy"
      ),
    ]);

    const res = await GET(REQUEST_URL("requests"), context("requests"));
    const rows = (await res.text()).split("\r\n");

    // requestId, createdAt, status, customerEmail, …
    expect(rows[1].split(",")[3]).toBe("created@shipin.test");
    expect(rows[2].split(",")[3]).toBe("legacy@shipin.test");
  });

  it("neutralises spreadsheet formula prefixes in exported fields", async () => {
    mockRequestsCollection([
      requestDoc({ email: '=HYPERLINK("http://evil.example")' }),
    ]);

    const res = await GET(REQUEST_URL("requests"), context("requests"));
    const text = await res.text();

    // The field must not begin with '=' when opened in a spreadsheet.
    expect(text).toContain("'=HYPERLINK");
    expect(text.split("\r\n")[1]).not.toMatch(/(^|,)=HYPERLINK/);
  });

  it("keeps negative ledger amounts numeric while still guarding minus-prefixed text", async () => {
    // A refund row is a negative amount. Guarding every leading '-' made the
    // wallet report's refund column text instead of numbers, so sums over it
    // silently broke in the operator's spreadsheet.
    const snapshot = {
      empty: false,
      size: 2,
      docs: [
        {
          id: "wtx-refund",
          data: () => ({
            createdAt: { toDate: () => new Date("2026-11-02T09:00:00Z") },
            userId: "u-1",
            type: "refund",
            amount: -40,
            balanceAfter: 60,
            description: "Refund",
          }),
        },
        {
          id: "wtx-evil",
          data: () => ({
            createdAt: { toDate: () => new Date("2026-11-03T09:00:00Z") },
            userId: "u-2",
            type: "adjustment",
            amount: 1,
            balanceAfter: 61,
            description: "-SUM(A1:A9)",
          }),
        },
      ],
    };
    mocks.collection.mockImplementation((name: string) => {
      expect(name).toBe("walletTransactions");
      // The route defaults the export window, so `where` is always in the chain.
      const chain = {
        where: () => chain,
        orderBy: () => ({ limit: () => ({ get: mocks.get }) }),
      };
      return chain;
    });
    mocks.get.mockResolvedValue(snapshot);

    const res = await GET(REQUEST_URL("wallet"), context("wallet"));
    const text = await res.text();
    const rows = text.split("\r\n");

    // The refund amount survives as a number the spreadsheet can sum.
    expect(rows[1]).toContain(",-40,");
    // A description that merely starts with minus is still neutralised.
    expect(rows[2]).toContain("'-SUM(A1:A9)");
  });

  it("serves the wallet ledger from its own collection", async () => {
    const snapshot = {
      empty: false,
      size: 1,
      docs: [
        {
          id: "wtx-1",
          data: () => ({
            createdAt: { toDate: () => new Date("2026-11-02T09:00:00Z") },
            userId: "u-1",
            type: "refund",
            amount: 40,
            balanceAfter: 140,
            requestId: "req-1",
            description: "Refund",
          }),
        },
      ],
    };
    mocks.collection.mockImplementation((name: string) => {
      expect(name).toBe("walletTransactions");
      return queryChain(mocks.get);
    });
    mocks.get.mockResolvedValue(snapshot);

    const res = await GET(REQUEST_URL("wallet"), context("wallet"));
    const text = await res.text();

    expect(res.status).toBe(200);
    expect(text.split("\r\n")[1]).toContain("refund,40,140");
  });

  it("quotes fields holding commas and quotes, and guards every formula prefix", async () => {
    mockRequestsCollection([
      requestDoc({
        email: "a,b@shipin.test",
        trackingId: 'SHP-"quoted"',
        status: "+SUM(A1)@x",
      }),
    ]);

    const res = await GET(REQUEST_URL("requests"), context("requests"));
    const text = await res.text();
    const row = text.split("\r\n")[1];

    expect(row).toContain('"a,b@shipin.test"');
    expect(row).toContain('"SHP-""quoted"""');
    expect(row).toContain("'+SUM(A1)@x");
  });

  it("accepts native Date and ISO string timestamps, not just Firestore stamps", async () => {
    const snapshot = {
      empty: false,
      size: 2,
      docs: [
        {
          id: "req-date",
          data: () => ({
            createdAt: new Date("2026-11-03T08:00:00Z"),
            status: "delivered",
          }),
        },
        {
          id: "req-string",
          data: () => ({
            createdAt: "2026-11-04T08:00:00.000Z",
            status: "delivered",
          }),
        },
      ],
    };
    mocks.collection.mockReturnValue(queryChain(mocks.get));
    mocks.get.mockResolvedValue(snapshot);

    const res = await GET(REQUEST_URL("requests"), context("requests"));
    const text = await res.text();

    expect(text).toContain("req-date");
    expect(text).toContain("2026-11-03T08:00:00.000Z");
    expect(text).toContain("req-string");
  });

  it("asks Firestore for the window instead of filtering after the read", async () => {
    const whereCalls: unknown[][] = [];
    const chain: Record<string, unknown> = {};
    chain.where = (...args: unknown[]) => {
      whereCalls.push(args);
      return chain;
    };
    for (const method of ["orderBy", "limit", "startAfter"]) {
      chain[method] = () => chain;
    }
    chain.get = async () => page([requestDoc()]);
    mocks.collection.mockReturnValue(chain);

    const res = await GET(
      REQUEST_URL("requests", "?from=2026-10-01&to=2026-12-01"),
      context("requests")
    );

    expect(res.status).toBe(200);
    // The bounds are part of the query, so the database decides what is in the
    // window rather than a second pass over whatever page was read.
    expect(whereCalls).toEqual([
      ["createdAt", ">=", new Date("2026-10-01T00:00:00Z")],
      ["createdAt", "<=", new Date("2026-12-01T23:59:59Z")],
    ]);
    // The window that actually applied is recorded in the audit entry.
    expect(mocks.recordAdminAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: expect.objectContaining({
          from: "2026-10-01T00:00:00.000Z",
          to: "2026-12-01T23:59:59.000Z",
        }),
      })
    );
  });

  it("windows the payments report by payment date, not request creation date", async () => {
    const whereCalls: unknown[][] = [];
    const orderByCalls: unknown[][] = [];
    const chain: Record<string, unknown> = {};
    chain.where = (...args: unknown[]) => {
      whereCalls.push(args);
      return chain;
    };
    chain.orderBy = (...args: unknown[]) => {
      orderByCalls.push(args);
      return chain;
    };
    for (const method of ["limit", "startAfter"]) {
      chain[method] = () => chain;
    }
    chain.get = async () => page([requestDoc()]);
    mocks.collection.mockReturnValue(chain);

    const res = await GET(
      REQUEST_URL("payments", "?from=2026-10-01&to=2026-12-01"),
      context("payments")
    );

    expect(res.status).toBe(200);
    // A payment made in the window belongs in the export even when the request
    // was created before it, and one paid outside the window does not.
    expect(whereCalls).toEqual([
      ["payment.paidAt", ">=", new Date("2026-10-01T00:00:00Z")],
      ["payment.paidAt", "<=", new Date("2026-12-01T23:59:59Z")],
    ]);
    expect(orderByCalls).toEqual([["payment.paidAt"]]);
  });

  it("defaults to the last 92 days when no range is given", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-29T12:00:00.000Z"));

    try {
      const whereCalls: unknown[][] = [];
      const chain: Record<string, unknown> = {};
      chain.where = (...args: unknown[]) => {
        whereCalls.push(args);
        return chain;
      };
      for (const method of ["orderBy", "limit", "startAfter"]) {
        chain[method] = () => chain;
      }
      chain.get = async () => page([requestDoc()]);
      mocks.collection.mockReturnValue(chain);

      const res = await GET(REQUEST_URL("requests"), context("requests"));

      expect(res.status).toBe(200);
      // An export without dates is a quarter of data, not the whole collection.
      expect(whereCalls).toEqual([
        ["createdAt", ">=", new Date("2026-08-29T12:00:00.000Z")],
        ["createdAt", "<=", new Date("2026-11-29T12:00:00.000Z")],
      ]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("refuses a single from bound older than the 92-day ceiling", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-29T12:00:00.000Z"));

    try {
      const res = await GET(
        REQUEST_URL("requests", "?from=2026-01-01"),
        context("requests")
      );

      expect(res.status).toBe(400);
      expect(mocks.collection).not.toHaveBeenCalled();
    } finally {
      vi.useRealTimers();
    }
  });

  it("pages with the last document so a window larger than one page is exported whole", async () => {
    const first = Array.from({ length: 300 }, (_, index) =>
      requestDoc({}, `req-${index + 1}`)
    );
    const second = Array.from({ length: 5 }, (_, index) =>
      requestDoc({}, `req-${301 + index}`)
    );

    const cursors = pagedCollection([first, second]);

    const res = await GET(REQUEST_URL("requests"), context("requests"));
    const text = await res.text();
    const lines = text.split("\r\n");

    expect(res.status).toBe(200);
    // 305 data rows plus the header: the second page reached the file.
    expect(lines).toHaveLength(306);
    expect(text).toContain("req-305");
    // The second page is requested after the first page's last document. A copy
    // of its timestamp as an ISO string sorts past every Firestore Timestamp,
    // which is what emptied page two before.
    expect(cursors).toHaveLength(1);
    expect(cursors[0]).toBe(first[299]);
  });
});
