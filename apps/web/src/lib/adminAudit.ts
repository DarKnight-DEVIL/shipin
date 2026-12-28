import "server-only";

import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";

/**
 * Security-relevant actions an administrator — or a scheduled job acting with
 * service-account authority — can take.
 *
 * Keep this list closed: an audit trail with free-form action strings is
 * impossible to query reliably.
 */
export type AdminAuditAction =
  | "refund.initiated"
  | "refund.offered"
  | "refund.partial_offered"
  | "refund.partial_completed"
  | "refund.settled"
  | "refund.completed"
  | "wallet.credit"
  | "wallet.refund"
  | "wallet.balance_read"
  | "mfa.reset"
  | "user.blocked"
  | "user.unblocked"
  | "user.role.set"
  | "user.scopes_changed"
  | "notification.broadcast"
  | "report.exported"
  | "request.approve_international"
  | "request.purchased"
  | "request.shipment_recorded"
  | "request.tracking_refreshed"
  | "request.warehouse_checklist"
  | "request.warehouse_inspection"
  | "request.warehouse_inspection_photos"
  | "request.warehouse_inspection_videos"
  | "request.warehouse_inspection_video_removed"
  | "request.warehouse_storage_timer"
  | "request.additional_items_updated"
  | "shipment.updated"
  | "shipment.created"
  | "shipment.request_added"
  | "support.ticket_resolved"
  | "support.ticket_marked_read"
  // Bypasses a security control, so the reason is mandatory and stored in detail.
  | "user.email.verify_override"
  // Irreversible: the reason and the address typed to confirm go into detail.
  | "user.account.delete"
  // Irreversible deletion with no human actor: which pass, what it destroyed.
  | "compliance.retention_purge"
  | "compliance.inspection_object_sweep"
  // Emergency kill-switch toggles: which flag, to what state, from where.
  | "featureFlag.toggled"
  // Manual recovery of a dead-lettered notification: which entry, by whom.
  | "notification.resend";

export interface AdminAuditEvent {
  actorUid: string;
  actorEmail?: string | null;
  action: AdminAuditAction;
  /** What `targetId` names; `system` is a scheduled job's own state record. */
  targetType:
    | "request"
    | "user"
    | "shipment"
    | "supportTicket"
    | "notificationOutbox"
    | "system";
  targetId: string;
  /** Optional structured context (amounts, payment split, reason). */
  detail?: Record<string, unknown>;
}

/**
 * Append one entry to `adminAuditLog`.
 *
 * Best-effort by default: the money-moving write has already committed by the
 * time this runs, so failing the request here would report an error for an
 * operation that did happen. A failed write is surfaced in the logs with enough
 * context to reconstruct the missing entry.
 *
 * Callers whose record *is* the point of the operation pass `{ strict: true }`:
 * the retention purge exists to leave this row, so a failed write must fail the
 * run rather than report a green job with no evidence of what it deleted.
 */
export async function recordAdminAudit(
  event: AdminAuditEvent,
  options: { strict?: boolean } = {}
): Promise<void> {
  try {
    await adminDb.collection("adminAuditLog").add({
      actorUid: event.actorUid,
      actorEmail: event.actorEmail ?? null,
      action: event.action,
      targetType: event.targetType,
      targetId: event.targetId,
      detail: event.detail ?? null,
      createdAt: FieldValue.serverTimestamp(),
    });
  } catch (error) {
    console.error("Admin audit log write failed:", {
      action: event.action,
      targetType: event.targetType,
      targetId: event.targetId,
      actorUid: event.actorUid,
      error: error instanceof Error ? error.name : "UNKNOWN",
    });

    if (options.strict) throw error;
  }
}
