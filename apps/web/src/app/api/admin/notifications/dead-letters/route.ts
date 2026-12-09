import { NextResponse } from "next/server";
import { z } from "zod";
import { adminDb } from "@/lib/firebaseAdmin";
import { withErrorHandler } from "@/utils/errors";
import { getAdminAuthError, requireAdmin } from "@/lib/adminAuth";
const NO_STORE = { "Cache-Control": "no-store" } as const;
import {
  NOTIFICATION_OUTBOX_COLLECTION,
  NOTIFICATION_OUTBOX_DEAD_COLLECTION,
  enqueueNotification,
} from "@/lib/notifications/outbox";

/**
 * GET /api/admin/notifications/dead-letters
 *
 * Lists entries the outbox moved to the dead-letter collection after
 * exhausting their retry budget (see `outbox.ts`: ten failed attempts across
 * ~4.5 hours of backoff means the failure is permanent, not transient). Until
 * now that collection was write-only — a dead-lettered notification raised one
 * critical alert and then became invisible. This endpoint is the inspection
 * half of the loop; the resend endpoint is the recovery half.
 *
 * Cursor-paginated by document id, bounded, admin-gated.
 */
export const GET = withErrorHandler(async (request: Request) => {
  try {
    await requireAdmin(request);
  } catch (error) {
    const authError = getAdminAuthError(error);
    return NextResponse.json(
      { success: false, error: authError.error, code: authError.code },
      { status: authError.status, headers: NO_STORE }
    );
  }

  const url = new URL(request.url);
  const cursor = url.searchParams.get("cursor");
  const parsed = z
    .string()
    .min(1)
    .max(256)
    .safeParse(cursor ?? "");

  let query = adminDb.collection(NOTIFICATION_OUTBOX_DEAD_COLLECTION).limit(26); // one more than the page, so "hasMore" is derivable in one read

  if (parsed.success && parsed.data) {
    query = query.startAfter(parsed.data);
  }

  const snapshot = await query.get();
  const docs = snapshot.docs.slice(0, 25);

  const entries = docs.map((doc) => {
    const data = doc.data();
    return {
      id: doc.id,
      attempts: typeof data.attempts === "number" ? data.attempts : null,
      lastError: typeof data.lastError === "string" ? data.lastError : null,
      deadLetteredAt: data.deadLetteredAt?.toDate?.()?.toISOString() ?? null,
      notification: {
        kind: data.notification?.kind ?? null,
        to: data.notification?.to ?? null,
        // Payload internals stay server-side; the list is for triage.
      },
    };
  });

  const hasMore = snapshot.docs.length > docs.length;
  const nextCursor = docs.length > 0 ? docs[docs.length - 1].id : null;

  return NextResponse.json(
    { success: true, entries, hasMore, nextCursor },
    { headers: NO_STORE }
  );
});
