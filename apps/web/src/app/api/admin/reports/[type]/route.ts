import { NextRequest, NextResponse } from "next/server";
import type { Query, QueryDocumentSnapshot } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { recordAdminAudit } from "@/lib/adminAudit";
import { withErrorHandler, createShipINError } from "@/utils/errors";
import { getAdminAuthError, requireAdmin } from "@/lib/adminAuth";
import { reportQuerySchema } from "@/lib/validation";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Firestore caps a single read batch; page until the window is covered. */
const PAGE_LIMIT = 300;
const MAX_PAGES = 20;

type ReportType = "requests" | "payments" | "wallet";

const REPORT_TYPES: readonly ReportType[] = ["requests", "payments", "wallet"];

/**
 * Escape one CSV field: quote anything holding a comma, quote, or newline, and
 * neutralise the spreadsheet formula prefix (=, +, -, @) so a crafted tracking
 * id or customer name cannot become a live formula in the operator's Excel.
 */
function csvField(value: unknown): string {
  const raw =
    value === null || value === undefined
      ? ""
      : value instanceof Date
        ? value.toISOString()
        : String(value);
  const guarded = /^[=+\-@]/.test(raw) ? `'${raw}` : raw;
  return /[",\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

function csvRow(fields: unknown[]): string {
  return fields.map(csvField).join(",");
}

function isoDate(value?: { toDate?: () => Date } | Date | string): string {
  if (!value) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "string") return value;
  return value.toDate ? value.toDate().toISOString() : "";
}

function inWindow(
  value?: { toDate?: () => Date } | Date | string,
  from?: Date,
  to?: Date
): boolean {
  if (!from && !to) return true;
  const iso = isoDate(value);
  if (!iso) return false;
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return false;
  if (from && t < from.getTime()) return false;
  if (to && t > to.getTime()) return false;
  return true;
}

interface Collected {
  rows: Record<string, unknown>[];
  /** True when the window holds more rows than one export is allowed to carry. */
  truncated: boolean;
}

async function collect(
  query: ReturnType<typeof adminDb.collection>,
  timestampField: string,
  from?: Date,
  to?: Date
): Promise<Collected> {
  const rows: Record<string, unknown>[] = [];
  let cursor: QueryDocumentSnapshot | undefined;

  /*
   * The range is part of the query, not only of the row mapper. Ordering by the
   * timestamp and filtering afterwards reads the collection from its oldest
   * document, so a window near the end could spend every page before reaching
   * its first matching row.
   */
  let scoped: Query = query;
  if (from) scoped = scoped.where(timestampField, ">=", from);
  if (to) scoped = scoped.where(timestampField, "<=", to);

  for (let page = 0; page < MAX_PAGES; page += 1) {
    // firestore-list: pagination — one page of the export window at a time.
    let paged = scoped.orderBy(timestampField).limit(PAGE_LIMIT);

    /*
     * The cursor is the last DocumentSnapshot, not a copy of its timestamp.
     * A value of a different type than the ordered field (an ISO string against
     * a Firestore Timestamp) sorts after every row of that field, which made
     * page two empty and truncated every export at one page. A snapshot cursor
     * also carries the document key the SDK appends to the implicit order, so
     * rows sharing a timestamp are neither skipped nor repeated.
     */
    if (cursor) paged = paged.startAfter(cursor);

    const snapshot = await paged.get();
    for (const doc of snapshot.docs) {
      const data = doc.data() as Record<string, unknown>;
      if (
        inWindow(
          data[timestampField] as { toDate?: () => Date } | Date | string,
          from,
          to
        )
      )
        // The id travels with the row: every report leads with it, and the
        // data object alone does not carry it.
        rows.push({ ...data, id: doc.id });
    }

    if (snapshot.empty || snapshot.size < PAGE_LIMIT) {
      return { rows, truncated: false };
    }

    cursor = snapshot.docs[snapshot.docs.length - 1];
  }

  // The last page filled the budget, so there are rows this export did not read.
  return { rows, truncated: true };
}

/**
 * GET /api/admin/reports/[type]
 *
 * The operator's own data, as CSV: requests, payments (one row per captured
 * order with its wallet/PayPal split and fee), or the wallet ledger. Bounded to
 * a 92-day window so "download everything" is a deliberate act, audited with
 * the actor and the window, and scoped to `reports`.
 *
 * The CSV guards against formula injection: a field starting with =, +, - or @
 * is prefixed with an apostrophe, so a crafted customer name cannot execute as
 * a spreadsheet formula when the file is opened.
 */
export const GET = withErrorHandler(
  async (req: NextRequest, context: { params: Promise<{ type: string }> }) => {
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

    const { type } = await context.params;
    if (!REPORT_TYPES.includes(type as ReportType)) {
      throw createShipINError(
        "Unknown report type. Use requests, payments or wallet.",
        "VALIDATION_ERROR",
        400
      );
    }

    const url = new URL(req.url);
    const parsedQuery = reportQuerySchema.safeParse({
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
    });
    if (!parsedQuery.success) {
      throw createShipINError(
        parsedQuery.error.issues[0]?.message ?? "Invalid range.",
        "VALIDATION_ERROR",
        400
      );
    }

    const from = parsedQuery.data.from
      ? new Date(`${parsedQuery.data.from}T00:00:00Z`)
      : undefined;
    const to = parsedQuery.data.to
      ? new Date(`${parsedQuery.data.to}T23:59:59Z`)
      : undefined;

    let header: string[];
    let rows: string[][];
    let truncated = false;

    if (type === "requests") {
      const { rows: docs, truncated: capped } = await collect(
        adminDb.collection("requests"),
        "createdAt",
        from,
        to
      );
      truncated = capped;
      header = [
        "requestId",
        "createdAt",
        "status",
        "customerEmail",
        "amount",
        "amountPaid",
        "walletAmount",
        "paypalAmount",
        "trackingId",
      ];
      rows = docs.map((d) => {
        const payment = (d.payment ?? {}) as Record<string, unknown>;
        const refund = (d.refundRequest ?? {}) as Record<string, unknown>;
        return [
          String(d.id ?? ""),
          isoDate(d.createdAt as { toDate?: () => Date }),
          String(d.status ?? ""),
          String(d.customerEmail ?? ""),
          String(payment.amount ?? ""),
          String(payment.amountPaid ?? ""),
          // A refund in flight shows as negative money back to the customer.
          String(refund.walletAmount ?? ""),
          String(refund.paypalAmount ?? ""),
          String(d.trackingId ?? ""),
        ];
      });
    } else if (type === "payments") {
      const { rows: docs, truncated: capped } = await collect(
        adminDb.collection("requests"),
        "createdAt",
        from,
        to
      );
      truncated = capped;
      header = [
        "requestId",
        "paidAt",
        "provider",
        "orderId",
        "captureId",
        "amount",
        "amountPaid",
        "walletAmount",
        "paypalAmount",
        "processingFee",
        "currency",
        "status",
      ];
      rows = docs
        .filter((d) => d.payment && (d.payment as Record<string, unknown>).amountPaid)
        .map((d) => {
          const p = d.payment as Record<string, unknown>;
          return [
            String(d.id ?? ""),
            isoDate(p.paidAt as { toDate?: () => Date }),
            String(p.provider ?? ""),
            String(p.orderId ?? ""),
            String(p.captureId ?? ""),
            String(p.amount ?? ""),
            String(p.amountPaid ?? ""),
            String(p.walletAmount ?? ""),
            String(p.paypalAmount ?? ""),
            String(p.processingFee ?? ""),
            String(p.currency ?? ""),
            String(d.status ?? ""),
          ];
        });
    } else {
      const { rows: docs, truncated: capped } = await collect(
        adminDb.collection("walletTransactions"),
        "createdAt",
        from,
        to
      );
      truncated = capped;
      header = [
        "at",
        "userId",
        "type",
        "amount",
        "balanceAfter",
        "requestId",
        "description",
      ];
      rows = docs.map((d) => [
        isoDate(d.createdAt as { toDate?: () => Date }),
        String(d.userId ?? ""),
        String(d.type ?? ""),
        String(d.amount ?? ""),
        String(d.balanceAfter ?? ""),
        String(d.requestId ?? ""),
        String(d.description ?? ""),
      ]);
    }

    /*
     * A partial financial report is worse than no report: it looks complete and
     * is used to reconcile money. Refuse instead, and say what to do about it.
     */
    if (truncated) {
      throw createShipINError(
        "This range holds more rows than one export carries. Narrow the dates.",
        "REPORT_TOO_LARGE",
        400
      );
    }

    await recordAdminAudit({
      actorUid: admin.uid,
      actorEmail: admin.email ?? null,
      action: "report.exported",
      targetType: "user",
      targetId: type,
      detail: { rows: rows.length, from: parsedQuery.data.from ?? null, to: parsedQuery.data.to ?? null },
    });

    const csv = [header, ...rows].map(csvRow).join("\r\n");
    const stamp = new Date().toISOString().slice(0, 10);

    return new NextResponse(csv, {
      status: 200,
      headers: {
        ...NO_STORE,
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="shipin-${type}-${stamp}.csv"`,
      },
    });
  }
);
