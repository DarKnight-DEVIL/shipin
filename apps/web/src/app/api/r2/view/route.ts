import { NextRequest, NextResponse } from "next/server";
import { withErrorHandler } from "@/utils/errors";

import { GetObjectCommand } from "@aws-sdk/client-s3";

import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { getR2Client, getR2BucketName } from "@/lib/r2";

import { requireAuthAccount } from "@/lib/auth";
import { getAdminAuthError, requireAdmin } from "@/lib/adminAuth";

import { authorizeInspectionAccess, parseInspectionKey } from "@/lib/r2Access";
import { r2UrlTtlSeconds } from "@/lib/r2UrlPolicy";
import { readAndValidateBody, r2ViewBodySchema } from "@/lib/validation";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

function badKey(error: string) {
  return NextResponse.json(
    { success: false, error, code: "INVALID_REQUEST_BODY" },
    { status: 400, headers: NO_STORE }
  );
}

export const POST = withErrorHandler(async (request: NextRequest) => {
  /*
   * The shared gate, not a hand-rolled token check: App Check (when
   * enforced), a verified email and an account that has not been disabled,
   * suspended, banned or deleted. A bare verifyIdToken kept serving a banned
   * customer's inspection photos for up to an hour, because the token outlives
   * the account state that the users/{uid} document carries.
   */
  const auth = await requireAuthAccount(request);
  if (auth instanceof NextResponse) {
    // Auth denials carry no body worth caching either.
    auth.headers.set("Cache-Control", "no-store");
    return auth;
  }

  const uid = auth.token.uid;

  const parsed = await readAndValidateBody(request, r2ViewBodySchema);

  if (!parsed.success) {
    // The reason goes to the log, not the response: the response stays a stable
    // client-facing message, while a CI-only parse failure says exactly why.
    console.error("[r2-view] body rejected:", parsed.error);
    return badKey("Inspection photo keys are required.");
  }

  /*
   * The key decides what this is. `parseInspectionKey` is the whole check: it
   * accepts only `inspection/<requestId>/<file>`, so `labels/` — which nothing
   * writes yet and no authorizer covers — is refused here rather than trusted.
   */
  const keys = [...new Set(parsed.data.keys)];
  const requestIds: string[] = [];

  for (const key of keys) {
    const requestId = parseInspectionKey(key);

    if (!requestId) return badKey("Invalid inspection photo path.");

    requestIds.push(requestId);
  }

  /*
   * One authorization decision per request, not per photo: a gallery is a
   * dozen keys of one request, and the decision costs two Firestore reads.
   */
  const decisions = await Promise.all(
    [...new Set(requestIds)].map((requestId) =>
      authorizeInspectionAccess(uid, requestId)
    )
  );

  // A stranger and a missing request share this answer: telling a caller "this
  // exists but is not yours" turns the endpoint into an id oracle.
  if (decisions.includes(null)) {
    return NextResponse.json(
      {
        success: false,
        error: "Request not found.",
        code: "REQUEST_NOT_FOUND",
      },
      { status: 404, headers: NO_STORE }
    );
  }

  /*
   * The owner reads their own photos with the customer gate. A staff read is an
   * administrator action, so it takes the admin gate once for the whole batch:
   * role plus MFA (a TOTP or backup code, or the elevated session cookie).
   */
  if (decisions.includes("staff")) {
    try {
      await requireAdmin(request);
    } catch (error) {
      const authError = getAdminAuthError(error);

      return NextResponse.json(
        { success: false, error: authError.error, code: authError.code },
        { status: authError.status, headers: NO_STORE }
      );
    }
  }

  /*
   * Temporary private URLs. The lifetime comes from `r2UrlPolicy`, which is per
   * purpose and tunable: a warehouse review takes longer than the 15 minutes
   * this used to hard-code, and it is a different exposure from a shipping label.
   */
  const client = getR2Client();
  const bucket = getR2BucketName();
  const expiresIn = r2UrlTtlSeconds("inspection");

  const signed = await Promise.all(
    keys.map(async (key) => {
      const url = await getSignedUrl(
        client,
        new GetObjectCommand({ Bucket: bucket, Key: key }),
        { expiresIn }
      );

      return [key, url] as const;
    })
  );

  return NextResponse.json(
    { success: true, urls: Object.fromEntries(signed) },
    { status: 200, headers: NO_STORE }
  );
});
