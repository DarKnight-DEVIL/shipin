import { NextRequest, NextResponse } from "next/server";

import { withErrorHandler } from "@/utils/errors";
import { verifyCronRequest } from "@/lib/cronAuth";
import { withCronHeartbeat } from "@/lib/cronHeartbeat";
import { drainNotificationOutbox } from "@/lib/notifications/outbox";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/admin/notifications/outbox/drain
 *
 * Cron-triggered drain of `notificationOutbox`. The webhook writes a
 * notification into the settlement transaction; this is what guarantees it is
 * eventually sent when the immediate attempt failed.
 *
 * Authenticated like the other scheduled jobs: a timestamp plus an HMAC signed
 * with CRON_SECRET, verified by `@/lib/cronAuth`. GitHub Actions has no Firebase
 * session, so the route is classified `public` and the signature is the gate.
 *
 * A failed delivery returns 503 so the scheduled run goes red and the optional
 * alert webhook fires. The entry is still in Firestore - the next hourly run
 * retries it - so the non-2xx reports a backlog, not data loss.
 */
const drainOutbox = withErrorHandler(async (request: NextRequest) => {
  const cronSecret = process.env.CRON_SECRET;

  if (!cronSecret) {
    console.error("[Cron] CRON_SECRET not configured");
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

  const now = Date.now();
  const result = await drainNotificationOutbox({ now });

  // Not a failure: the run ended on its own budget. Logged because a queue that
  // consistently cannot clear one batch is a capacity signal, and the counts are
  // the only place that shows it.
  if (result.skipped > 0) {
    console.warn(
      "[Cron] Notification outbox drain stopped at its time budget",
      result
    );
  }

  if (result.failed > 0) {
    console.error(
      "[Cron] Notification outbox drain left entries queued",
      result
    );

    return NextResponse.json(
      {
        success: false,
        ...result,
        code: "OUTBOX_DRAIN_INCOMPLETE",
        timestamp: new Date(now).toISOString(),
      },
      { status: 503, headers: NO_STORE }
    );
  }

  return NextResponse.json(
    {
      success: true,
      ...result,
      timestamp: new Date(now).toISOString(),
    },
    { status: 200, headers: NO_STORE }
  );
});

// Only a clean drain counts as fresh; a 503 backlog is exactly the state the
// freshness signal exists to show.
/**
 * Hard ceiling for one drain run, mirrored by `OUTBOX_DRAIN_CEILING_MS`. The
 * drain's send budget is this ceiling minus one full send, so the last send it
 * starts still settles here, and the counts and heartbeat are written before
 * the platform ends the request. Entries it did not reach stay due, and the
 * next hourly run continues the queue.
 */
export const maxDuration = 60;

export const POST = withCronHeartbeat("notificationOutbox", drainOutbox);
