import "server-only";

import type { DocumentReference, Transaction } from "firebase-admin/firestore";

import {
  RESEND_TIMEOUT_MS,
  SMTP_CONNECTION_TIMEOUT_MS,
  SMTP_GREETING_TIMEOUT_MS,
  SMTP_SOCKET_TIMEOUT_MS,
} from "@/config/constants";
import { adminDb } from "@/lib/firebaseAdmin";
import { captureServerError } from "@/lib/errorTracking";
import { childLogger } from "@/lib/logger";
import {
  sendNotification,
  type SendNotificationParams,
} from "@/features/notifications/services/notificationService";

/**
 * A transactional outbox for notifications that must not be lost.
 *
 * The money path used to settle inside a Firestore transaction and then await
 * `sendNotification` outside it, inside a try/catch. That reads as "best
 * effort", but it means a failed send is gone: the payment is committed, no one
 * is told, and nothing retries. Holding the transaction open for the send would
 * be worse — it cannot be undone, and PayPal would be waiting on an email
 * provider to answer.
 *
 * So the settlement writes the notification as a document in the *same*
 * transaction, and delivery happens afterwards. The document is the guarantee:
 * if the immediate attempt fails, the hourly drain retries it until it is sent.
 *
 * Delivery semantics are at-least-once. A document is deleted only after
 * `sendNotification` resolves; if that delete fails the entry is retried and the
 * customer may see the notification twice. That is the deliberate side of the
 * trade: a duplicate is visible and harmless, whereas a dropped payment
 * notification is silent.
 */

export const NOTIFICATION_OUTBOX_COLLECTION = "notificationOutbox";

/**
 * Entries one drain run may deliver.
 *
 * One run is one indexed range read plus one send per entry. Anything beyond
 * this is picked up by the next hourly run, because a delivered entry is
 * deleted and therefore no longer matches the query — the backlog drains itself
 * without a cursor.
 */
export const OUTBOX_DRAIN_LIMIT = 50;

/** Ceiling of one drain run; mirrors `maxDuration` in the drain route. */
export const OUTBOX_DRAIN_CEILING_MS = 60_000;

/**
 * How long one delivery can occupy the run before every provider timeout has
 * fired: Resend's own deadline, then the SMTP fallback's connect, greeting and
 * idle stalls.
 */
export const OUTBOX_SEND_ALLOWANCE_MS =
  RESEND_TIMEOUT_MS +
  SMTP_CONNECTION_TIMEOUT_MS +
  SMTP_GREETING_TIMEOUT_MS +
  SMTP_SOCKET_TIMEOUT_MS;

/**
 * Budget for *starting* sends in one drain run.
 *
 * It is the ceiling minus one full send, so a send that begins at the last
 * moment still settles before the platform ends the request. A larger budget
 * would let a slow fallback run the function past `maxDuration`, which loses
 * the counts and the heartbeat and can re-send an entry whose delete never ran.
 * Raising `maxDuration` raises this automatically.
 */
export const OUTBOX_DRAIN_BUDGET_MS =
  OUTBOX_DRAIN_CEILING_MS - OUTBOX_SEND_ALLOWANCE_MS;

/** First retry after a failed send; doubles per attempt. */
const RETRY_BASE_MS = 60 * 1000;

/** Ceiling so a long outage does not push a retry out by days. */
const RETRY_MAX_MS = 60 * 60 * 1000;

/**
 * How many failed attempts an entry may accumulate before it stops being
 * retried and is moved to the dead-letter collection.
 *
 * The backoff schedule (1 min, 2, 4, 8, 16, 32, then hourly) puts the tenth
 * failure roughly four and a half hours after the first, which covers every
 * transient outage a mail provider plausibly has. A failure past that point is
 * not transient: a rejected recipient address or a notification whose payload
 * the provider refuses will fail identically forever, and retrying it hourly
 * forever only burns provider quota and hides the problem in repeated log
 * lines. Dead-lettering moves it out of the retry path, keeps the payload for
 * inspection or manual re-send, and raises one critical event.
 */
