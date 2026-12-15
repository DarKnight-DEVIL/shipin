import { NextRequest } from "next/server";
import { NextResponse } from "next/server";

import { verifyCronRequest } from "@/lib/cronAuth";
import { withCronHeartbeat } from "@/lib/cronHeartbeat";
import { recordHealthSnapshot } from "@/lib/healthHistory";
import { withErrorHandler } from "@/utils/errors";

const NO_STORE = { "cache-control": "no-store" };

/**
 * Hourly health snapshot.
 *
 * The scheduled job exists so the status pages can answer "how has it been", not
 * only "how is it now" — see `lib/healthHistory.ts` for why the record is a sample
 * rather than an uptime figure.
 *
 * Authenticated like every other cron route (HMAC over the body with
 * `CRON_SECRET`), and wrapped in the heartbeat so a missing run is visible on
 * `/api/health` and in the cron watchdog.
 */
const snapshotHealth = withErrorHandler(async (request: NextRequest) => {
  const cronSecret = process.env.CRON_SECRET;
  if (!cronSecret) {
    console.error(
      "[Cron] CRON_SECRET not configured; health snapshot refused."
    );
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

  const result = await recordHealthSnapshot();

  // A write that failed is reported as a failed run rather than a quiet success:
  // the whole point is that this record is the only history there is.
  if (!result.written) {
    return NextResponse.json(
      {
        success: false,
        error: "The health snapshot could not be written.",
        code: "SNAPSHOT_WRITE_FAILED",
      },
      { status: 500, headers: NO_STORE }
    );
  }

  return NextResponse.json(
    {
      success: true,
      pruned: result.pruned,
      snapshot: result.snapshot,
    },
    { headers: NO_STORE }
  );
});

export const POST = withCronHeartbeat("healthSnapshot", snapshotHealth);
