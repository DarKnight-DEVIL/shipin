/**
 * DPDP Act 2023 - Data Breach Notification (Sec 8(6); DPDP Rules 2025 r.7)
 *
 * 72-hour breach notification to the Data Protection Board and notice to each
 * affected Data Principal. The Rule 7 wording and the filing clock live in
 * `./breachFiling`; this module owns the register documents.
 */

import { adminDb } from "@/lib/firebaseAdmin";
import { FieldValue } from "firebase-admin/firestore";
import { serverEnv } from "@/config/env";
import { fetchWithTimeout } from "@/lib/http";
import { logger } from "../logger";
import { PERSONAL_DATA_CATEGORIES } from "./dpdp";
import { breachFilingDeadlines, type BreachFilingRecord } from "./breachFiling";

export interface BreachRecord {
  id: string;
  severity: "low" | "medium" | "high" | "critical";
  description: string;
  affectedCategories: (typeof PERSONAL_DATA_CATEGORIES)[keyof typeof PERSONAL_DATA_CATEGORIES][];
  estimatedAffectedUsers: number;
  /** Whether the CERT-In six-hour reporting duty applies. */
  cyberIncident: boolean;
  discoveredAt: Date;
  containedAt?: Date;
  rootCause?: string;
  remediationSteps?: string[];
  reportedToBoard: boolean;
  reportedToUsers: boolean;
  /** r.7(2)(b) deadline, fixed when the breach was recorded. */
  boardReportDueAt: Date | null;
  /** CERT-In window, fixed when the breach was recorded. */
  certInReportDueAt: Date | null;
  /** Actual Rule 7 filings, as they happen. */
  filing: BreachFilingRecord | null;
  status: "open" | "contained" | "resolved" | "closed";
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Record a personal data breach (DPDP s.8(6) - 72 hours to the Board)
 *
 * Authorization is the caller's job: this module has no request to inspect, and
 * re-checking a role here would only duplicate the route guard. The one caller,
 * `/api/compliance/breach`, runs `requireAdmin` first, so anything new that
 * records a breach must be admin/DPO-gated the same way. Writes are unauthenticated
 * by the Admin SDK, which is why the guard cannot live below this line.
 */
export async function recordBreach(params: {
  severity: "low" | "medium" | "high" | "critical";
  description: string;
  affectedCategories: string[];
  estimatedAffectedUsers: number;
  cyberIncident?: boolean;
  discoveredAt: Date;
  containedAt?: Date;
  rootCause?: string;
  remediationSteps?: string[];
  reportedToBoard: boolean;
  reportedToUsers: boolean;
}): Promise<string> {
  const deadlines = breachFilingDeadlines(params.discoveredAt);

  const docRef = await adminDb.collection("dataBreaches").add({
    severity: params.severity,
    description: params.description,
    affectedCategories: params.affectedCategories,
    estimatedAffectedUsers: params.estimatedAffectedUsers,
    cyberIncident: params.cyberIncident === true,
    discoveredAt: params.discoveredAt,
    containedAt: params.containedAt || null,
    rootCause: params.rootCause || null,
    remediationSteps: params.remediationSteps || [],
    reportedToBoard: params.reportedToBoard,
    reportedToUsers: params.reportedToUsers,
    boardReportDueAt: deadlines.boardDetailedReportDueAt,
    certInReportDueAt: deadlines.certInReportDueAt,
    filing: {
      principalsNotifiedAt: null,
      boardIntimatedAt: null,
      boardDetailedReportAt: null,
      boardExtensionGranted: false,
      certInReportedAt: null,
      notes: null,
    },
    status: "open",
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  });

  // A critical breach has a 72-hour statutory clock, so it cannot depend on
  // someone reading application logs. It is logged at error level and, when a
  // webhook is configured, pushed to the on-call channel.
  if (params.severity === "critical") {
    logger.error("CRITICAL BREACH RECORDED", {
      breachId: docRef.id,
      severity: params.severity,
      estimatedAffectedUsers: params.estimatedAffectedUsers,
      affectedCategories: params.affectedCategories,
      boardReportDueAt: deadlines.boardDetailedReportDueAt.toISOString(),
      certInReportDueAt: deadlines.certInReportDueAt.toISOString(),
    });
    await alertCriticalBreach(docRef.id, params);
  }

  return docRef.id;
}

/**
 * Send a critical breach to the incident channel.
 *
 * Fire-and-forget by design: the breach record is already written, and a failed
 * page must not fail the caller that reported the incident.
 */
async function alertCriticalBreach(
  breachId: string,
  params: {
    severity: string;
    description: string;
    estimatedAffectedUsers: number;
  }
): Promise<void> {
  const webhook = serverEnv.BREACH_ALERT_WEBHOOK_URL;

  if (!webhook) {
    logger.error(
      "No BREACH_ALERT_WEBHOOK_URL configured for a critical breach",
      { breachId }
    );
    return;
  }

  try {
    const response = await fetchWithTimeout(
      webhook,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          text: `CRITICAL data breach recorded: ${params.description} (${params.estimatedAffectedUsers} users affected, id ${breachId})`,
          breachId,
          severity: params.severity,
          estimatedAffectedUsers: params.estimatedAffectedUsers,
        }),
      },
      5_000
    );

    if (!response.ok) {
      logger.error("Breach alert webhook rejected the notification", {
        breachId,
        status: response.status,
      });
    }
  } catch (error) {
    logger.error("Breach alert webhook failed", {
      breachId,
      error: error instanceof Error ? error.message : "Unknown error",
    });
  }
}

/**
 * Update breach record
 */
