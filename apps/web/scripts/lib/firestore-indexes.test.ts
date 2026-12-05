/**
 * Tests for the Firestore index analysis.
 *
 * Each case here is a shape that lives in this codebase: the gate used to call
 * the equality-only ones missing indexes (they are served by the automatic
 * single-field indexes) while verifying none of the real filter+order ones.
 */

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, it, expect } from "vitest";

import {
  blankComments,
  compositeFieldCount,
  indexCovers,
  readQueries,
  requirementsFor,
  singleFieldIndexEntries,
} from "./firestore-indexes.mjs";

const requirements = (source: string) =>
  readQueries(source).sites.flatMap((site) => requirementsFor(site));

describe("the notifications page", () => {
  it("keeps both filtered queries statically visible to the gate", () => {
    // The gate can only require an index for a filter it can read. Splicing the
    // chip into the query at runtime hides it: the requirement disappears, and
    // the two declared indexes stop being checked against anything.
    const source = readFileSync(
      fileURLToPath(
        new URL(
          "../../src/features/notifications/client/index.ts",
          import.meta.url
        )
      ),
      "utf8"
    );

    const derived = requirements(source).map(
      (requirement) =>
        `${[...requirement.equals].sort().join("+")}/${requirement.order.field}:${requirement.order.direction}`
    );

    expect(derived).toContain("type+userId/createdAt:DESCENDING");
    expect(derived).toContain("read+userId/createdAt:DESCENDING");
  });
});

describe("readQueries", () => {
  it("requires nothing for an equality-only lookup", () => {
    // api/admin/users: role == "admin", no ordering.
    const source = `
      const admins = await adminDb.collection("users").where("role", "==", "admin").get();
    `;

    expect(requirements(source)).toEqual([]);
  });

  it("requires nothing for a nested-field equality lookup", () => {
    // shipments/trackingSync: tracking.internalTrackingId == id, limit(1).
    const source = `
      const byInternalId = await adminDb
        .collection("requests")
        .where("tracking.internalTrackingId", "==", trackingId)
        .limit(1)
        .get();
    `;

    expect(requirements(source)).toEqual([]);
  });

  it("requires nothing for a document-id lookup", () => {
    // shipments/shipments: where("__name__", "in", requestIds).
    const source = `
      const q = query(
        collection(db, "requests").withConverter(requestConverter),
        where("__name__", "in", requestIds)
      );
    `;

    expect(requirements(source)).toEqual([]);
  });

  it("requires nothing for an order with no filter", () => {
    const source = `const q = adminDb.collection("supportTickets").orderBy("createdAt", "desc");`;

    expect(requirements(source)).toEqual([]);
  });

  it("requires an index for a filter combined with an order", () => {
    // requests/subscribeToRequests.
    const source = `
      const q = query(
        collection(db, "requests"),
        where("userId", "==", userId),
        orderBy("createdAt", "desc"),
        limit(200)
      );
    `;

    expect(requirements(source)).toEqual([
      expect.objectContaining({
        collection: "requests",
        equals: ["userId"],
        order: { field: "createdAt", direction: "DESCENDING" },
      }),
    ]);
  });

  it("keeps an order chained onto an earlier query() with its filters", () => {
    // requests/getRequests builds the query in two statements.
    const source = `
      let q = query(collection(db, "requests"), where("userId", "==", userId));
      q = query(q, orderBy("createdAt", "desc"));
    `;

    expect(requirements(source)).toEqual([
      expect.objectContaining({
        collection: "requests",
        equals: ["userId"],
        order: { field: "createdAt", direction: "DESCENDING" },
      }),
    ]);
  });

  it("follows constraints assembled into an array before the collection is named", () => {
    // shipments/getUserShipmentsPage.
    const source = `
      const constraints: QueryConstraint[] = [
        where("userId", "==", userId),
        orderBy("createdAt", "desc"),
        limit(pageSize),
      ];

      const q = query(
        collection(db, "shipments").withConverter(shipmentConverter),
        ...constraints
      );
    `;

    expect(requirements(source)).toEqual([
      expect.objectContaining({
        collection: "shipments",
        equals: ["userId"],
        order: { field: "createdAt", direction: "DESCENDING" },
      }),
    ]);
  });

  it("keeps each query with its own collection", () => {
    const source = `
      const a = query(
        collection(db, "requests"),
        where("userId", "==", userId),
        orderBy("createdAt", "desc")
      );
      const b = query(
        collection(db, "supportMessages"),
        where("ticketId", "==", ticketId),
        orderBy("createdAt", "asc")
      );
    `;

    expect(requirements(source)).toEqual([
      expect.objectContaining({
        collection: "requests",
        equals: ["userId"],
        order: { field: "createdAt", direction: "DESCENDING" },
      }),
      expect.objectContaining({
        collection: "supportMessages",
        equals: ["ticketId"],
        order: { field: "createdAt", direction: "ASCENDING" },
      }),
    ]);
  });

  it("treats a range as the ordering field", () => {
    const source = `
      const q = adminDb
        .collection("requests")
        .where("status", "==", "paid")
        .where("createdAt", ">=", since);
    `;

    expect(requirements(source)).toEqual([
      expect.objectContaining({
        collection: "requests",
        equals: ["status"],
        order: { field: "createdAt", direction: "ASCENDING" },
      }),
    ]);
  });

  it("ignores a query quoted in a comment", () => {
    const source = `
      /*
       * Only a literal orderBy(field, direction) can be checked.
       */
      const q = adminDb.collection("users").where("role", "==", "admin");
    `;

    const analysis = readQueries(source);

    expect(analysis.unverified).toEqual([]);
    expect(analysis.sites.flatMap((site) => requirementsFor(site))).toEqual([]);
  });

  it("reports a filter it cannot read instead of guessing", () => {
    const source = `const q = adminDb.collection("requests").where(sortField, "==", value);`;

    expect(readQueries(source).unverified).toEqual(["where(<dynamic field>)"]);
  });

  it("does not mistake an interface method signature for a query", () => {
    // api/admin/compliance/retention/purge declares the query shape it uses so
    // its `as` casts stay honest. Those two signature lines used to be reported
    // as unreadable filters forever, which is what "2 calls could not be read"
    // meant in the gate output.
    const source = `
      interface FirebaseQuery {
        where(field: string, op: string, value: unknown): FirebaseQuery;
        orderBy(field: string, direction: "asc" | "desc"): FirebaseQuery;
      }
      const q = adminDb
        .collection("requests")
        .where("deliveredAt", "<=", cutoff)
        .orderBy("deliveredAt", "asc");
    `;

    const analysis = readQueries(source);

    // The point of the case: the two signature lines contribute nothing.
    expect(analysis.unverified).toEqual([]);
    expect(analysis.sites.map((site) => site.collection)).toEqual(["requests"]);
  });
});

