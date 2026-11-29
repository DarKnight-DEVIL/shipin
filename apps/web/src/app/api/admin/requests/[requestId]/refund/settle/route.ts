import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebaseAdmin";
import { requireAdmin, getAdminAuthError } from "@/lib/adminAuth";
import { recordAdminAudit } from "@/lib/adminAudit";
import { withErrorHandler, createShipINError } from "@/utils/errors";
import { settleRefund } from "@/lib/paypal/settleRefund";
import {
  requestIdSchema,
  settleRefundBodySchema,
  validateBody,
} from "@/lib/validation";

/** Turn a requireAdmin rejection into the 401/403 the admin client expects. */
async function requireAdminOrThrow(request: NextRequest) {
  try {
    return await requireAdmin(request, "money");
  } catch (error) {
    const authError = getAdminAuthError(error);
    throw createShipINError(
      authError.error,
      "AUTHORIZATION_ERROR",
      authError.status
    );
  }
}

/**
 * POST /api/admin/requests/[requestId]/refund/settle
 *
 * The one endpoint that finishes a full refund. A refund that owes a PayPal
 * share is settled here with the PayPal transaction id the admin just refunded;
 * a wallet-only refund is settled with an empty body. Either way the wallet
 * share is credited, the PayPal share (when there is one) is registered, and the
 * request closes in the same transaction, so a refund cannot be left with one
 * portion returned.
 *
 * The money itself was already moved by the admin (through the PayPal dashboard
 * or by this wallet credit), so nothing here talks to PayPal. What it guarantees
 * is that both portions are recorded together and that a retry of a committed
 * refund is refused as already completed rather than paying twice.
 */
export const POST = withErrorHandler(
  async (
    request: NextRequest,
    context: { params: Promise<{ requestId: string }> }
  ) => {
    const admin = await requireAdminOrThrow(request);

    const validatedParams = requestIdSchema.safeParse(await context.params);
    if (!validatedParams.success) {
      throw createShipINError("Invalid request ID.", "VALIDATION_ERROR", 400);
    }

    const { requestId } = validatedParams.data;

    // A wallet-only refund sends no body at all.
    let body: unknown = {};
    try {
      body = await request.json();
    } catch {
      body = {};
    }

    const parsedBody = validateBody(body ?? {}, settleRefundBodySchema);
    if (!parsedBody.success) {
      throw createShipINError("Invalid request body.", "VALIDATION_ERROR", 400);
    }

    const { amount, transactionId } = parsedBody.data;

    const settlement = await settleRefund({
      requestRef: adminDb.collection("requests").doc(requestId),
      ...(transactionId !== undefined && amount !== undefined
        ? { paypal: { transactionId, amount } }
        : {}),
      walletTransactionRef: adminDb.collection("walletTransactions").doc(),
      actor: { uid: admin.uid, email: admin.email ?? null },
    });

    if (!settlement.ok) {
      throw createShipINError(
        settlement.error,
        settlement.code ?? "REFUND_SETTLEMENT_FAILED",
        settlement.status
      );
    }

    await recordAdminAudit({
      actorUid: admin.uid,
      actorEmail: admin.email,
      action: "refund.settled",
      targetType: "request",
      targetId: requestId,
      detail: {
        walletCredited: settlement.walletCredited,
        paypalAmount: settlement.paypalRecorded,
        transactionId: transactionId ?? null,
      },
    });

    return NextResponse.json({
      success: true,
      requestId,
      refund: {
        status: "completed",
        walletCredited: settlement.walletCredited,
        paypalAmount: settlement.paypalRecorded,
        transactionId: transactionId ?? null,
      },
    });
  }
);
