import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import {
  applyRequestCounterDelta,
  requestCounterDelta,
} from "@/lib/analytics/requestCounters";
import { withErrorHandler } from "@/utils/errors";
import { requireAdmin, getAdminAuthError } from "@/lib/adminAuth";
import { recordAdminAudit } from "@/lib/adminAudit";
import { roundMoney } from "@/lib/paypal/amounts";
import { remainingRefundable } from "@/lib/paypal/refundSettlement";

export const POST = withErrorHandler(
  async (
    req: NextRequest,
    {
      params,
    }: {
      params: Promise<{ requestId: string }>;
    }
  ) => {
    try {
      /*
       * ========================================
       * ADMIN AUTHORIZATION
       * ========================================
       */

      const admin = await requireAdmin(req);

      /*
       * ========================================
       * REQUEST ID
       * ========================================
       */

      const { requestId } = await params;

      if (!requestId) {
        return NextResponse.json(
          {
            success: false,
            error: "Request ID is required.",
          },
          { status: 400 }
        );
      }

      /*
       * ========================================
       * GET REQUEST
       * ========================================
       */

      const requestRef = adminDb.collection("requests").doc(requestId);

      const snapshot = await requestRef.get();

      if (!snapshot.exists) {
        return NextResponse.json(
          {
            success: false,
            error: "Request not found.",
          },
          { status: 404 }
        );
      }

      const request = snapshot.data();

      /*
       * ========================================
       * ADMIN REFUND ELIGIBILITY
       * ========================================
       *
       * This is intentionally different from
       * the customer refund endpoint.
       *
       * ONLY admins can call this endpoint.
       *
       * Admin refunds are available when the
       * order has already reached PURCHASED.
       */

      if (request?.status !== "purchased") {
        return NextResponse.json(
          {
            success: false,
            error:
              "An admin refund can only be initiated for a purchased request.",
          },
          { status: 400 }
        );
      }

      /*
       * ========================================
       * PREVENT DUPLICATE REFUNDS
       * ========================================
       */

      if (request?.refundRequest) {
        return NextResponse.json(
          {
            success: false,
            error: "A refund workflow already exists for this request.",
          },
          { status: 400 }
        );
      }

      /*
       * ========================================
       * GET PAYMENT
       * ========================================
       */

      const payment = request?.payment;

      if (!payment) {
        return NextResponse.json(
          {
            success: false,
            error: "No payment was found for this request.",
          },
          { status: 400 }
        );
      }

      /*
       * ========================================
       * CALCULATE AMOUNTS
       * ========================================
       *
       * The refundable remainder comes from the partial refunds already
       * recorded, not from the original payment: partial refunds leave the
       * request "purchased" with no refundRequest, so neither guard above
       * catches them, and splitting the original amounts again would return
       * money that has already been returned. A full refund after partials
       * therefore refunds exactly what is left; when nothing is left, there
       * is nothing to initiate.
       */
      const paidWallet = Math.max(
        0,
        roundMoney(Number(payment.walletAmount ?? 0))
      );

      const paidPaypal = Math.max(
        0,
        roundMoney(Number(payment.paypalAmount ?? 0))
      );

      const remaining = remainingRefundable(
        { wallet: paidWallet, paypal: paidPaypal },
        request?.partialRefunds
      );

      const amount = roundMoney(remaining.wallet + remaining.paypal);

      if (!Number.isFinite(amount) || amount <= 0) {
        return NextResponse.json(
          {
            success: false,
            error: "This request has already been refunded in full.",
          },
          { status: 400 }
        );
      }

      const walletAmount = remaining.wallet;

      const paypalAmount = remaining.paypal;

      if (
        !Number.isFinite(walletAmount) ||
        walletAmount < 0 ||
        !Number.isFinite(paypalAmount) ||
        paypalAmount < 0
      ) {
        return NextResponse.json(
          {
            success: false,
            error: "Invalid payment breakdown.",
          },
          { status: 400 }
        );
      }

      /*
       * ========================================
       * CREATE ADMIN REFUND WORKFLOW
       * ========================================
       *
       * The admin is initiating this refund.
       *
       * There is NO customer request involved.
       *
       * We still use the same refundRequest
       * structure so the existing
       * RefundActionCard can process it.
       */

      const refundBatch = adminDb.batch();
      refundBatch.update(requestRef, {
        status: "refund_requested",

        refundRequest: {
          status: "requested",

          /*
           * Admin has not selected a destination
           * yet.
           *
           * The next admin step will determine
           * whether this goes to:
           *
           * wallet
           * original_payment
           * original_sources
           */
          preference: "original_sources",

          amount,

          walletAmount: walletAmount > 0 ? walletAmount : 0,

          paypalAmount: paypalAmount > 0 ? paypalAmount : 0,

          requestedAt: FieldValue.serverTimestamp(),

          /*
           * Mark this as admin initiated.
           */
          initiatedBy: "admin",
        },

        "statusHistory.refund_requested": FieldValue.serverTimestamp(),

        updatedAt: FieldValue.serverTimestamp(),
      });

      applyRequestCounterDelta(
        refundBatch,
        requestCounterDelta(request, {
          ...request,
          status: "refund_requested",
        })
      );
      await refundBatch.commit();

      await recordAdminAudit({
        actorUid: admin.uid,
        actorEmail: admin.email,
        action: "refund.initiated",
        targetType: "request",
        targetId: requestId,
        detail: { amount, walletAmount, paypalAmount },
      });

      return NextResponse.json({
        success: true,

        requestId,

        status: "refund_requested",

        refundRequest: {
          status: "requested",

          amount,

          walletAmount: walletAmount > 0 ? walletAmount : 0,

          paypalAmount: paypalAmount > 0 ? paypalAmount : 0,
        },
      });
    } catch (error) {
      /*
       * ========================================
       * ADMIN AUTH ERRORS
       * ========================================
       */

      const authError = getAdminAuthError(error);

      if (
        authError.status !== 500 ||
        (error instanceof Error &&
          [
            "AUTHENTICATION_REQUIRED",
            "INVALID_AUTHENTICATION",
            "USER_PROFILE_NOT_FOUND",
            "ADMIN_ACCESS_REQUIRED",
          ].includes(error.message))
      ) {
        return NextResponse.json(
          {
            success: false,
            error: authError.error,
          },
          {
            status: authError.status,
          }
        );
      }

      /*
       * ========================================
       * UNKNOWN ERROR
       * ========================================
       */

      console.error("Admin refund initiation error:", error);

      return NextResponse.json(
        {
          success: false,
          error: "Unable to initiate admin refund.",
        },
        { status: 500 }
      );
    }
  }
);
