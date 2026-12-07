/**
 * Which R2 objects under `inspection/` nothing points at.
 *
 * The retention purge deletes keys that request documents reference, so it can
 * never remove an upload that was written but never recorded — a browser that
 * PUT the bytes and then closed before the append call, or a rejected upload
 * whose delete failed. Those objects have no document to expire them, which
 * makes them the one class of stored data the published erasure and 24-month
 * promises did not cover.
 *
 * The rule here is deliberately conservative: an object is only a candidate
 * when it is older than the grace window (an upload in flight is not an orphan)
 * and its key names a request. Deletion is decided by the caller against the
 * keys the documents actually hold, never by "the request document exists" —
 * an object for a real request that was never appended is exactly the leak.
 */

/** An object is left alone for a day: presigned PUTs live five minutes. */
export const INSPECTION_ORPHAN_GRACE_MS = 24 * 60 * 60 * 1000;

/** Keys per ListObjectsV2 call. */
export const SWEEP_PAGE_SIZE = 250;

/** Pages per run, so one invocation cannot walk an unbounded bucket. */
export const SWEEP_MAX_PAGES = 4;

export interface InspectionObject {
  key: string;
  lastModified: Date | null;
}

const INSPECTION_KEY = /^inspection\/([A-Za-z0-9_-]{1,128})\/.+/;

/** The request id in `inspection/<requestId>/<file>`, or null. */
export function requestIdFromInspectionKey(key: string): string | null {
  return INSPECTION_KEY.exec(key)?.[1] ?? null;
}

export interface CandidateSelection {
  /** Old enough to judge, and shaped like an inspection key. */
  candidates: string[];
  /** Too recent: an upload that may still be completing. */
  tooYoung: number;
  /** Not under a request folder — nothing can ever reference these. */
  unparseable: number;
}

export function selectCandidates(
  objects: readonly InspectionObject[],
  now: Date,
  graceMs: number = INSPECTION_ORPHAN_GRACE_MS
): CandidateSelection {
  const candidates: string[] = [];
  let tooYoung = 0;
  let unparseable = 0;

  for (const object of objects) {
    if (!requestIdFromInspectionKey(object.key)) {
      unparseable += 1;
      continue;
    }

    /*
     * A missing LastModified is treated as young, not old: an object whose age
     * cannot be established must not be deleted on that basis.
     */
    const modified = object.lastModified?.getTime();

    if (typeof modified !== "number" || !Number.isFinite(modified)) {
      tooYoung += 1;
      continue;
    }

    if (now.getTime() - modified < graceMs) {
      tooYoung += 1;
      continue;
    }

    candidates.push(object.key);
  }

  return { candidates, tooYoung, unparseable };
}

/** Split candidates by whether any scanned document references the key. */
export function partitionOrphans(
  candidates: readonly string[],
  referenced: ReadonlySet<string>
): { orphans: string[]; referenced: number } {
  const orphans: string[] = [];
  let kept = 0;

  for (const key of candidates) {
    if (referenced.has(key)) {
      kept += 1;
    } else {
      orphans.push(key);
    }
  }

  return { orphans, referenced: kept };
}

/** Distinct request ids named by the candidates, for the batched document read. */
export function requestIdsIn(candidates: readonly string[]): string[] {
  const ids = new Set<string>();

  for (const key of candidates) {
    const requestId = requestIdFromInspectionKey(key);
    if (requestId) ids.add(requestId);
  }

  return Array.from(ids);
}
