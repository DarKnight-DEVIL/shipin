import { NextRequest, NextResponse } from "next/server";

import { requireAuthWithProfile } from "@/lib/auth";
import {
  claimIdempotentRequest,
  readIdempotencyKey,
  releaseIdempotentClaim,
  rememberIdempotentResponse,
} from "@/lib/idempotency";
import { validateBody, completeWalletBodySchema } from "@/lib/validation";
import { withErrorHandler } from "@/utils/errors";
import {
  processWalletPayment,
  walletPaymentErrorResponse,
} from "@/features/wallet/services/walletPayment";

/**
 * POST /api/payment/complete-wallet
 *
 * Requires an authenticated customer who OWNS the request, and runs the
 * balance-check + deduction inside a Firestore transaction so concurrent
 * requests cannot double-spend the wallet.
 *
 * Previously this endpoint had no auth and used a read-then-write batch,
 * which is a classic TOCTOU race: two concurrent calls could both pass the
 * balance check and both deduct, driving the balance negative.
 */
export const POST = withErrorHandler(async (req: NextRequest) => {
  // --- 1. Authenticate the caller ---
  const auth = await requireAuthWithProfile(req);
  if (auth instanceof NextResponse) return auth;

  // --- 2. Parse and validate body ---
  //
  // Only the request id is read. The amount used to come from this body, which
  // let a caller settle a $500 request with `amount: 1`; it is now derived from
  // the stored quote inside the service's transaction. An older client that
  // still sends `amount` is simply stripped by the schema.
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json(
      { success: false, error: "Invalid JSON body." },
      { status: 400 }
    );
  }

  const parsed = validateBody(body, completeWalletBodySchema);

  if (!parsed.success) {
    return NextResponse.json(
      { success: false, error: "A valid request ID is required." },
      { status: 400 }
    );
  }

  const { requestId } = parsed.data;

  // --- 2b. Claim the key before charging ---
  //
  // The client sends this key again when it retries after a dropped response.
  // Without the replay, that retry would reach the service and come back as
  // ALREADY_PAID — a successful payment reported to the customer as a failure.
  //
  // A read followed by a write is a check-then-act race: two concurrent
  // duplicates both see no record, both call the service, and the loser is the
  // one answered ALREADY_PAID. `claimIdempotentRequest` takes a short-lived
  // SET NX before the write, so exactly one attempt reaches the service; the
  // other replays the winner's response or is told to retry.
  //
  // The claim is taken only after auth and body validation, so a rejected
  // submit never holds the key. A rejected payment does hold it until the
  // 60s lease expires, which is the safe direction: an immediate retry of a
  // failed charge answers 409 instead of repeating it.
  const idempotencyKey = readIdempotencyKey(req);
  const replayScope = {
    uid: auth.profile.uid,
    scope: "wallet.complete",
    key: idempotencyKey ?? "",
  };

  // Held so the failure path can give the claim back; see the catch below.
  let claimToken: string | undefined;

  if (idempotencyKey) {
    const claim = await claimIdempotentRequest(replayScope);

    if (claim.kind === "replay") {
      return NextResponse.json(claim.response.body, {
        status: claim.response.status,
      });
    }

    if (claim.kind === "in_progress") {
      return NextResponse.json(
        {
          success: false,
          error: "This payment is already being completed. Retry shortly.",
          code: "IDEMPOTENCY_IN_PROGRESS",
        },
        { status: 409, headers: { "Retry-After": "1" } }
      );
    }

    claimToken = claim.token;
  }

  // --- 3. Delegate to the wallet service ---
  try {
    const result = await processWalletPayment(requestId, auth.profile.uid);

    const body = {
      success: true,
      transactionId: result.transactionId,
    };

    if (idempotencyKey) {
      await rememberIdempotentResponse(replayScope, { status: 200, body });
    }

    return NextResponse.json(body);
  } catch (error) {
    /*
     * The attempt is over, so give the claim back. Otherwise a retry inside the
     * 60s lease is answered 409 for work nobody is doing, and the customer
     * waits a minute to be told the real reason (an insufficient balance, a
     * missing quote) — or, worse, retries a payment that already failed.
     */
    if (claimToken) {
      await releaseIdempotentClaim({ ...replayScope, token: claimToken });
    }

    const known = walletPaymentErrorResponse(error);
    if (known) {
      return NextResponse.json(
        { success: false, error: known.message, code: known.code },
        { status: known.status }
      );
    }

    return NextResponse.json(
      { success: false, error: "Internal server error." },
      { status: 500 }
    );
  }
});