export const OUTBOX_MAX_ATTEMPTS = 10;

/** Collection for entries that exhausted their retry budget. Admin SDK only. */
export const NOTIFICATION_OUTBOX_DEAD_COLLECTION = "notificationOutboxDead";

const outboxLogger = childLogger({ service: "notification-outbox" });

interface NotificationOutboxEntry {
  notification: SendNotificationParams;
  /** Failed delivery attempts so far. */
  attempts: number;
  /**
   * Epoch millis. Absent from the range query until it is due, which is what
   * spaces out retries without a second field or a composite index.
   */
  nextAttemptAt: number;
  lastError?: string;
}

type OutboxDelivery = "sent" | "failed" | "missing" | "dead-lettered";

interface OutboxDrainResult {
  scanned: number;
  sent: number;
  failed: number;
  /** Entries moved to the dead-letter collection this run. */
  deadLettered: number;
  /** Due entries left untouched because the run's time budget ran out. */
  skipped: number;
}

/**
 * Outbox document id for a settled capture.
 *
 * Derived from PayPal's capture id, which is unique per capture, so a webhook
 * delivery that takes over a stale claim writes the same document instead of
 * queueing a second notification for the same money.
 */
export function paymentReceivedOutboxId(captureId: string): string {
  return `payment-received_${captureId}`;
}

/**
 * Queue a notification inside the caller's transaction.
 *
 * Must be called with the same `Transaction` that records the money movement:
 * the outbox row and the settlement then commit or abort together, so there is
 * no window in which one exists without the other.
 */
export function enqueueNotification(
  transaction: Transaction,
  ref: DocumentReference,
  notification: SendNotificationParams,
  now: number = Date.now()
): void {
  const entry: NotificationOutboxEntry = {
    notification,
    attempts: 0,
    nextAttemptAt: now,
  };

  transaction.set(ref, entry);
}

