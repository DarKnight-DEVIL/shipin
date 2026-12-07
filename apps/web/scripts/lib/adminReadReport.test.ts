import { describe, expect, it } from "vitest";

import {
  DEFAULT_DAYS,
  DEFAULT_SAMPLE_RATE,
  KEY_PREFIX,
  collectRows,
  formatReport,
  parseCounterKey,
  toRow,
} from "./adminReadReport.mjs";

const cells = (line: string): string[] => line.trim().split(/\s+/);

describe("parseCounterKey", () => {
  it("splits a counter key into its date and route", () => {
    expect(parseCounterKey(`${KEY_PREFIX}2026-12-01:orders`)).toEqual({
      date: "2026-12-01",
      route: "orders",
    });
  });

  it("accepts digits, underscores and dashes in the route", () => {
    expect(parseCounterKey(`${KEY_PREFIX}2026-12-01:admin_users-v2`)).toEqual({
      date: "2026-12-01",
      route: "admin_users-v2",
    });
  });

  it.each([
    ["a different prefix", "shipin:admin-reads:2026-12-01:orders"],
    ["a short date", `${KEY_PREFIX}2026-12-1:orders`],
    ["a missing route", `${KEY_PREFIX}2026-12-01:`],
    ["an extra segment", `${KEY_PREFIX}2026-12-01:orders:requests`],
  ])("returns null for %s", (_label, key) => {
    expect(parseCounterKey(key)).toBeNull();
  });
});

describe("toRow", () => {
  it("coerces the string values the REST client returns", () => {
    expect(
      toRow("2026-12-01", "orders", {
        requests: "10",
        docs: "8",
        limit: "20",
      })
    ).toEqual({
      date: "2026-12-01",
      route: "orders",
      requests: 10,
      docs: 8,
      limit: 20,
    });
  });

  it("passes numbers through unchanged", () => {
    expect(
      toRow("2026-12-01", "orders", { requests: 3, docs: 1, limit: 10 })
    ).toEqual({
      date: "2026-12-01",
      route: "orders",
      requests: 3,
      docs: 1,
      limit: 10,
    });
  });

  it("treats a missing hash or field as zero", () => {
    const zeros = {
      date: "2026-12-01",
      route: "orders",
      requests: 0,
      docs: 0,
      limit: 0,
    };
    expect(toRow("2026-12-01", "orders", undefined)).toEqual(zeros);
    expect(toRow("2026-12-01", "orders", {})).toEqual(zeros);
    expect(toRow("2026-12-01", "orders", { docs: "4" })).toEqual({
      ...zeros,
      docs: 4,
    });
  });

  it("clamps unreadable and negative values to zero", () => {
    const row = toRow("2026-12-01", "orders", {
      requests: "abc",
      docs: "-5",
      limit: "Infinity",
    });
    expect(row).toEqual({
      date: "2026-12-01",
      route: "orders",
      requests: 0,
      docs: 0,
      limit: 0,
    });
  });
});

describe("formatReport", () => {
  it("explains an empty report instead of printing a header", () => {
    const out = formatReport([]);

    expect(out).toContain("No admin read counters found.");
    expect(out).toContain("ADMIN_READ_METRICS");
    expect(out).not.toContain("DATE");
  });

  it("prints the documented columns and one aligned line per row", () => {
    const out = formatReport(
      [
        {
          date: "2026-12-01",
          route: "orders",
          requests: 10,
          docs: 8,
          limit: 20,
        },
      ],
      { sampleRate: 0.1 }
    );
    const lines = out.split("\n");

    expect(cells(lines[0])).toEqual([
      "DATE",
      "ROUTE",
      "REQUESTS",
      "EST.REQ",
      "DOCS",
      "DOCS/REQ",
      "LIMIT",
      "FILL",
    ]);
    expect(cells(lines[1])).toEqual([
      "2026-12-01",
      "orders",
      "10",
      "100",
      "8",
      "0.8",
      "20",
      "40%",
    ]);
    expect(lines[2]).toBe("-".repeat(83));
    expect(lines[0]).toHaveLength(83);
    expect(lines[1]).toHaveLength(83);
  });

  it("sorts by date, then by route", () => {
    const out = formatReport(
      [
        { date: "2026-12-02", route: "orders", requests: 1, docs: 1, limit: 1 },
        { date: "2026-12-01", route: "users", requests: 1, docs: 1, limit: 1 },
        {
          date: "2026-12-01",
          route: "customers",
          requests: 1,
          docs: 1,
          limit: 1,
        },
      ],
      { sampleRate: 1 }
    );

    expect(
      out
        .split("\n")
        .slice(1, 4)
        .map((line) => cells(line).slice(0, 2))
    ).toEqual([
      ["2026-12-01", "customers"],
      ["2026-12-01", "users"],
      ["2026-12-02", "orders"],
    ]);
  });

  it("totals the rows and averages docs per request over them", () => {
    const out = formatReport(
      [
        { date: "2026-12-01", route: "orders", requests: 3, docs: 2, limit: 5 },
        { date: "2026-12-01", route: "users", requests: 7, docs: 6, limit: 15 },
      ],
      { sampleRate: 1 }
    );
    const total = cells(out.split("\n")[4]);

    expect(total).toEqual(["TOTAL", "10", "10", "8", "0.8", "20", "40%"]);
  });

  it("shows a dash for ratios it cannot divide", () => {
    const out = formatReport(
      [{ date: "2026-12-01", route: "orders", requests: 0, docs: 4, limit: 0 }],
      { sampleRate: 0.1 }
    );

    expect(cells(out.split("\n")[1])).toEqual([
      "2026-12-01",
      "orders",
      "0",
      "0",
      "4",
      "-",
      "0",
      "-",
    ]);
  });

  it("does not scale EST.REQ at a sample rate of one", () => {
    const out = formatReport(
      [{ date: "2026-12-01", route: "orders", requests: 5, docs: 1, limit: 5 }],
      { sampleRate: 1 }
    );

    expect(cells(out.split("\n")[1])[3]).toBe("5");
  });
});

