/**
 * `POST /api/admin/errors/watch` - threshold check over tracked server errors.
 *
 * The routes that carry money already page the operator channel per failure
 * class through `captureServerError`, but a pattern is not a failure class:
 * three different capture 5xx in ten minutes page three times and read like
 * noise, and a *repeat* of one signature-verification failure is an incident
 * even though each occurrence looks small. This route reads the same Redis
 * counters `/api/health` reports and applies the thresholds from
 * docs/OPERATIONS.md ("Alerts still missing", item 1) to them:
 *
 *   - `PAYPAL_CAPTURE_ORDER_5XX` - any PayPal-side failure or unhandled
 *     exception answering the capture route;
 *   - `PAYPAL_WEBHOOK_INVALID_SIGNATURE` - signed webhook bodies whose
 *     verification failed.
 *
 * Fail-closed: when the shared store cannot be read the route answers 500, not
 * 200, because "no breaches" on an unreadable store is exactly how the outage
 * this watch exists for would hide. The cron workflow turns any non-2xx into a
 * Discord page, and a skipped run goes stale in `/api/health` like the others.
 *
 * The window is the counter window itself: two five-minute buckets, ten
 * minutes. Thresholds are absolute counts, not a percentage - capture volume
 * is per payment, so a 2% rate would read as "0 or 1 events" almost every
 * night, and a denominator would mean a counter write on the hottest money
 * path. Revisit when request metrics land (backlog item 4).
 */

import { NextRequest, NextResponse } from "next/server";

import { verifyCronRequest } from "@/lib/cronAuth";
import { readErrorCounts, type ErrorCountStatus } from "@/lib/errorTracking";
import { getRateLimitStoreStatus } from "@/lib/redisRateLimiter";
import { withCronHeartbeat } from "@/lib/cronHeartbeat";
import { withErrorHandler } from "@/utils/errors";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** The counters live in two five-minute buckets. */
const WINDOW_MINUTES = 10;

const CODES = {
  capture5xx: "PAYPAL_CAPTURE_ORDER_5XX",
  webhookSignature: "PAYPAL_WEBHOOK_INVALID_SIGNATURE",
  email: "EMAIL_PROVIDER_FAILURE",
  whatsapp: "WHATSAPP_PROVIDER_FAILURE",
} as const;

const DEFAULT_THRESHOLDS = {
  capture5xx: 2,
  webhookSignature: 2,
  // The backlog is explicit for the delivery providers: alert on *any* 5xx.
  // Unlike capture-order, mail and WhatsApp volume is per message and a single
  // provider failure is already delivery the customer did not get.
  email: 1,
  whatsapp: 1,
  // A production deployment without a shared store fails every rate limit
  // open, and it is the one Redis outage the runtime store-outage alert cannot
  // catch: with no store configured there are no store errors to accumulate.
  storeMissing: 1,
};

function threshold(name: string, fallback: number): number {
  const raw = process.env[name];
  if (!raw) return fallback;

  const parsed = Number(raw);
  if (!Number.isInteger(parsed) || parsed < 1) {
    console.error(
      `[Cron] ${name}=${raw} is not a positive integer; using ${fallback}.`
    );
    return fallback;
  }
  return parsed;
}

interface Breach {
  code: string;
  count: number;
  threshold: number;
  meaning: string;
}

