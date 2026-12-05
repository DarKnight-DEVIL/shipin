import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { requireAuthWithProfile } from "@/lib/auth";
import { createRequestBodySchema, readAndValidateBody } from "@/lib/validation";
import { enforceAgeGate } from "@/lib/compliance/ageOps";
import {
  claimIdempotentRequest,
  readIdempotencyKey,
  releaseIdempotentClaim,
  rememberIdempotentResponse,
} from "@/lib/idempotency";
import { withErrorHandler } from "@/utils/errors";
import {
  applyRequestCounterDelta,
  requestCounterDelta,
} from "@/lib/analytics/requestCounters";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * POST /api/requests
 *
 * Create a request. Customer only, and the only write path into the
 * `requests` collection for a customer.
 *
 * The route replaces the client-side Firestore write the new-request page
 * was wired to (`createRequest` in `features/requests/services/requests.ts`,
 * never called — the page has always POSTed to this path, which did not
 * exist, so every submit 404ed).
 *
 * What the server owns, deliberately:
 *   - the SKU cap (`items` is capped at 3 by the schema) — more products
 *     belong in additional-item requests, which are quoted and billed
 *     separately;
 *   - the shipping address, resolved from the caller's own address book by
 *     id, so a request cannot be created with somebody else's — or an
 *     invented — address;
 *   - the customer identity: email and name come from the verified token and
 *     the profile, never from the body;
 *   - the workflow clock: `status: "submitted"` and `statusHistory.submitted`
 *     are set here, not by the client.
 */
export const POST = withErrorHandler(async (request: NextRequest) => {
  const auth = await requireAuthWithProfile(request);
  if (auth instanceof NextResponse) return auth;

  // DPDP Act 2023 §9: an account under 18 without verified parental consent
  // cannot place requests, and neither can an account whose age is unknown —
  // the gate can only judge an age it was told. A missing DOB gets its own
  // code (DOB_REQUIRED) so the request form can collect it inline instead of
  // sending the customer to Settings.
  const gate = await enforceAgeGate(auth.profile.uid);

  if (!gate.allowed) {
    return NextResponse.json(
      {
        success: false,
        error: gate.error ?? "This account cannot place requests yet.",
        code:
          gate.reason === "dob_required" ? "DOB_REQUIRED" : "AGE_GATE_BLOCKED",
      },
      { status: 403, headers: NO_STORE }
    );
  }

  const parsed = await readAndValidateBody(request, createRequestBodySchema);

  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        // The schema's own copy — "A request can include up to 3 products." —
        // is what a stuck customer needs; the generic envelope is for machines.
        error: parsed.message ?? parsed.error,
        code: "INVALID_REQUEST_BODY",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  const { items, addressId, serviceSelections, notes } = parsed.data;

  // Idempotency: a double-submit or a retried POST (the client retries
  // idempotent writes once on a dropped connection) must not create two
  // requests in the queue. The key identifies one user intent — the client
  // mints it per submit call and its retry path reuses it — and the first
  // success is replayed instead of acting again.
  const idempotencyKey = readIdempotencyKey(request);
  const replayScope = {
    uid: auth.profile.uid,
    scope: "request.create",
    key: idempotencyKey ?? "",
  };

  // Addresses live in the caller's own subcollection, so the path itself is the
  // ownership check: an id from somebody else's book simply does not resolve.
  const addressSnapshot = await adminDb
    .collection("users")
    .doc(auth.profile.uid)
    .collection("addresses")
    .doc(addressId)
    .get();

  if (!addressSnapshot.exists) {
    return NextResponse.json(
      { success: false, error: "Address not found." },
      { status: 404, headers: NO_STORE }
    );
  }

  const address = addressSnapshot.data() ?? {};

  // The verified email is the identity of record; the profile's display name
  // is what admins see in the queue. Neither comes from the body.
  const profileSnapshot = await adminDb
    .collection("users")
    .doc(auth.profile.uid)
    .get();

  const profile = profileSnapshot.data() ?? {};

  // Claim only once the body and address are known good: a rejected submit
  // must not hold the key, and a concurrent duplicate must not reach `add`.
  let claimToken: string | undefined;

  if (idempotencyKey) {
    const claim = await claimIdempotentRequest(replayScope);
    if (claim.kind === "replay") {
      return NextResponse.json(claim.response.body, {
        status: claim.response.status,
        headers: NO_STORE,
      });
    }
    if (claim.kind === "in_progress") {
      return NextResponse.json(
        {
          success: false,
          error: "This request is already being placed. Retry shortly.",
          code: "IDEMPOTENCY_IN_PROGRESS",
        },
        { status: 409, headers: { ...NO_STORE, "Retry-After": "1" } }
      );
    }

    claimToken = claim.token;
  }

  /*
   * Give the claim back if the write fails. Holding it for the full 60s would
   * answer "in progress" to the retry the client makes after a 500, for work
   * that never happened. Only the create is wrapped: a failure after it (there
   * is none today) must keep the claim, because the request already exists.
   */
  let docRef: { id: string };

  try {
    const requestRef = adminDb.collection("requests").doc();
    const newRequest = {
      userId: auth.profile.uid,
      email:
        typeof auth.token.email === "string" && auth.token.email
          ? auth.token.email
          : typeof profile.email === "string"
            ? profile.email
            : "",
      customerName:
        typeof profile.displayName === "string" ? profile.displayName : "",
      items,
      shippingAddress: address,
      notes: notes ?? "",
      serviceSelections,
      status: "submitted",
      statusHistory: { submitted: FieldValue.serverTimestamp() },
      schemaVersion: 1,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    };

    /*
     * The request and its counters commit together. The delta never needs the
     * date here: a request is created as `submitted`, and the counters only
     * read `createdAt` for a paid status, so the server-timestamp sentinel is
     * dropped rather than faked. If creation ever writes a paid status, derive
     * the month from the clock at write time and add it back.
     */
    const batch = adminDb.batch();
    batch.set(requestRef, newRequest);
    applyRequestCounterDelta(
      batch,
      requestCounterDelta(null, { ...newRequest, createdAt: undefined })
    );
    await batch.commit();

    docRef = requestRef;
  } catch (error) {
    if (claimToken) {
      await releaseIdempotentClaim({ ...replayScope, token: claimToken });
    }

    throw error;
  }

  const body = { success: true, requestId: docRef.id };

  if (idempotencyKey) {
    await rememberIdempotentResponse(replayScope, { status: 201, body });
  }

  return NextResponse.json(body, {
    status: 201,
    headers: NO_STORE,
  });
});
