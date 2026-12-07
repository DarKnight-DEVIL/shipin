import crypto from "crypto";
import { NextResponse } from "next/server";
import { PutObjectCommand } from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";

import { getAdminAuthError, requireAdmin } from "@/lib/adminAuth";
import { getR2BucketName, getR2Client } from "@/lib/r2";
import {
  MAX_VIDEO_BYTES,
  VIDEO_UPLOAD_URL_TTL_SECONDS,
  inspectionVideoKey,
} from "@/lib/r2Media";
import { r2UploadUrlBodySchema, readAndValidateBody } from "@/lib/validation";
import { withErrorHandler } from "@/utils/errors";

export const runtime = "nodejs";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Ask for a presigned PUT for one inspection clip.
 *
 * A 100 MB clip cannot pass through this function — the existing photo route
 * buffers the whole file in `arrayBuffer()`, which is fine at 10 MB and not at
 * 100 — so the browser PUTs the bytes straight to R2 and this route only mints
 * the URL. Like the photo upload it takes the admin gate (role + MFA): evidence
 * is staff work.
 *
 * The URL is not the record. The key it returns is inert until the append route
 * has HEADed the object and written it into the request document, so a minted
 * URL that is never used leaves nothing a customer can read.
 */
export const POST = withErrorHandler(async (request: Request) => {
  try {
    await requireAdmin(request);
  } catch (error) {
    const authError = getAdminAuthError(error);

    return NextResponse.json(
      { success: false, error: authError.error },
      { status: authError.status }
    );
  }

  const parsed = await readAndValidateBody(request, r2UploadUrlBodySchema);

  if (!parsed.success) {
    return NextResponse.json(
      {
        success: false,
        error: parsed.message ?? "The video details are not valid.",
        code: "INVALID_REQUEST_BODY",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  const { requestId, contentType, sizeBytes } = parsed.data;

  const key = inspectionVideoKey(requestId, crypto.randomUUID(), contentType);

  let uploadUrl: string;

  try {
    uploadUrl = await getSignedUrl(
      getR2Client(),
      new PutObjectCommand({
        Bucket: getR2BucketName(),
        Key: key,
        ContentType: contentType,
        ContentLength: sizeBytes,
        // The request id in object metadata mirrors the photo route, so a
        // bucket listing can be traced back to a request without Firestore.
        Metadata: { requestid: requestId },
      }),
      {
        expiresIn: VIDEO_UPLOAD_URL_TTL_SECONDS,
        signableHeaders: new Set(["content-type", "content-length"]),
      }
    );
  } catch (error) {
    console.error("R2 video upload URL error:", error);

    return NextResponse.json(
      { success: false, error: "Unable to prepare the video upload." },
      { status: 500, headers: NO_STORE }
    );
  }

  return NextResponse.json(
    {
      success: true,
      key,
      uploadUrl,
      expiresIn: VIDEO_UPLOAD_URL_TTL_SECONDS,
      maxBytes: MAX_VIDEO_BYTES,
    },
    { status: 200, headers: NO_STORE }
  );
});
