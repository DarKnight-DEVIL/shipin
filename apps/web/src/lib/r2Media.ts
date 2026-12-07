/**
 * Inspection video clips: the one place that says what a clip may be and how
 * its object key is built.
 *
 * Clips are stored byte-for-byte, like inspection photos (decision D6): no
 * transcode, no thumbnails and no renditions. That keeps the read path free —
 * `/api/r2/view` already presigns any `inspection/<requestId>/<file>` key — at
 * the price of refusing formats a browser cannot play, which is why the
 * allowlist is MP4 and WebM only. An iPhone HEVC `.mov` is refused rather than
 * converted: conversion needs a worker queue this deployment does not have
 * (`docs/engineering-coverage.md` rows 15–16).
 */

/** One clip. Above this, the operator exports a shorter clip or a lower bitrate. */
export const MAX_VIDEO_BYTES = 100 * 1024 * 1024;

/**
 * How long a presigned PUT stays valid.
 *
 * Short on purpose: the URL is a bearer token for one object, and the wallet
 * case is "operator picks a file, upload starts now". A stalled upload asks for
 * a fresh URL instead of holding a long-lived write capability.
 */
export const VIDEO_UPLOAD_URL_TTL_SECONDS = 5 * 60;

/** Browser-native containers only — see the module comment. */
export const ALLOWED_VIDEO_TYPES = ["video/mp4", "video/webm"] as const;

export type AllowedVideoType = (typeof ALLOWED_VIDEO_TYPES)[number];

export function isAllowedVideoType(value: string): value is AllowedVideoType {
  return (ALLOWED_VIDEO_TYPES as readonly string[]).includes(value);
}

/** The stored extension for a type. A MIME type is never used as a path. */
export function videoExtension(type: AllowedVideoType): "mp4" | "webm" {
  return type === "video/webm" ? "webm" : "mp4";
}

/**
 * `inspection/<requestId>/<id>.<ext>` — the same prefix photos use, so
 * `r2UrlPolicy.purposeForKey` gives a clip the inspection TTL with no extra
 * entry, and `r2Access.parseInspectionKey` authorizes it by ownership.
 */
export function inspectionVideoKey(
  requestId: string,
  id: string,
  type: AllowedVideoType
): string {
  return `inspection/${requestId}/${id}.${videoExtension(type)}`;
}

/** Parsed parts of a clip key, or null when it is not a clip key. */
export function parseInspectionVideoKey(
  key: string
): { requestId: string; id: string; type: AllowedVideoType } | null {
  const match =
    /^inspection\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9-]{1,64})\.(mp4|webm)$/.exec(
      key
    );

  if (!match) return null;

  const [, requestId, id, extension] = match;

  return {
    requestId,
    id,
    type: extension === "webm" ? "video/webm" : "video/mp4",
  };
}

/** "Video must be 100 MB or smaller." — for a toast and for a 413. */
export function videoSizeMessage(): string {
  return "Video must be 100 MB or smaller.";
}