export async function updateBreach(
  breachId: string,
  updates: Partial<{
    containedAt: Date;
    rootCause: string;
    remediationSteps: string[];
    cyberIncident: boolean;
    reportedToBoard: boolean;
    reportedToUsers: boolean;
    status: "open" | "contained" | "resolved" | "closed";
  }>
): Promise<void> {
  const updateData: Record<string, unknown> = {
    ...updates,
    updatedAt: FieldValue.serverTimestamp(),
  };
  await adminDb.collection("dataBreaches").doc(breachId).update(updateData);
}

/**
 * Record when a Rule 7 filing happened.
 *
 * The timestamps are the audit evidence; the legacy `reportedToBoard` /
 * `reportedToUsers` booleans are mirrored so the existing dashboard keeps
 * reading the same fields. An extension granted by the Board in writing is
 * recorded here too, because it is the only thing that stops the 72-hour
 * deadline being reported as missed.
 */
export async function updateBreachFiling(
  breachId: string,
  updates: Partial<BreachFilingRecord>
): Promise<void> {
  const updateData: Record<string, unknown> = {
    updatedAt: FieldValue.serverTimestamp(),
  };

  const timestampFields = [
    "principalsNotifiedAt",
    "boardIntimatedAt",
    "boardDetailedReportAt",
    "certInReportedAt",
  ] as const;

  for (const field of timestampFields) {
    if (updates[field] !== undefined) {
      updateData[`filing.${field}`] = updates[field];
    }
  }

  if (updates.boardExtensionGranted !== undefined) {
    updateData["filing.boardExtensionGranted"] = updates.boardExtensionGranted;
  }
  if (updates.notes !== undefined) {
    updateData["filing.notes"] = updates.notes;
  }

  if (updates.principalsNotifiedAt) {
    updateData.reportedToUsers = true;
  }
  if (updates.boardIntimatedAt || updates.boardDetailedReportAt) {
    updateData.reportedToBoard = true;
  }

  await adminDb.collection("dataBreaches").doc(breachId).update(updateData);
}

function asDate(value: unknown): Date | null {
  if (!value) return null;
  if (value instanceof Date) return value;

  if (typeof value === "object" && value !== null) {
    const candidate = value as { toDate?: () => Date };
    if (typeof candidate.toDate === "function") {
      const date = candidate.toDate();
      return Number.isNaN(date.getTime()) ? null : date;
    }
  }

  if (typeof value === "string") {
    const date = new Date(value);
    return Number.isNaN(date.getTime()) ? null : date;
  }

  return null;
}

function mapFiling(value: unknown): BreachFilingRecord | null {
  if (typeof value !== "object" || value === null) return null;
  const raw = value as Record<string, unknown>;

  return {
    principalsNotifiedAt: asDate(raw.principalsNotifiedAt),
    boardIntimatedAt: asDate(raw.boardIntimatedAt),
    boardDetailedReportAt: asDate(raw.boardDetailedReportAt),
    boardExtensionGranted: Boolean(raw.boardExtensionGranted),
    certInReportedAt: asDate(raw.certInReportedAt),
    notes: typeof raw.notes === "string" ? raw.notes : null,
  };
}

function mapBreach(id: string, data: Record<string, unknown>): BreachRecord {
  return {
    id,
    severity: data.severity as BreachRecord["severity"],
    description: data.description as string,
    affectedCategories: ((data.affectedCategories as string[]) ||
      []) as BreachRecord["affectedCategories"],
    estimatedAffectedUsers: Number(data.estimatedAffectedUsers) || 0,
    cyberIncident: Boolean(data.cyberIncident),
    discoveredAt: asDate(data.discoveredAt) ?? new Date(),
    containedAt: asDate(data.containedAt) ?? undefined,
    rootCause: (data.rootCause as string) || undefined,
    remediationSteps: (data.remediationSteps as string[]) || [],
    reportedToBoard: Boolean(data.reportedToBoard),
    reportedToUsers: Boolean(data.reportedToUsers),
    boardReportDueAt: asDate(data.boardReportDueAt),
    certInReportDueAt: asDate(data.certInReportDueAt),
    filing: mapFiling(data.filing),
    status: data.status as BreachRecord["status"],
    createdAt: asDate(data.createdAt) ?? new Date(),
    updatedAt: asDate(data.updatedAt) ?? new Date(),
  };
}

/**
 * Get breach by ID
 */
export async function getBreach(
  breachId: string
): Promise<BreachRecord | null> {
  const doc = await adminDb.collection("dataBreaches").doc(breachId).get();
  if (!doc.exists) return null;

  return mapBreach(doc.id, doc.data()! as Record<string, unknown>);
}

/**
 * Get all breaches (for DPO dashboard)
 */
export async function getAllBreaches(
  status?: string,
  limit = 100
): Promise<BreachRecord[]> {
  let query = adminDb.collection("dataBreaches").orderBy("createdAt", "desc");

  if (status) {
    query = query.where("status", "==", status);
  }

  // firestore-list: internal — DPO dashboard page; not a customer's complete list.
  const snapshot = await query.limit(limit).get();

  return snapshot.docs.map((doc) =>
    mapBreach(doc.id, doc.data() as Record<string, unknown>)
  );
}

/**
 * Get open/critical breaches (for DPO alerting)
 */
export async function getActiveBreaches(): Promise<BreachRecord[]> {
  const snapshot = await adminDb
    .collection("dataBreaches")
    .where("status", "in", ["open", "contained"])
    .orderBy("createdAt", "desc")
    .get();

  return snapshot.docs.map((doc) =>
    mapBreach(doc.id, doc.data() as Record<string, unknown>)
  );
}
