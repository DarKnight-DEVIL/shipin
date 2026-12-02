/**
 * Migration 008: strip the operator's email from customer-readable fields.
 *
 * The migration only ever deletes fields (or rewrites `partialRefunds` without
 * the email), so the tests pin what it targets, what it leaves alone (uids,
 * amounts, other fields), that both collections are covered, and that a dry
 * run writes nothing.
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("firebase-admin/firestore", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("firebase-admin/firestore")>();
  return {
    ...actual,
    FieldValue: { ...actual.FieldValue, delete: () => "__DELETE__" },
  };
});

import {
  name,
  up,
} from "./008-strip-operator-email-from-customer-readable-fields";

type FakeDoc = { id: string; data: Record<string, unknown> };

function fakeFirestore(
  collections: Record<string, FakeDoc[]>,
  options: { failOn?: string } = {}
) {
  const updates: {
    collection: string;
    id: string;
    patch: Record<string, unknown>;
  }[] = [];

  const applyPatch = (row: FakeDoc, patch: Record<string, unknown>) => {
    for (const [key, value] of Object.entries(patch)) {
      if (value === "__DELETE__") {
        // Support dotted paths: "a.b" deletes the nested key.
        const [head, ...rest] = key.split(".");
        if (rest.length > 0) {
          const parent = row.data[head] as Record<string, unknown> | undefined;
          if (parent) delete parent[rest.join(".")];
        } else {
          delete row.data[key];
        }
      } else {
        row.data[key] = value;
      }
    }
  };

  const makeCollection = (collectionName: string, rows: FakeDoc[]) => {
    let pageSize: number | undefined;
    let after: string | undefined;

    const query = {
      orderBy: () => query,
      limit: (size: number) => {
        pageSize = size;
        return query;
      },
      startAfter: (ref: { id: string }) => {
        after = ref.id;
        return query;
      },
      get: async () => {
        let page = [...rows];
        if (after) {
          const index = page.findIndex((row) => row.id === after);
          if (index >= 0) page = page.slice(index + 1);
        }
        if (pageSize !== undefined) page = page.slice(0, pageSize);

        return {
          empty: page.length === 0,
          size: page.length,
          docs: page.map((row) => ({
            id: row.id,
            data: () => row.data,
            ref: {
              update: async (patch: Record<string, unknown>) => {
                if (options.failOn === `${collectionName}/${row.id}`)
                  throw new Error("write refused");
                updates.push({ collection: collectionName, id: row.id, patch });
                applyPatch(row, patch);
              },
            },
          })),
        };
      },
    };
    return query;
  };

  return {
    db: {
      collection(collectionName: string) {
        const rows = collections[collectionName];
        if (!rows) throw new Error(`unexpected collection: ${collectionName}`);
        return {
          ...makeCollection(collectionName, rows),
          doc: (id: string) => ({ id }),
        };
      },
    } as never,
    updates,
  };
}

describe("008-strip-operator-email-from-customer-readable-fields", () => {
  it("strips the wallet ledger row, the offer and the refund entries", async () => {
    const { db, updates } = fakeFirestore({
      walletTransactions: [
        {
          id: "tx-1",
          data: {
            userId: "user-1",
            amount: 20,
            createdBy: "admin-1",
            createdByEmail: "operator@shipin.test",
          },
        },
      ],
      requests: [
        {
          id: "req-1",
          data: {
            userId: "user-1",
            partialRefundOffer: {
              id: "offer-1",
              amount: 40,
              createdBy: "admin-1",
              createdByEmail: "operator@shipin.test",
            },
            partialRefunds: [
              {
                id: "refund-1",
                amount: 20,
                createdBy: "admin-1",
                createdByEmail: "operator@shipin.test",
              },
            ],
          },
        },
      ],
    });

    const result = await up(db, 100, false);

    expect(result).toEqual({ processed: 2, failed: 0 });
    expect(updates).toEqual([
      {
        collection: "walletTransactions",
        id: "tx-1",
        patch: { createdByEmail: "__DELETE__" },
      },
      {
        collection: "requests",
        id: "req-1",
        patch: {
          "partialRefundOffer.createdByEmail": "__DELETE__",
          partialRefunds: [
            { id: "refund-1", amount: 20, createdBy: "admin-1" },
          ],
        },
      },
    ]);
  });

  it("leaves the uid, amounts and untouched documents alone", async () => {
    const requests: FakeDoc[] = [
      {
        id: "req-clean",
        data: {
          userId: "user-1",
          partialRefundOffer: { id: "offer-1", createdBy: "admin-1" },
          partialRefunds: [{ id: "refund-1", createdBy: "admin-1" }],
        },
      },
    ];
    const { db, updates } = fakeFirestore({
      walletTransactions: [],
      requests,
    });

    await up(db, 100, false);

    // A document with nothing to strip is not rewritten at all.
    expect(updates).toEqual([]);
    expect(requests[0].data).toEqual({
      userId: "user-1",
      partialRefundOffer: { id: "offer-1", createdBy: "admin-1" },
      partialRefunds: [{ id: "refund-1", createdBy: "admin-1" }],
    });
  });

  it("strips only the offending entry of a mixed partialRefunds array", async () => {
    const requests: FakeDoc[] = [
      {
        id: "req-1",
        data: {
          partialRefunds: [
            { id: "refund-1", createdBy: "admin-1" },
            {
              id: "refund-2",
              createdBy: "admin-2",
              createdByEmail: "older-operator@shipin.test",
            },
          ],
        },
      },
    ];
    const { db, updates } = fakeFirestore({
      walletTransactions: [],
      requests,
    });

    await up(db, 100, false);

    expect(updates).toEqual([
      {
        collection: "requests",
        id: "req-1",
        patch: {
          partialRefunds: [
            { id: "refund-1", createdBy: "admin-1" },
            { id: "refund-2", createdBy: "admin-2" },
          ],
        },
      },
    ]);
  });

  it("writes nothing on a dry run", async () => {
    const { db, updates } = fakeFirestore({
      walletTransactions: [
        { id: "tx-1", data: { createdByEmail: "operator@shipin.test" } },
      ],
      requests: [
        {
          id: "req-1",
          data: {
            partialRefundOffer: { createdByEmail: "operator@shipin.test" },
          },
        },
      ],
    });

    const result = await up(db, 100, true);

    expect(result).toEqual({ processed: 2, failed: 0 });
    expect(updates).toEqual([]);
  });

  it("pages through both collections with the cursor", async () => {
    const { db, updates } = fakeFirestore({
      walletTransactions: [
        { id: "tx-1", data: { createdByEmail: "a@shipin.test" } },
        { id: "tx-2", data: { createdBy: "admin-1" } },
        { id: "tx-3", data: { createdByEmail: "c@shipin.test" } },
      ],
      requests: [
        {
          id: "req-1",
          data: { partialRefundOffer: { createdByEmail: "o@shipin.test" } },
        },
        { id: "req-2", data: { status: "purchased" } },
        {
          id: "req-3",
          data: { partialRefunds: [{ createdByEmail: "o@shipin.test" }] },
        },
      ],
    });

    const result = await up(db, 2, false);

    expect(result).toEqual({ processed: 6, failed: 0 });
    expect(
      updates.map((update) => `${update.collection}/${update.id}`)
    ).toEqual([
      "walletTransactions/tx-1",
      "walletTransactions/tx-3",
      "requests/req-1",
      "requests/req-3",
    ]);
  });

  it("counts a refused write and keeps going", async () => {
    const { db, updates } = fakeFirestore(
      {
        walletTransactions: [
          { id: "tx-1", data: { createdByEmail: "a@shipin.test" } },
          { id: "tx-2", data: { createdByEmail: "b@shipin.test" } },
        ],
        requests: [],
      },
      { failOn: "walletTransactions/tx-1" }
    );

    const result = await up(db, 100, false);

    expect(result).toEqual({ processed: 2, failed: 1 });
    expect(updates.map((update) => update.id)).toEqual(["tx-2"]);
  });

  it("exports the name the runner records", () => {
    expect(name).toBe("008-strip-operator-email-from-customer-readable-fields");
  });
});