/** Backoff after the `attempts`-th failure: 1 min, 2, 4 … capped at an hour. */
function retryDelayMs(attempts: number): number {
  const exponent = Math.max(0, attempts - 1);
  return Math.min(RETRY_BASE_MS * 2 ** exponent, RETRY_MAX_MS);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Try to deliver one entry. Never throws.
 *
 * Success deletes the document (the queue holds only work still owed, which is
 * what keeps the drain query to a single range on `nextAttemptAt`). Failure
 * records the attempt and pushes `nextAttemptAt` out by the backoff, so the
 * entry stays visible to the next drain instead of disappearing.
 */
export async function deliverNotificationOutboxEntry(
  ref: DocumentReference,
  now: number = Date.now()
): Promise<OutboxDelivery> {
  let entry: NotificationOutboxEntry;

  try {
    const snapshot = await ref.get();
    if (!snapshot.exists) return "missing";
    entry = snapshot.data() as NotificationOutboxEntry;
  } catch (error) {
    // A read failure is not a delivery failure: nothing has been sent, so the
    // entry must stay exactly as it is for the next run.
    outboxLogger.error("Could not read a notification outbox entry", {
      path: ref.path,
      error: errorMessage(error),
    });
    return "failed";
  }

  try {
    await sendNotification(entry.notification);
  } catch (error) {
    const attempts = (entry.attempts ?? 0) + 1;
    const message = errorMessage(error);

    /*
     * Past the retry budget the failure is permanent by definition -- the same
     * payload has now failed ten times across four and a half hours of
     * backoff. Retry it hourly forever and it burns provider quota, spams the
     * logs, and hides behind the transient failures a real outage produces.
     * Move it to the dead-letter collection (payload and error history kept
     * for inspection or manual re-send), take it out of the retry path, and
     * raise one critical event so a human sees it the same day.
     */
    if (attempts >= OUTBOX_MAX_ATTEMPTS) {
      const deadRef = adminDb
        .collection(NOTIFICATION_OUTBOX_DEAD_COLLECTION)
        .doc(ref.id);

      try {
        // Write before delete: if the write fails the entry stays live and is
        // retried (and re-dead-lettered) later; the reverse order could lose
        // the notification payload entirely.
        await deadRef.set({
          ...entry,
          attempts,
          lastError: message,
          deadLetteredAt: new Date(),
        });
        await ref.delete();
      } catch (bookkeepingError) {
        outboxLogger.error("Could not dead-letter a notification entry", {
          path: ref.path,
          attempts,
          error: errorMessage(bookkeepingError),
        });
        return "failed";
      }

      outboxLogger.error(
        "Notification dead-lettered after exhausting its retry budget",
        { path: ref.path, attempts, error: message }
      );

      void captureServerError(
        new Error(
          `A notification was dead-lettered after ${attempts} failed delivery attempts.`
        ),
        {
          category: "notification-outbox",
          severity: "critical",
          code: "NOTIFICATION_DEAD_LETTER",
          // One fingerprint: a backlog of poisoned entries is one incident,
          // not one page per entry.
          fingerprint: "notification-outbox:dead-letter",
          context: {
            attempts,
            outboxId: ref.id,
            error: message.slice(0, 200),
          },
        }
      );

      return "dead-lettered";
    }

    try {
      await ref.update({
        attempts,
        nextAttemptAt: now + retryDelayMs(attempts),
        lastError: message,
      });
    } catch (bookkeepingError) {
      // The entry keeps its old, already-due `nextAttemptAt`, so the next drain
      // retries it anyway; only the backoff is lost.
      outboxLogger.error("Could not record a failed notification delivery", {
        path: ref.path,
        error: errorMessage(bookkeepingError),
      });
    }

    outboxLogger.error("Notification delivery failed; the entry stays queued", {
      attempts,
      error: message,
    });

    return "failed";
  }

  try {
    await ref.delete();
  } catch (error) {
    // The customer already has the notification. Leaving it queued would send it
    // again on the next run, so this is logged as the duplicate risk it is.
    outboxLogger.error(
      "Notification was sent but its outbox entry could not be deleted",
      { path: ref.path, error: errorMessage(error) }
    );
  }

  return "sent";
}

/**
 * Deliver every entry that is due, oldest first.
 *
 * The query is one range on `nextAttemptAt` with an order-by on the same field,
 * so it needs no composite index: a retried entry is skipped by the range until
 * its backoff elapses, and a delivered one is deleted.
 */
export async function drainNotificationOutbox({
  limit = OUTBOX_DRAIN_LIMIT,
  now = Date.now(),
  clock = Date.now,
}: {
  limit?: number;
  now?: number;
  clock?: () => number;
} = {}): Promise<OutboxDrainResult> {
  const snapshot = await adminDb
    .collection(NOTIFICATION_OUTBOX_COLLECTION)
    .where("nextAttemptAt", "<=", now)
    .orderBy("nextAttemptAt", "asc")
    // firestore-list: internal — hourly drain; the next run continues the backlog.
    .limit(limit)
    .get();

  /*
   * The budget is checked before each send, never during one: a started send is
   * always awaited to its outcome, so its entry is deleted or backed off rather
   * than left in an unknown state. Because the budget already excludes one
   * full send, the last one can still finish inside the ceiling. Entries not
   * reached keep their due time and are picked up by the next run.
   */
  const deadline = clock() + OUTBOX_DRAIN_BUDGET_MS;
  let sent = 0;
  let failed = 0;
  let deadLettered = 0;
  let processed = 0;

  for (const doc of snapshot.docs) {
    if (clock() >= deadline) break;

    const outcome = await deliverNotificationOutboxEntry(doc.ref, now);
    processed += 1;

    if (outcome === "sent") sent += 1;
    else if (outcome === "dead-lettered") deadLettered += 1;
    else if (outcome === "failed") failed += 1;
  }

  return {
    scanned: snapshot.size,
    sent,
    failed,
    deadLettered,
    skipped: snapshot.size - processed,
  };
}
