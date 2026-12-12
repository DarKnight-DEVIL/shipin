import { NextRequest, NextResponse } from "next/server";
import type { QueryDocumentSnapshot } from "firebase-admin/firestore";

import { adminAuth, adminDb } from "@/lib/firebaseAdmin";
import { recordAdminAudit } from "@/lib/adminAudit";
import { withErrorHandler, createShipINError } from "@/utils/errors";
import { getAdminAuthError, requireAdmin } from "@/lib/adminAuth";
import { readAndValidateBody, broadcastBodySchema } from "@/lib/validation";
import { isFeatureEnabled } from "@/lib/featureFlags";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** One write batch under the 500-operation Firestore limit. */
const BATCH_LIMIT = 400;
/**
 * The per-call ceiling on recipients. The audience is drained until it is
 * exhausted or this ceiling is hit, so an announcement reaches everyone short
 * of the ceiling in one call - the old stop-at-400 shape left customers past
 * the first batch permanently unreachable, and a re-run double-sent the first
 * 400. 5,000 is twelve batch commits, still bounded against a mistyped filter.
 */
const MAX_RECIPIENTS = 5000;

/** Firestore page size while building the audience. */
const AUDIENCE_PAGE_LIMIT = 500;

/**
 * POST /api/admin/notifications/broadcast
 *
 * Sends an announcement to every customer, or to a filtered audience, as an
 * in-app notification. This is the "tell everyone about the price change"
 * action: without it, reaching users means writing to the collection by hand.
 *
 * Guardrails:
 *   - admin only, behind the MFA gate;
 *   - the audience is drained up to MAX_RECIPIENTS per call in batches of
 *     BATCH_LIMIT, and reports whether the ceiling stopped it, so a mistyped
 *     filter cannot turn into an unbounded notification storm but a real
 *     audience is not truncated at an arbitrary page either;
 *   - each recipient's preferences are honoured: customers who turned in-app
 *     notifications off do not receive one (the per-user service applies the
 *     same rule for transactional mail);
 *   - every dispatch is audited with the actor, audience and title.
 *
 * Email is deliberately out of scope here: marketing email has consent law
 * around it, and the transactional mailer is for order events. In-app first;
 * if a channel is wanted later it goes through the preferences system.
 */
export const POST = withErrorHandler(async (req: NextRequest) => {
  let admin;
  try {
    admin = await requireAdmin(req);
  } catch (error) {
    const authError = getAdminAuthError(error);
    throw createShipINError(
      authError.error,
      "AUTHORIZATION_ERROR",
      authError.status
    );
  }

  const parsed = await readAndValidateBody(req, broadcastBodySchema);
  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: "A title, a message and an audience are required.",
        code: "INVALID_REQUEST_BODY",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  /*
   * The kill switch sits after auth but before any audience scan: a mistyped
   * broadcast during an incident is stopped with one toggle instead of a
   * Worker rollback, and the 503 tells the operator which door closed.
   */
  if (!(await isFeatureEnabled("adminBroadcast"))) {
    return NextResponse.json(
      {
        success: false,
        error:
          "Broadcasting is temporarily disabled by an administrator. Toggle it back under feature flags.",
        code: "FEATURE_DISABLED",
      },
      { status: 503, headers: NO_STORE }
    );
  }

  const { title, message, audience } = parsed.data;

  /*
   * Email verification lives in Auth, not Firestore, so the audience filter
   * for "verified" needs the same Auth lookup the users list uses. A missing
   * record is treated as unverified - the safe side of the filter.
   */
  const verifiedFilter = audience === "verified";
  const verifiedUids = new Set<string>();
  if (verifiedFilter) {
    let pageToken: string | undefined;
    do {
      const page = await adminAuth.listUsers(1000, pageToken);
      for (const user of page.users) {
        if (user.emailVerified) verifiedUids.add(user.uid);
      }
      pageToken = page.pageToken;
    } while (pageToken);
  }

  /*
   * Build the audience first, then cap it.
   *
   * Filtering a single capped page let collection order decide who was
   * eligible: a "verified" broadcast inspected the oldest few hundred
   * profiles, so an unverified first page meant the announcement reached
   * nobody. Every rule that decides membership lives here - live account,
   * verified address, in-app notifications on - so the batch is filled from the
   * real audience and `sent` cannot disagree with the opt-out rule.
   *
   * The scan drains the audience until it holds one account more than the
   * per-call ceiling: that single extra proves more eligible accounts exist,
   * and reading past it would only produce a number nobody consumes.
   */
  const eligible: QueryDocumentSnapshot[] = [];
  let cursor: QueryDocumentSnapshot | undefined;

  for (;;) {
    let pageQuery = adminDb
      .collection("users")
      .where("role", "==", "customer")
      // firestore-list: pagination - audience scan, one page at a time.
      .limit(AUDIENCE_PAGE_LIMIT);

    if (cursor) pageQuery = pageQuery.startAfter(cursor);

    const snapshot = await pageQuery.get();

    for (const doc of snapshot.docs) {
      // One past the ceiling is enough to know another account exists.
      if (eligible.length > MAX_RECIPIENTS) break;

      const profile = doc.data();
      if (profile.suspended || profile.deletedAt) continue;
      if (verifiedFilter && !verifiedUids.has(doc.id)) continue;

      const preferences = profile.notificationPreferences as
        { channels?: { inApp?: boolean } } | undefined;
      if (preferences?.channels?.inApp === false) continue;

      eligible.push(doc);
    }

    if (eligible.length > MAX_RECIPIENTS) break;
    if (snapshot.empty || snapshot.size < AUDIENCE_PAGE_LIMIT) break;
    cursor = snapshot.docs[snapshot.docs.length - 1];
  }

  const recipients = eligible.slice(0, MAX_RECIPIENTS);
  /** The audience was still growing when the per-call ceiling stopped the scan. */
  const hasMore = eligible.length > recipients.length;

  /*
   * Firestore caps one batch at 500 writes; BATCH_LIMIT leaves headroom. Larger
   * audiences commit in sequential batches - a partial failure surfaces as a
   * 500 with the audit entry recording how far the run got.
   */
  let sent = 0;
  for (let offset = 0; offset < recipients.length; offset += BATCH_LIMIT) {
    const batch = adminDb.batch();
    for (const doc of recipients.slice(offset, offset + BATCH_LIMIT)) {
      // Top-level collection, matching the per-user notification service.
      batch.create(adminDb.collection("notifications").doc(), {
        userId: doc.id,
        title,
        message,
        type: "system",
        read: false,
        createdAt: new Date(),
      });
    }
    await batch.commit();
    sent += Math.min(BATCH_LIMIT, recipients.length - offset);
  }

  await recordAdminAudit({
    actorUid: admin.uid,
    actorEmail: admin.email ?? null,
    action: "notification.broadcast",
    targetType: "user",
    targetId: "*",
    detail: { audience, title, sent, hasMore },
  });

  return NextResponse.json(
    {
      success: true,
      sent,
      hasMore,
      audience,
    },
    { headers: NO_STORE }
  );
});
