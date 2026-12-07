/**
 * Everything `scripts/admin-read-report.mjs` does except argument/env handling
 * and printing: key parsing, the SCAN → HGETALL read loop, hash coercion and
 * the table. Split out so the vitest suite can drive the populated path
 * against a fake client; the script owns only the real client and the console.
 */

export const KEY_PREFIX = "shipin:admin-read:";

const KEY_PATTERN =
  /^shipin:admin-read:(\d{4}-\d{2}-\d{2}):([a-z][a-z0-9_-]*)$/;

/** Matches DEFAULT_ADMIN_READ_SAMPLE_RATE in src/lib/adminReadMetrics.ts. */
export const DEFAULT_SAMPLE_RATE = 0.1;

/** Default history window; the hashes expire after 14 days anyway. */
export const DEFAULT_DAYS = 14;

/** Parse `shipin:admin-read:{date}:{route}`; null for anything else. */
export function parseCounterKey(key) {
  const match = KEY_PATTERN.exec(key);
  return match ? { date: match[1], route: match[2] } : null;
}

/**
 * One hash → one row. Values may arrive as strings (REST) or numbers (client
 * deserialisation), and an unreadable field must not poison the report.
 */
export function toRow(date, route, hash) {
  const count = (field) => {
    const raw = hash?.[field];
    const value = typeof raw === "number" ? raw : Number(raw ?? 0);
    return Number.isFinite(value) && value > 0 ? value : 0;
  };

  return {
    date,
    route,
    requests: count("requests"),
    docs: count("docs"),
    limit: count("limit"),
  };
}

/** Every key the counter writes, across all pages of the SCAN cursor. */
async function scanKeys(redis) {
  const keys = [];
  let cursor = "0";

  do {
    const [next, batch] = await redis.scan(cursor, {
      match: `${KEY_PREFIX}*`,
      count: 100,
    });
    cursor = String(next);
    keys.push(...batch);
  } while (cursor !== "0");

  return keys;
}

/**
 * One row per counter hash inside the day window.
 *
 * A key that is not a counter, or that falls before `days`, is skipped before
 * the HGETALL; a key whose hash has expired in between is skipped after it.
 */
export async function collectRows(
  redis,
  { days = DEFAULT_DAYS, now = new Date() } = {}
) {
  const cutoff = new Date(now.getTime() - days * 24 * 60 * 60 * 1000)
    .toISOString()
    .slice(0, 10);

  const rows = [];

  for (const key of await scanKeys(redis)) {
    const parsed = parseCounterKey(key);
    if (!parsed || parsed.date < cutoff) continue;

    const hash = await redis.hgetall(key);
    if (!hash) continue;

    rows.push(toRow(parsed.date, parsed.route, hash));
  }

  return rows;
}

function pad(value, width, align = "left") {
  const text = String(value);
  return align === "right" ? text.padStart(width) : text.padEnd(width);
}

/**
 * Render the rows as a table plus a total.
 *
 * `sampleRate` only affects EST.REQ: the recorded counts are sampled, so the
 * total has to be scaled. The docs-per-request ratio needs no scaling. The
 * caller clamps it to (0, 1]; this only defaults it when omitted.
 */
export function formatReport(rows, { sampleRate = DEFAULT_SAMPLE_RATE } = {}) {
  if (rows.length === 0) {
    return [
      "No admin read counters found.",
      "",
      'If you expected some: ADMIN_READ_METRICS must be "1" in the environment',
      "that served the admin pages, and the hashes expire after 14 days.",
    ].join("\n");
  }

  const sorted = [...rows].sort(
    (a, b) => a.date.localeCompare(b.date) || a.route.localeCompare(b.route)
  );

  const lines = [
    pad("DATE", 12) +
      pad("ROUTE", 12) +
      pad("REQUESTS", 10, "right") +
      pad("EST.REQ", 10, "right") +
      pad("DOCS", 10, "right") +
      pad("DOCS/REQ", 11, "right") +
      pad("LIMIT", 10, "right") +
      pad("FILL", 8, "right"),
  ];

  const totals = { requests: 0, docs: 0, limit: 0 };

  for (const row of sorted) {
    totals.requests += row.requests;
    totals.docs += row.docs;
    totals.limit += row.limit;

    lines.push(
      pad(row.date, 12) +
        pad(row.route, 12) +
        pad(row.requests, 10, "right") +
        pad(Math.round(row.requests / sampleRate), 10, "right") +
        pad(row.docs, 10, "right") +
        pad(
          row.requests > 0 ? (row.docs / row.requests).toFixed(1) : "-",
          11,
          "right"
        ) +
        pad(row.limit, 10, "right") +
        pad(
          row.limit > 0 ? `${Math.round((row.docs / row.limit) * 100)}%` : "-",
          8,
          "right"
        )
    );
  }

  lines.push("-".repeat(83));
  lines.push(
    pad("TOTAL", 24) +
      pad(totals.requests, 10, "right") +
      pad(Math.round(totals.requests / sampleRate), 10, "right") +
      pad(totals.docs, 10, "right") +
      pad(
        totals.requests > 0 ? (totals.docs / totals.requests).toFixed(1) : "-",
        11,
        "right"
      ) +
      pad(totals.limit, 10, "right") +
      pad(
        totals.limit > 0
          ? `${Math.round((totals.docs / totals.limit) * 100)}%`
          : "-",
        8,
        "right"
      )
  );

  lines.push("");
  lines.push(
    `Sample rate ${sampleRate} — REQUESTS is what was recorded; EST.REQ scales it by 1/rate.`
  );

  return lines.join("\n");
}
