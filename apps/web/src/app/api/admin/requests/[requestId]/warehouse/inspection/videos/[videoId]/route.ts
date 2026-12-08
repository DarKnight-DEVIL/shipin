import { NextRequest, NextResponse } from "next/server";
import { FieldValue } from "firebase-admin/firestore";

import { adminDb } from "@/lib/firebaseAdmin";
import { getAdminAuthError, requireAdmin } from "@/lib/adminAuth";
import { recordAdminAudit } from "@/lib/adminAudit";
import { deleteR2Objects } from "@/lib/r2Delete";
import { withErrorHandler } from "@/utils/errors";
import { idSchema } from "@/lib/validation";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Remove one recorded clip: delete the object, then clear the entry.
 *
 * The order matters and is the same rule the retention purge follows - storage
 * first, pointer second. Clearing the entry after a failed delete would strand
 * the object, because nothing would reference it and no later sweep could find
 * it. A failed delete therefore answers 502 and leaves the document untouched.
 *
 * The removal itself runs in a transaction that re-reads the array: an operator
 * uploading the next clip while this one is being removed must not lose their
 * append to a stale copy of the list.
 */
export const DELETE = withErrorHandler(
  async (
    request: NextRequest,
    { params }: { params: Promise<{ requestId: string; videoId: string }> }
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

    const rawParams = await params;

    const requestId = idSchema.safeParse(rawParams.requestId);
    const videoId = idSchema.safeParse(rawParams.videoId);

    if (!requestId.success || !videoId.success) {
      return NextResponse.json(
        { success: false, error: "Invalid request or video ID." },
        { status: 400, headers: NO_STORE }
      );
    }

    const requestRef = adminDb.collection("requests").doc(requestId.data);
    const snapshot = await requestRef.get();

    if (!snapshot.exists) {
      return NextResponse.json(
        { success: false, error: "Request not found." },
        { status: 404, headers: NO_STORE }
      );
    }

    const recorded = (snapshot.data() ?? {}).warehouse?.inspectionVideos;

    const entry = Array.isArray(recorded)
      ? recorded.find(
          (video: { id?: unknown; url?: unknown }) =>
            typeof video === "object" &&
            video !== null &&
            video.id === videoId.data
        )
      : undefined;

    if (
      !entry ||
      typeof (entry as { url?: unknown }).url !== "string" ||
      (entry as { url: string }).url === ""
    ) {
      return NextResponse.json(
        { success: false, error: "That video is not on this request." },
        { status: 404, headers: NO_STORE }
      );
    }

    const key = (entry as { url: string }).url;

    let outcome: Awaited<ReturnType<typeof deleteR2Objects>>;

    try {
      outcome = await deleteR2Objects([key]);
    } catch (error) {
      console.error("[inspection-video] R2 delete failed:", error);
      outcome = { deleted: 0, failed: 1 };
    }

    if (outcome.failed > 0 || outcome.deleted === 0) {
      return NextResponse.json(
        {
          success: false,
          error: "The clip could not be deleted from storage.",
          code: "VIDEO_DELETE_FAILED",
        },
        { status: 502, headers: NO_STORE }
      );
    }

    await adminDb.runTransaction(async (transaction) => {
      const fresh = await transaction.get(requestRef);

      const list = (fresh.data() ?? {}).warehouse?.inspectionVideos;

      const remaining = Array.isArray(list)
        ? list.filter(
            (video) =>
              typeof video !== "object" ||
              video === null ||
              (video as { id?: unknown }).id !== videoId.data
          )
        : [];

      transaction.update(requestRef, {
        "warehouse.inspectionVideos": remaining,
        updatedAt: FieldValue.serverTimestamp(),
      });
    });

    await recordAdminAudit({
      actorUid: admin.uid,
      actorEmail: admin.email,
      action: "request.warehouse_inspection_video_removed",
      targetType: "request",
      targetId: requestId.data,
      detail: { videoId: videoId.data, key },
    });

    return NextResponse.json(
      { success: true, videoId: videoId.data },
      { status: 200, headers: NO_STORE }
    );
  }
);