function findBreaches(counts: ErrorCountStatus): Breach[] {
  const captureThreshold = threshold(
    "ERROR_WATCH_CAPTURE_5XX_THRESHOLD",
    DEFAULT_THRESHOLDS.capture5xx
  );
  const signatureThreshold = threshold(
    "ERROR_WATCH_WEBHOOK_SIGNATURE_THRESHOLD",
    DEFAULT_THRESHOLDS.webhookSignature
  );

  const breaches: Breach[] = [];
  const captureCount = counts.byCode[CODES.capture5xx] ?? 0;
  if (captureCount >= captureThreshold) {
    breaches.push({
      code: CODES.capture5xx,
      count: captureCount,
      threshold: captureThreshold,
      meaning: "capture-order answered 5xx this often in 10 minutes",
    });
  }

  const signatureCount = counts.byCode[CODES.webhookSignature] ?? 0;
  if (signatureCount >= signatureThreshold) {
    breaches.push({
      code: CODES.webhookSignature,
      count: signatureCount,
      threshold: signatureThreshold,
      meaning:
        "PayPal webhook signature verifications failed this often in 10 minutes",
    });
  }

  const emailThreshold = threshold(
    "ERROR_WATCH_EMAIL_THRESHOLD",
    DEFAULT_THRESHOLDS.email
  );
  const emailCount = counts.byCode[CODES.email] ?? 0;
  if (emailCount >= emailThreshold) {
    breaches.push({
      code: CODES.email,
      count: emailCount,
      threshold: emailThreshold,
      meaning:
        "emails the app tried to send did not go out this often in 10 minutes",
    });
  }

  const whatsappThreshold = threshold(
    "ERROR_WATCH_WHATSAPP_THRESHOLD",
    DEFAULT_THRESHOLDS.whatsapp
  );
  const whatsappCount = counts.byCode[CODES.whatsapp] ?? 0;
  if (whatsappCount >= whatsappThreshold) {
    breaches.push({
      code: CODES.whatsapp,
      count: whatsappCount,
      threshold: whatsappThreshold,
      meaning:
        "WhatsApp provider 5xx or network failures this often in 10 minutes",
    });
  }

  /*
   * The store-missing check is config, not a counter: it either holds or it
   * does not, and paging for it every fifteen minutes is correct - an
   * unmetered deployment is not a state to sit in. A store that is configured
   * but failing is covered twice over: the runtime store-outage alert (ten
   * store errors in five minutes) and this route's own COUNTS_UNREADABLE.
   */
  const store = getRateLimitStoreStatus();
  if (store.degraded) {
    breaches.push({
      code: "RATE_LIMIT_STORE_MISSING",
      count: 1,
      threshold: threshold(
        "ERROR_WATCH_STORE_MISSING_THRESHOLD",
        DEFAULT_THRESHOLDS.storeMissing
      ),
      meaning:
        "production is running without a shared rate-limit store; every API limit is currently unenforced",
    });
  }

  return breaches;
}

const watchErrors = withErrorHandler(async (request: NextRequest) => {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error("[Cron] CRON_SECRET not configured; error watch refused.");
    return NextResponse.json(
      { success: false, error: "Cron not configured.", code: "CONFIG_ERROR" },
      { status: 500, headers: NO_STORE }
    );
  }

  if (!(await verifyCronRequest(request, cronSecret))) {
    return NextResponse.json(
      { success: false, error: "Unauthorized.", code: "UNAUTHORIZED" },
      { status: 401, headers: NO_STORE }
    );
  }

  const counts = await readErrorCounts(Date.now(), { sharedOnly: true });
  if (!counts) {
    return NextResponse.json(
      {
        success: false,
        error:
          "Tracked error counts could not be read from the shared store; freshness of the error watch is unknown.",
        code: "COUNTS_UNREADABLE",
        windowMinutes: WINDOW_MINUTES,
      },
      { status: 500, headers: NO_STORE }
    );
  }

  const breaches = findBreaches(counts);
  if (breaches.length > 0) {
    return NextResponse.json(
      {
        success: false,
        error: "Tracked server errors breached a threshold.",
        code: "THRESHOLD_BREACH",
        breaches,
        windowMinutes: WINDOW_MINUTES,
        checked: { byCode: counts.byCode, recent: counts.recent },
      },
      { status: 409, headers: NO_STORE }
    );
  }

  return NextResponse.json(
    {
      success: true,
      windowMinutes: WINDOW_MINUTES,
      checked: { byCode: counts.byCode, recent: counts.recent },
    },
    { headers: NO_STORE }
  );
});

export const POST = withCronHeartbeat("errorWatch", watchErrors);
