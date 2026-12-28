import { NextResponse } from "next/server";
import { z } from "zod";
import { adminDb } from "@/lib/firebaseAdmin";
import { withErrorHandler } from "@/utils/errors";
import { getAdminAuthError, requireAdmin } from "@/lib/adminAuth";
import { recordAdminAudit } from "@/lib/adminAudit";
const NO_STORE = { "Cache-Control": "no-store" } as const;
import {
  NOTIFICATION_OUTBOX_COLLECTION,
  NOTIFICATION_OUTBOX_DEAD_COLLECTION,
} from "@/lib/notifications/outbox";

/**
 * POST /api/admin/notifications/dead-letters/[id]/resend
 *
 * Moves one dead-lettered notification back into the live outbox with its
 * attempt counter reset, so the next drain retries it from scratch.
 *
 * Ordering invariant copied from the dead-lettering write itself
 * (`outbox.ts`): the live write happens FIRST. If the live write succeeds and
 * the dead-letter delete fails, the notification is retried and — worst case —
 * re-dead-lettered later, which is a duplicate, not a loss. The reverse order
 * could lose the payload entirely.
 *
 * If the entry has never been re-sent, this is the manual recovery path the
 * dead-lettering alert points at.
 */
export const POST = withErrorHandler(
  async (request: Request, context: { params: Promise<{ id: string }> }) => {
    let admin: Awaited<ReturnType<typeof requireAdmin>>;
    try {
      admin = await requireAdmin(request);
    } catch (error) {
      const authError = getAdminAuthError(error);
      return NextResponse.json(
        { success: false, error: authError.error, code: authError.code },
        { status: authError.status, headers: NO_STORE }
      );
    }

    const { id } = await context.params;
    const parsed = z
      .string()
      .min(1)
      .max(256)
      .regex(/^[A-Za-z0-9_-]+$/)
      .safeParse(id);

    if (!parsed.success) {
      return NextResponse.json(
        {
          success: false,
          error: "A valid dead-letter entry id is required.",
          code: "INVALID_REQUEST_BODY",
        },
        { status: 400, headers: NO_STORE }
      );
    }

    const deadRef = adminDb
      .collection(NOTIFICATION_OUTBOX_DEAD_COLLECTION)
      .doc(parsed.data);

    const snapshot = await deadRef.get();
    if (!snapshot.exists) {
      return NextResponse.json(
        {
          success: false,
          error: "Dead-letter entry not found.",
          code: "NOT_FOUND",
        },
        { status: 404, headers: NO_STORE }
      );
    }

    const entry = snapshot.data() as {
      notification?: unknown;
    };

    if (!entry.notification || typeof entry.notification !== "object") {
      return NextResponse.json(
        {
          success: false,
          error:
            "The dead-letter entry has no usable notification payload; inspect it in the Firestore console.",
          code: "DEAD_LETTER_PAYLOAD_INVALID",
        },
        { status: 409, headers: NO_STORE }
      );
    }

    // Live first, then delete: a duplicate beats a loss (see route docblock).
    const liveRef = adminDb
      .collection(NOTIFICATION_OUTBOX_COLLECTION)
      .doc(parsed.data);

    await adminDb.runTransaction(async (transaction) => {
      // create(), not set(): a live outbox document with the same id means a
      // copy is already queued, and overwriting it would reset its attempts
      // and replace its payload. The conflict fails the transaction instead.
      transaction.create(liveRef, {
        notification: entry.notification,
        attempts: 0,
        nextAttemptAt: Date.now(),
      });
      transaction.delete(deadRef);
    });

    await recordAdminAudit({
      actorUid: admin.uid,
      actorEmail: admin.email ?? null,
      action: "notification.resend",
      targetType: "notificationOutbox",
      targetId: parsed.data,
    });

    return NextResponse.json(
      {
        success: true,
        id: parsed.data,
        message: "Entry re-enqueued for delivery.",
      },
      { headers: NO_STORE }
    );
  }
);
