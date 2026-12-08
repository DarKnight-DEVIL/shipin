import { NextResponse } from "next/server";
import { ListBucketsCommand, ListObjectsV2Command } from "@aws-sdk/client-s3";

import { adminDb } from "@/lib/firebaseAdmin";
import { verifyCronRequest } from "@/lib/cronAuth";
import { withCronHeartbeat } from "@/lib/cronHeartbeat";
import { recordAdminAudit } from "@/lib/adminAudit";
import { getR2BucketName, getR2Client, getR2EndpointHost } from "@/lib/r2";
import { deleteR2Objects } from "@/lib/r2Delete";
import { collectPhotoKeys } from "@/lib/compliance/retention";
import {
  SWEEP_MAX_PAGES,
  SWEEP_PAGE_SIZE,
  type InspectionObject,
  partitionOrphans,
  requestIdsIn,
  selectCandidates,
} from "@/lib/compliance/inspectionObjects";
import { withErrorHandler } from "@/utils/errors";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/**
 * Cursor for the walk. Kept in `system/inspectionObjectSweep` for the same
 * reason the retention purge keeps one in `system/retention`: a bounded run has
 * to resume where it stopped rather than restart the listing every day.
 */
const STATE_DOC = "system/inspectionObjectSweep";

/** Firestore `getAll` chunks. Small enough to stay well inside a batch read. */
const READ_CHUNK = 100;

interface SweepState {
  cursor?: unknown;
}

/**
 * POST /api/admin/compliance/inspection-objects/sweep
 *
 * Finds R2 objects under `inspection/` that no request document references and
 * deletes them. This is the half the retention purge cannot do: it works from
 * documents, so an object with no document — the PUT that was never appended,
 * or a rejected upload whose delete failed — is invisible to it, and stays in
 * the bucket forever. That is a published-retention and erasure gap, not just a
 * storage bill.
 *
 * Safety, in order:
 * - the cron HMAC gate (same scheme as the purge and the sweeps);
 * - a 24-hour grace window, so an upload that is still completing is not an
 *   orphan yet (`INSPECTION_ORPHAN_GRACE_MS`);
 * - "referenced" means a request document lists the exact key, not that the
 *   request exists — an unappended upload belongs to a real request;
 * - a bounded walk (four pages of 250) that stores its continuation cursor;
 * - `?dryRun=false` is required to delete. The default is a report.
 *
 * Cursor handling on failure: if R2 reports a failed delete, the cursor is not
 * advanced, so the next run retries the same page instead of moving past
 * objects it did not manage to remove.
 */
/**
 * A failure that names the phase it happened in.
 *
 * This job has no browser to look at and its only reader is a CI log: the
 * generic handler's `INTERNAL_ERROR` says "something threw" and nothing more,
 * which is how the first real dispatch ended. The stage and the underlying
 * message (no request data, no URLs) make the next failure diagnosable from the
 * workflow output alone.
 */
class SweepStageError extends Error {
  readonly stage: string;

  constructor(stage: string, cause: unknown) {
    super(cause instanceof Error ? cause.message : String(cause));
    this.stage = stage;
  }
}

async function stage<T>(name: string, run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (error) {
    throw new SweepStageError(name, error);
  }
}