describe("blankComments", () => {
  it("keeps offsets and leaves string contents alone", () => {
    const source = `const a = "https://example.test/x"; // trailing\nconst b = 1;`;
    const blanked = blankComments(source);

    expect(blanked).toHaveLength(source.length);
    expect(blanked).toContain("https://example.test/x");
    expect(blanked).not.toContain("trailing");
  });
});

describe("indexCovers", () => {
  const requirement = {
    collection: "requests",
    equals: ["userId"],
    order: { field: "createdAt", direction: "DESCENDING" },
  };

  const index = (
    fields: Array<{ fieldPath: string; order?: string }>,
    group = "requests"
  ) => ({
    collectionGroup: group,
    fields,
  });

  it("accepts the declared filter-then-order shape", () => {
    expect(
      indexCovers(
        requirement,
        index([
          { fieldPath: "userId", order: "ASCENDING" },
          { fieldPath: "createdAt", order: "DESCENDING" },
          { fieldPath: "__name__", order: "ASCENDING" },
        ])
      )
    ).toBe(true);
  });

  it("rejects the wrong direction, collection or field order", () => {
    expect(
      indexCovers(
        requirement,
        index([
          { fieldPath: "userId", order: "ASCENDING" },
          { fieldPath: "createdAt", order: "ASCENDING" },
        ])
      )
    ).toBe(false);
    expect(
      indexCovers(
        requirement,
        index(
          [
            { fieldPath: "userId", order: "ASCENDING" },
            { fieldPath: "createdAt", order: "DESCENDING" },
          ],
          "shipments"
        )
      )
    ).toBe(false);
    expect(
      indexCovers(
        requirement,
        index([
          { fieldPath: "createdAt", order: "DESCENDING" },
          { fieldPath: "userId", order: "ASCENDING" },
        ])
      )
    ).toBe(false);
  });
});

