#!/usr/bin/env node
/**
 * Print the sampled admin read counters written by `recordAdminRead()`.
 *
 * The counters answer one question: is the admin console reading enough
 * Firestore documents to justify a cache? They live in one Redis hash per route
 * per UTC day, `shipin:admin-read:{YYYY-MM-DD}:{requests|customers|users}`, with
 * fields `requests`, `docs` and `limit`. This script reads them with SCAN and
 * prints a table, so the numbers can be evaluated without opening a console.
 *
 * Usage:
 *   npm run report:admin-read        # last 14 days
 *   npm run report:admin-read -- 7   # last 7 days
 *
 * Reads `UPSTASH_REDIS_REST_URL` / `UPSTASH_REDIS_REST_TOKEN` (the npm script
 * loads `.env.local`), and `ADMIN_READ_METRICS_SAMPLE_RATE` so the estimated
 * total can be derived from the sampled count.
 *
 * Columns:
 *   REQUESTS  sampled requests recorded for this route and day
 *   EST.REQ   REQUESTS scaled by 1/rate — the estimated real volume
 *   DOCS      Firestore documents those pages returned
 *   DOCS/REQ  average page fullness; compare with the route's page cap (100)
 *   LIMIT     sum of requested page sizes
 *   FILL      DOCS / LIMIT — how much of each requested page was actually used
 *
 * Read-only: it never deletes or extends a key.
 *
 * Key parsing, the SCAN → HGETALL loop and the table live in
 * `lib/adminReadReport.mjs`, where `adminReadReport.test.ts` drives them
 * against a fake client; this file owns only the arguments, the real client
 * and the console.
 */

import { pathToFileURL } from "node:url";

import { Redis } from "@upstash/redis";

import {
  DEFAULT_DAYS,
  DEFAULT_SAMPLE_RATE,
  collectRows,
  formatReport,
} from "./lib/adminReadReport.mjs";

/** Keep the useful part of a fetch failure (Node hides the code in `cause`). */
function describeError(error) {
  if (!(error instanceof Error)) return String(error);
  const code = error.cause?.code ?? error.cause?.message;
  return code ? `${error.message} (${code})` : error.message;
}

async function main() {
  const daysArg = process.argv[2];
  let days = DEFAULT_DAYS;

  if (daysArg !== undefined) {
    const parsed = Number.parseInt(daysArg, 10);
    if (!Number.isFinite(parsed) || parsed <= 0) {
      console.error("❌ The day window must be a positive number.");
      process.exit(1);
    }
    days = parsed;
  }

  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;

  if (!url || !token || !url.startsWith("https://")) {
    console.error(
      "❌ UPSTASH_REDIS_REST_URL (https) and UPSTASH_REDIS_REST_TOKEN are required."
    );
    process.exit(1);
  }

  const configuredRate = Number(
    process.env.ADMIN_READ_METRICS_SAMPLE_RATE ?? DEFAULT_SAMPLE_RATE
  );
  const sampleRate =
    Number.isFinite(configuredRate) && configuredRate > 0
      ? Math.min(1, configuredRate)
      : DEFAULT_SAMPLE_RATE;

  const redis = new Redis({ url, token });

  let rows;
  try {
    rows = await collectRows(redis, { days });
  } catch (error) {
    console.error(`❌ Could not read Redis: ${describeError(error)}`);
    process.exit(1);
  }

  console.log(
    `Admin read counters — last ${days} day(s), sample rate ${sampleRate}`
  );
  console.log("");
  console.log(formatReport(rows, { sampleRate }));
}

// Only run when executed, so tests and one-off imports can use the helpers.
// `pathToFileURL` keeps this correct on Windows (drive letters are not a URL).
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