/**
 * A SCAN that pages through `pages` and an HGETALL over an in-memory store:
 * the read loop the script runs, with no client and no network.
 */
function fakeRedis(pages: Array<[string, string[]]>) {
  const store: Record<string, Record<string, string> | undefined> = {
    [`${KEY_PREFIX}2026-12-04:orders`]: {
      requests: "10",
      docs: "8",
      limit: "20",
    },
    [`${KEY_PREFIX}2026-12-05:customers`]: {
      requests: "3",
      docs: "6",
      limit: "10",
    },
    [`${KEY_PREFIX}2026-11-01:users`]: {
      requests: "99",
      docs: "1",
      limit: "1",
    },
  };

  const scanCalls: unknown[][] = [];
  let turn = 0;

  return {
    scanCalls,
    scan: async (cursor: string, options: unknown) => {
      scanCalls.push([cursor, options]);
      return pages[turn++];
    },
    hgetall: async (key: string) => store[key] ?? null,
  };
}

const NOW = new Date("2026-12-06T12:00:00Z");

describe("collectRows", () => {
  it("follows the cursor and keeps only counters inside the window with a live hash", async () => {
    const redis = fakeRedis([
      [
        "7",
        [`${KEY_PREFIX}2026-12-04:orders`, `${KEY_PREFIX}2026-11-01:users`],
      ],
      [
        "0",
        [
          `${KEY_PREFIX}2026-12-05:customers`,
          `${KEY_PREFIX}not-a-date:orders`,
          "shipin:other:2026-12-05:orders",
          `${KEY_PREFIX}2026-12-04:expired`,
        ],
      ],
    ]);

    const rows = await collectRows(redis, { days: 7, now: NOW });

    expect(redis.scanCalls).toEqual([
      ["0", { match: `${KEY_PREFIX}*`, count: 100 }],
      ["7", { match: `${KEY_PREFIX}*`, count: 100 }],
    ]);
    expect(rows).toEqual([
      { date: "2026-12-04", route: "orders", requests: 10, docs: 8, limit: 20 },
      {
        date: "2026-12-05",
        route: "customers",
        requests: 3,
        docs: 6,
        limit: 10,
      },
    ]);
  });

  it("feeds the table from what the loop read", async () => {
    const redis = fakeRedis([
      [
        "0",
        [`${KEY_PREFIX}2026-12-04:orders`, `${KEY_PREFIX}2026-12-05:customers`],
      ],
    ]);

    const out = formatReport(await collectRows(redis, { days: 7, now: NOW }), {
      sampleRate: 0.1,
    }).split("\n");

    expect(cells(out[0])).toEqual([
      "DATE",
      "ROUTE",
      "REQUESTS",
      "EST.REQ",
      "DOCS",
      "DOCS/REQ",
      "LIMIT",
      "FILL",
    ]);
    expect(cells(out[1])).toEqual([
      "2026-12-04",
      "orders",
      "10",
      "100",
      "8",
      "0.8",
      "20",
      "40%",
    ]);
    expect(cells(out[2])).toEqual([
      "2026-12-05",
      "customers",
      "3",
      "30",
      "6",
      "2.0",
      "10",
      "60%",
    ]);
    expect(cells(out[4])).toEqual([
      "TOTAL",
      "13",
      "130",
      "14",
      "1.1",
      "30",
      "47%",
    ]);
  });

  it("returns no rows when nothing under the prefix matches", async () => {
    const redis = fakeRedis([["0", ["unrelated:key"]]]);

    await expect(collectRows(redis, { days: 1, now: NOW })).resolves.toEqual(
      []
    );
  });
});

describe("report defaults", () => {
  it("keeps the sample rate and day window the script documents", () => {
    expect(DEFAULT_SAMPLE_RATE).toBe(0.1);
    expect(DEFAULT_DAYS).toBe(14);
  });
});