const sweepInspectionObjects = async (request: Request): Promise<Response> => {
  if (!(await verifyCronRequest(request, process.env.CRON_SECRET))) {
    return NextResponse.json(
      { success: false, error: "Authentication required." },
      { status: 401, headers: NO_STORE }
    );
  }

  const url = new URL(request.url);
  const dryRun = url.searchParams.get("dryRun") !== "false";

  const stateRef = adminDb.doc(STATE_DOC);
  const stateSnapshot = await stage("read_cursor", () => stateRef.get());
  const savedCursor = (stateSnapshot.data() as SweepState | undefined)?.cursor;

  const bucket = await stage("resolve_bucket", async () => getR2BucketName());
  const client = getR2Client();

  const objects: InspectionObject[] = [];
  let cursor = typeof savedCursor === "string" ? savedCursor : undefined;
  let pages = 0;
  let nextCursor: string | undefined;

  while (pages < SWEEP_MAX_PAGES) {
    const page = await stage("list_objects", () =>
      client.send(
        new ListObjectsV2Command({
          Bucket: bucket,
          Prefix: "inspection/",
          MaxKeys: SWEEP_PAGE_SIZE,
          ContinuationToken: cursor,
        })
      )
    );

    for (const item of page.Contents ?? []) {
      if (!item.Key) continue;

      objects.push({
        key: item.Key,
        lastModified: item.LastModified ? new Date(item.LastModified) : null,
      });
    }

    pages += 1;

    if (page.IsTruncated && page.NextContinuationToken) {
      nextCursor = page.NextContinuationToken;
      cursor = page.NextContinuationToken;
      continue;
    }

    nextCursor = undefined;
    break;
  }

  const selection = selectCandidates(objects, new Date());

  /*
   * One document read per request id, not per object: a request holds a dozen
   * photos and a clip, and they all share one authorization boundary document.
   */
  const requestIds = requestIdsIn(selection.candidates);
  const referenced = new Set<string>();

  for (let index = 0; index < requestIds.length; index += READ_CHUNK) {
    const chunk = requestIds.slice(index, index + READ_CHUNK);

    const snapshots = await stage("read_request_documents", () =>
      adminDb.getAll(
        ...chunk.map((id) => adminDb.collection("requests").doc(id))
      )
    );

    for (const snapshot of snapshots) {
      if (!snapshot.exists) continue;

      const warehouse = (snapshot.data() ?? {}).warehouse;
      for (const key of collectPhotoKeys(warehouse)) referenced.add(key);
    }
  }

  const { orphans, referenced: referencedCount } = partitionOrphans(
    selection.candidates,
    referenced
  );

  let deleted = 0;
  let failed = 0;

  if (!dryRun && orphans.length > 0) {
    const outcome = await stage("delete_objects", () =>
      deleteR2Objects(orphans)
    );
    deleted = outcome.deleted;
    failed = outcome.failed;
  }

  /*
   * A partial failure keeps the cursor where it is, so the next run revisits
   * the page rather than walking past an object it failed to delete.
   */
  if (failed === 0) {
    await stage("store_cursor", () =>
      stateRef.set(
        {
          cursor: nextCursor ?? null,
          updatedAt: new Date().toISOString(),
        },
        { merge: true }
      )
    );
  }

  const result = {
    dryRun,
    pages,
    scanned: objects.length,
    candidates: selection.candidates.length,
    referenced: referencedCount,
    orphans: orphans.length,
    deleted,
    failed,
    tooYoung: selection.tooYoung,
    unparseable: selection.unparseable,
    passComplete: !nextCursor,
  };

  await stage("record_audit", () =>
    recordAdminAudit({
      actorUid: "cron",
      actorEmail: "cron@shipin",
      action: "compliance.inspection_object_sweep",
      targetType: "system",
      targetId: "inspection/",
      detail: result,
    })
  );

  return NextResponse.json(
    { success: true, data: { ...result, orphanKeys: orphans.slice(0, 50) } },
    { status: 200, headers: NO_STORE }
  );
};

/** Turn a staged failure into a diagnosable 500 instead of the generic one. */
const sweepWithStages = async (request: Request): Promise<Response> => {
  try {
    return await sweepInspectionObjects(request);
  } catch (error) {
    if (error instanceof SweepStageError) {
      console.error("[inspection-object-sweep] stage failed:", {
        stage: error.stage,
        message: error.message,
      });

      // "The specified bucket does not exist" with valid credentials means
      // the token is looking at an account where that bucket is not - a wrong
      // account, a whitespace-damaged name, or a jurisdiction mismatch. An
      // Admin token can list the account's buckets, so ask it: the names it
      // sees turn the next dispatch into an answer instead of a guess. Only
      // the list failure path pays for this; a clean run does not.
      let bucketContext = "";
      if (error.stage === "list_objects") {
        try {
          const listing = await getR2Client().send(new ListBucketsCommand({}));
          const names = (listing.Buckets ?? [])
            .map((entry) => entry.Name ?? "")
            .filter(Boolean);
          bucketContext =
            names.length > 0
              ? ` visible buckets: ${JSON.stringify(names)}`
              : " visible buckets: none";
        } catch (listError) {
          bucketContext = ` bucket list unavailable: ${
            listError instanceof Error ? listError.name : "unknown"
          }`;
        }
      }

      return NextResponse.json(
        {
          success: false,
          error: "The sweep could not complete one of its steps.",
          code: "SWEEP_STAGE_FAILED",
          stage: error.stage,
          // Safe to publish: R2 and Firestore messages name the operation and
          // the reason, not the data or a signed URL. The endpoint host and
          // bucket names are configuration, not secrets - an account, typo or
          // jurisdiction mistake is invisible without them (a TLS failure
          // names no host, and "bucket does not exist" names no bucket).
          detail: `${getR2EndpointHost()}: ${error.message.slice(0, 300)}${bucketContext}`,
        },
        { status: 500, headers: NO_STORE }
      );
    }

    throw error;
  }
};

export const POST = withCronHeartbeat(
  "inspectionObjectSweep",
  // The generic handler wraps the staged one, not the other way round: inside,
  // it would rewrite every stage failure to INTERNAL_ERROR before the wrapper
  // could read it.
  withErrorHandler(sweepWithStages)
);
