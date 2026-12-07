import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";
import { DeleteObjectCommand, HeadObjectCommand } from "@aws-sdk/client-s3";

import { adminDb } from "@/lib/firebaseAdmin";
import { getAdminAuthError, requireAdmin } from "@/lib/adminAuth";
import { recordAdminAudit } from "@/lib/adminAudit";
import { getR2BucketName, getR2Client } from "@/lib/r2";
import {
  MAX_VIDEO_BYTES,
  isAllowedVideoType,
  parseInspectionVideoKey,
  videoSizeMessage,
} from "@/lib/r2Media";
import {
  inspectionVideoBodySchema,
  readAndValidateBody,
  requestIdSchema,
} from "@/lib/validation";
import { withErrorHandler } from "@/utils/errors";

import type { InspectionVideo } from "@/types/request";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Record one uploaded clip against its request.
 *
 * The browser wrote the bytes straight to R2, so this route cannot trust the
 * key it is handed: it re-derives the request id from the key (a key for another
 * request, or under `labels/`, is refused), HEADs the object and stores what R2
 * actually holds rather than what the caller claimed. Without the HEAD, a
 * request document could point at a key that was never uploaded, or at an
 * object of the wrong type.
 *
 * A key already in the document is answered idempotently: a double-submit
 * returns the existing entry instead of adding a second one, and only then is
 * it safe to delete a rejected object, because a referenced key never reaches
 * that branch.
 */
export const POST = withErrorHandler(
  async (
    request: NextRequest,
    { params }: { params: Promise<{ requestId: string }> }
  ) => {
    let admin: Awaited<ReturnType<typeof requireAdmin>>;

    try {
      admin = await requireAdmin(request);
    } catch (error) {
      const authError = getAdminAuthError(error);

      return NextResponse.json(
        { success: false, error: authError.error },
        { status: authError.status }
      );
    }

    const parsedParams = requestIdSchema.safeParse(await params);

    if (!parsedParams.success) {
      return NextResponse.json(
        { success: false, error: "Invalid request ID." },
        { status: 400 }
      );
    }

    const { requestId } = parsedParams.data;

    const parsedBody = await readAndValidateBody(
      request,
      inspectionVideoBodySchema
    );

    if (!parsedBody.success) {
      return NextResponse.json(
        {
          success: false,
          error: parsedBody.message ?? "The video details are not valid.",
        },
        { status: 400, headers: NO_STORE }
      );
    }

    const { id, key, caption = "" } = parsedBody.data;

    const keyParts = parseInspectionVideoKey(key);

    if (!keyParts || keyParts.requestId !== requestId) {
      return NextResponse.json(
        {
          success: false,
          error: "That video key does not belong to this request.",
          code: "VIDEO_KEY_MISMATCH",
        },
        { status: 400, headers: NO_STORE }
      );
    }

    const requestRef = adminDb.collection("requests").doc(requestId);
    const snapshot = await requestRef.get();

    if (!snapshot.exists) {
      return NextResponse.json(
        { success: false, error: "Request not found." },
        { status: 404, headers: NO_STORE }
      );
    }

    const existing = (snapshot.data() ?? {}).warehouse?.inspectionVideos;

    const alreadyRecorded = Array.isArray(existing)
      ? existing.find(
          (video: { url?: unknown; id?: unknown }) =>
            typeof video === "object" && video !== null && video.url === key
        )
      : undefined;

    if (alreadyRecorded) {
      return NextResponse.json(
        { success: true, videoId: alreadyRecorded.id ?? id },
        { status: 200, headers: NO_STORE }
      );
    }

    const client = getR2Client();
    const bucket = getR2BucketName();

    let head: { ContentType?: string; ContentLength?: number };

    try {
      head = await client.send(
        new HeadObjectCommand({ Bucket: bucket, Key: key })
      );
    } catch (error) {
      console.error("[inspection-video] HEAD failed:", error);

      return NextResponse.json(
        {
          success: false,
          error: "The uploaded video could not be found in storage.",
          code: "VIDEO_NOT_UPLOADED",
        },
        { status: 400, headers: NO_STORE }
      );
    }

    const contentType = String(head.ContentType ?? "");
    const sizeBytes = Number(head.ContentLength ?? 0);

    const rejection = !isAllowedVideoType(contentType)
      ? {
          status: 400,
          code: "VIDEO_TYPE_NOT_ALLOWED",
          error: "Only MP4 (H.264) and WebM clips are allowed.",
        }
      : !Number.isFinite(sizeBytes) || sizeBytes <= 0
        ? {
            status: 400,
            code: "VIDEO_EMPTY",
            error: "The uploaded video is empty.",
          }
        : sizeBytes > MAX_VIDEO_BYTES
          ? {
              status: 413,
              code: "VIDEO_TOO_LARGE",
              error: videoSizeMessage(),
            }
          : null;

    if (rejection) {
      /*
       * The key was never written to the document, so nothing references this
       * object: deleting it keeps a rejected upload from becoming permanent
       * storage the retention sweep can never find (it only deletes keys the
       * documents point at).
       */
      try {
        await client.send(
          new DeleteObjectCommand({ Bucket: bucket, Key: key })
        );
      } catch (error) {
        console.error(
          "[inspection-video] rejected object delete failed:",
          error
        );
      }

      return NextResponse.json(
        { success: false, error: rejection.error, code: rejection.code },
        { status: rejection.status, headers: NO_STORE }
      );
    }

    const video: Omit<InspectionVideo, "uploadedAt"> = {
      id,
      url: key,
      caption,
      sizeBytes,
      contentType,
    };

    await requestRef.update({
      "warehouse.inspectionVideos": FieldValue.arrayUnion({
        ...video,
        uploadedAt: FieldValue.serverTimestamp(),
      }),
      updatedAt: FieldValue.serverTimestamp(),
    });

    await recordAdminAudit({
      actorUid: admin.uid,
      actorEmail: admin.email,
      action: "request.warehouse_inspection_videos",
      targetType: "request",
      targetId: requestId,
      detail: { videoId: id, sizeBytes },
    });

    return NextResponse.json(
      { success: true, videoId: id },
      { status: 201, headers: NO_STORE }
    );
  }
);