describe("single-field queries", () => {
  // `firebase deploy --only firestore:indexes` answers HTTP 400 for a one-field
  // entry ("this index is not necessary, configure using single field index
  // controls"), and Firestore serves these queries from the automatic
  // single-field indexes. Demanding one broke the deploy, so they must never
  // reach firestore.indexes.json.

  it("requires nothing for an order alone", () => {
    const source = `
      adminDb.collection("requests").orderBy("deliveredAt", "asc").limit(20).get()
    `;

    expect(requirements(source)).toEqual([]);
  });

  it("requires nothing for a range filter with no ordering", () => {
    const source = `
      adminDb
        .collection("supportTickets")
        .where("resolvedAt", ">=", cutoff)
        .get()
    `;

    expect(requirements(source)).toEqual([]);
  });

  it("requires nothing when the filter and the order are the same field", () => {
    // The shape that slips through: it reads as "a filter and an order" but
    // collapses to one field, which is still a single-field query.
    const source = `
      adminDb
        .collection("walletTopupOrders")
        .where("completedAt", ">=", since)
        .orderBy("completedAt", "asc")
        .get()
    `;

    expect(requirements(source)).toEqual([]);
  });

  it("requires nothing for array-contains ordered by the same field", () => {
    const source = `
      adminDb
        .collection("requests")
        .where("payment.paidAt", "!=", null)
        .orderBy("payment.paidAt", "asc")
        .get()
    `;

    expect(requirements(source)).toEqual([]);
  });

  it("still requires an index across two distinct fields", () => {
    const source = `
      adminDb
        .collection("requests")
        .where("userId", "==", uid)
        .orderBy("deliveredAt", "desc")
        .get()
    `;

    const needed = requirements(source);

    expect(needed).toHaveLength(1);
    expect(compositeFieldCount(needed[0])).toBe(2);
  });

  it("never reports a requirement a composite index cannot express", () => {
    // Guards the whole class, not one shape: every requirement this gate emits
    // must span at least two fields.
    const source = `
      adminDb.collection("requests").orderBy("deliveredAt", "asc").get();
      adminDb.collection("requests").where("status", "==", "paid").get();
      adminDb.collection("requests").where("status", "==", "paid").orderBy("status", "asc").get();
      adminDb.collection("requests").where("userId", "==", uid).orderBy("createdAt", "desc").get();
    `;

    for (const requirement of requirements(source)) {
      expect(compositeFieldCount(requirement)).toBeGreaterThanOrEqual(2);
    }
  });
});

describe("singleFieldIndexEntries", () => {
  const entry = (
    collectionGroup: string,
    fields: Array<[string, string?]>
  ) => ({
    collectionGroup,
    queryScope: "COLLECTION",
    fields: fields.map(([fieldPath, order]) => ({
      fieldPath,
      ...(order ? { order } : {}),
    })),
  });

  it("flags a one-field entry, which the deploy refuses", () => {
    const offenders = singleFieldIndexEntries([
      entry("requests", [["deliveredAt", "ASCENDING"]]),
    ]);

    expect(offenders).toHaveLength(1);
  });

  it("flags a single field propped up by __name__", () => {
    // __name__ is the key every composite index carries; it is not a second
    // field, so this is still a single-field index.
    const offenders = singleFieldIndexEntries([
      entry("requests", [
        ["deliveredAt", "ASCENDING"],
        ["__name__", "ASCENDING"],
      ]),
    ]);

    expect(offenders).toHaveLength(1);
  });

  it("accepts two-field and three-field entries", () => {
    const offenders = singleFieldIndexEntries([
      entry("paypalPaymentOrders", [
        ["status", "ASCENDING"],
        ["createdAt", "ASCENDING"],
      ]),
      entry("requests", [
        ["userId", "ASCENDING"],
        ["createdAt", "DESCENDING"],
        ["__name__", "DESCENDING"],
      ]),
    ]);

    expect(offenders).toEqual([]);
  });
});
