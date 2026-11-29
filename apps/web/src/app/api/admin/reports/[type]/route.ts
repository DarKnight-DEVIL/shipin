import { NextRequest, NextResponse } from "next/server";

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

async function collect(
  query: ReturnType<typeof adminDb.collection>,
  timestampField: string,
  from?: Date,
  to?: Date
): Promise<Record<string, unknown>[]> {
  const rows: Record<string, unknown>[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < MAX_PAGES; page += 1) {
    let paged = query.orderBy(timestampField).limit(PAGE_LIMIT);
    if (pageToken) paged = paged.startAfter(pageToken) as typeof paged;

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
    if (snapshot.empty || snapshot.size < PAGE_LIMIT) break;

    const last = snapshot.docs[snapshot.docs.length - 1];
    pageToken = (last.data()[timestampField] as { toDate?: () => Date })
      ?.toDate?.()
      .toISOString();
  }

  return rows;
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
      admin = await requireAdmin(req, "reports");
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

    if (type === "requests") {
      const docs = await collect(
        adminDb.collection("requests"),
        "createdAt",
        from,
        to
      );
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
      const docs = await collect(
        adminDb.collection("requests"),
        "createdAt",
        from,
        to
      );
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
      const docs = await collect(
        adminDb.collection("walletTransactions"),
        "createdAt",
        from,
        to
      );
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
