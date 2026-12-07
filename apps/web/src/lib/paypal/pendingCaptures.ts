/**
 * Captures PayPal has not finished deciding — SERVER ONLY.
 *
 * `PAYMENT.CAPTURE.PENDING` used to be acknowledged and dropped. If PayPal then
 * resolved the capture without a `COMPLETED` delivery (an internal review, a
 * refund from the dashboard), the charge existed only in PayPal's UI: the
 * request stayed unpaid, no order was marked complete, and nothing reported the
 * gap because there was no local record to compare.
 *
 * The webhook now writes one row per pending capture, keyed by the capture id.
 * The daily reconciliation reads `status == "pending"` and reports captures that
 * have been waiting longer than its threshold; the webhook marks the row when
 * the final delivery arrives.
 *
 * Document id = PayPal capture id, so a duplicate PENDING delivery cannot add a
 * second row, and a re-delivery never resets `receivedAt` — the age of the
 * queue entry is what makes an abandoned capture visible.
 */

import "server-only";

import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";

export const PENDING_CAPTURE_COLLECTION = "paypalPendingCaptures";

export type PendingCaptureResolution = "completed" | "denied" | "refunded";

export interface PendingCaptureInput {
  captureId: string;
  /** Empty when the capture body carried neither related_ids nor an order link. */
  orderId?: string;
  /** Empty when no stored payment order matched the order id. */
  requestId?: string;
  amount: number;
  currency: string;
}

/**
 * Record a capture PayPal reported as PENDING.
 *
 * Throws on a store failure: the caller answers 500 so PayPal redelivers, and a
 * retry must not leave a money event unrecorded. A second delivery of the same
 * event finds the row and changes nothing.
 */
export async function recordPendingCapture(
  input: PendingCaptureInput
): Promise<void> {
  const ref = adminDb
    .collection(PENDING_CAPTURE_COLLECTION)
    .doc(input.captureId);

  await adminDb.runTransaction(async (transaction) => {
    const existing = await transaction.get(ref);

    // Keep the first `receivedAt`: the reconciler's staleness check is about how
    // long PayPal has been deciding, not how recently it last said so.
    if (existing.exists) return;

    transaction.set(ref, {
      captureId: input.captureId,
      orderId: input.orderId ?? "",
      requestId: input.requestId ?? "",
      amount: input.amount,
      currency: input.currency,
      status: "pending",
      receivedAt: FieldValue.serverTimestamp(),
    });
  });
}

/**
 * Mark a queued capture when the final delivery arrives.
 *
 * A no-op when nothing was queued (most captures never go through PENDING) or
 * when the row was already resolved: the first final answer wins, so a stray
 * REFUNDED delivery after COMPLETED cannot overwrite the settlement outcome.
 */
export async function resolvePendingCapture(
  captureId: string,
  status: PendingCaptureResolution
): Promise<void> {
  if (!captureId) return;

  const ref = adminDb.collection(PENDING_CAPTURE_COLLECTION).doc(captureId);

  await adminDb.runTransaction(async (transaction) => {
    const existing = await transaction.get(ref);
    if (!existing.exists) return;

    const current = (existing.data() ?? {}) as Record<string, unknown>;
    if (current.status !== "pending") return;

    transaction.set(
      ref,
      { status, resolvedAt: FieldValue.serverTimestamp() },
      { merge: true }
    );
  });
}
