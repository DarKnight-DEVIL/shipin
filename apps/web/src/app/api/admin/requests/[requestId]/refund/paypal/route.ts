import { NextRequest, NextResponse } from "next/server";

import { adminDb } from "@/lib/firebaseAdmin";
import { requireAdmin, getAdminAuthError } from "@/lib/adminAuth";
import { recordAdminAudit } from "@/lib/adminAudit";
import { withErrorHandler, createShipINError } from "@/utils/errors";
import { settleRefund } from "@/lib/paypal/settleRefund";
import {
  paypalRefundBodySchema,
  requestIdSchema,
  validateBody,
} from "@/lib/validation";

/** Turn a requireAdmin rejection into the 401/403 the admin client expects. */
async function requireAdminOrThrow(request: NextRequest) {
  try {
    return await requireAdmin(request);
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
 * POST /api/admin/requests/[requestId]/refund/paypal
 *
 * Finishes a full refund: records the PayPal transaction the admin just made
 * and credits the wallet share, in one transaction.
 *
 * The money itself was already returned through the PayPal dashboard, so this
 * endpoint never talks to PayPal. What it guarantees is that the two portions
 * land together: the request closes in the same commit that credits the wallet
 * and registers the transaction id, so there is no state where the PayPal side
 * is recorded and the customer's wallet is still owed (or the reverse). A retry
 * of a committed refund is refused as already completed rather than paying
 * twice.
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

    let body: unknown;
    try {
      body = await request.json();
    } catch {
      throw createShipINError("Invalid request body.", "VALIDATION_ERROR", 400);
    }

    const parsedBody = validateBody(body, paypalRefundBodySchema);
    if (!parsedBody.success) {
      throw createShipINError("Invalid request body.", "VALIDATION_ERROR", 400);
    }

    const { amount, transactionId } = parsedBody.data;

    const settlement = await settleRefund({
      requestRef: adminDb.collection("requests").doc(requestId),
      requestId,
      paypal: { transactionId, amount },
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
      action: "refund.paypal_recorded",
      targetType: "request",
      targetId: requestId,
      detail: {
        amount: settlement.paypalRecorded,
        transactionId,
        walletCredited: settlement.walletCredited,
        fullyRefunded: settlement.settled,
      },
    });

    return NextResponse.json({
      success: true,
      requestId,
      refund: {
        amount: settlement.paypalRecorded,
        transactionId,
        walletCredited: settlement.walletCredited,
        status: settlement.settled ? "completed" : "requested",
      },
    });
  }
);
