"use client";

import { useState } from "react";
import Section from "@/components/ui/Section";
import ActionButton from "@/components/ui/ActionButton";
import { toast } from "sonner";
import { adminApi } from "@/lib/adminApiClient";
import { auth, getAppCheckToken } from "@/lib/firebase";
import {
  ALLOWED_VIDEO_TYPES,
  MAX_VIDEO_BYTES,
  isAllowedVideoType,
  videoSizeMessage,
} from "@/lib/r2Media";
import type { InspectionVideo } from "@/types/request";

interface Props {
  requestId: string;
  /** Clips already recorded on the request (`warehouse.inspectionVideos`). */
  videos?: InspectionVideo[];
  onUploadSuccess?: () => void | Promise<void>;
}

/**
 * PUT a clip straight to R2, with progress.
 *
 * `fetch` has no upload-progress events, so this is the one place the app uses
 * XMLHttpRequest. The bytes never pass through a serverless function: the route
 * only mints this presigned URL (see /api/r2/upload-url).
 */
function putWithProgress(
  url: string,
  file: File,
  contentType: string,
  onProgress: (percent: number) => void
): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();

    xhr.open("PUT", url);
    // Must match the ContentType the URL was signed with.
    xhr.setRequestHeader("Content-Type", contentType);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) {
        onProgress(Math.round((event.loaded / event.total) * 100));
      }
    };

    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        resolve();
        return;
      }

      reject(new Error(`Storage refused the upload (${xhr.status}).`));
    };

    xhr.onerror = () =>
      reject(new Error("The upload could not reach storage."));

    xhr.send(file);
  });
}

const MAX_MEGABYTES = Math.round(MAX_VIDEO_BYTES / (1024 * 1024));

/** "42.3 MB", or null when the stored document predates the size field. */
function formatSize(bytes?: number): string | null {
  if (typeof bytes !== "number" || !Number.isFinite(bytes) || bytes <= 0) {
    return null;
  }

  return bytes >= 1024 * 1024
    ? `${(bytes / (1024 * 1024)).toFixed(1)} MB`
    : `${Math.round(bytes / 1024)} KB`;
}

/**
 * The timestamp as stored: a Firestore `Timestamp` on a real document, a `Date`
 * in a test. Anything else is shown as "time not recorded" rather than
 * formatted from a guess.
 */
function formatUploadedAt(
  uploadedAt: InspectionVideo["uploadedAt"]
): string | null {
  if (!uploadedAt) return null;

  const candidate = uploadedAt as { toDate?: () => Date };

  const date =
    typeof candidate.toDate === "function"
      ? candidate.toDate()
      : uploadedAt instanceof Date
        ? uploadedAt
        : null;

  if (!date || Number.isNaN(date.getTime())) return null;

  return date.toLocaleString();
}

export default function InspectionVideos({
  requestId,
  videos = [],
  onUploadSuccess,
}: Props) {
  const [file, setFile] = useState<File | null>(null);
  const [uploading, setUploading] = useState(false);
  const [progress, setProgress] = useState(0);
  const [removingId, setRemovingId] = useState<string | null>(null);
  const [confirmingId, setConfirmingId] = useState<string | null>(null);

  async function uploadVideo() {
    if (!file) {
      toast.warning("Choose a clip first.");
      return;
    }

    if (!isAllowedVideoType(file.type)) {
      toast.error("Only MP4 (H.264) and WebM clips are allowed.", {
        description:
          "An iPhone HEVC .mov must be exported as MP4 first - the app does not convert formats.",
      });
      return;
    }

    if (file.size > MAX_VIDEO_BYTES) {
      toast.error(videoSizeMessage());
      return;
    }

    try {
      setUploading(true);
      setProgress(0);

      const currentUser = auth.currentUser;

      if (!currentUser) {
        throw new Error("You must be signed in to upload an inspection clip.");
      }

      const idToken = await currentUser.getIdToken();
      const appCheckToken = await getAppCheckToken();

      const response = await fetch("/api/r2/upload-url", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${idToken}`,
          ...(appCheckToken ? { "X-Firebase-AppCheck": appCheckToken } : {}),
        },
        body: JSON.stringify({
          requestId,
          contentType: file.type,
          sizeBytes: file.size,
        }),
      });

      const prepared = await response.json();

      if (
        !response.ok ||
        !prepared.success ||
        !prepared.uploadUrl ||
        !prepared.key
      ) {
        throw new Error(prepared.error || "Unable to prepare the upload.");
      }

      await putWithProgress(
        prepared.uploadUrl as string,
        file,
        file.type,
        setProgress
      );

      // The key only reaches the document after the server HEADs the object.
      await adminApi<void>(
        `/api/admin/requests/${requestId}/warehouse/inspection/videos`,
        {
          method: "POST",
          body: {
            id: crypto.randomUUID(),
            key: prepared.key,
            // The file name is the most useful caption an operator can see in
            // the list; the schema caps it at 200 characters.
            caption: file.name.slice(0, 200),
          },
        }
      );

      setFile(null);
      setProgress(0);
      toast.success("Inspection clip uploaded.");

      if (onUploadSuccess) await onUploadSuccess();
    } catch (error) {
      console.error("Inspection video upload failed:", error);
      toast.error("Unable to upload the inspection clip.", {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setUploading(false);
    }
  }

  /*
   * Two clicks, no modal: the first arms the row, the second removes it. A
   * wrong upload is rare and re-uploading is cheap, but a single misclick
   * deleting evidence is not, and the panel has no other destructive control
   * to borrow a dialog from.
   */
  async function removeVideo(video: InspectionVideo) {
    if (confirmingId !== video.id) {
      setConfirmingId(video.id);
      return;
    }

    try {
      setRemovingId(video.id);

      await adminApi<void>(
        `/api/admin/requests/${requestId}/warehouse/inspection/videos/${video.id}`,
        { method: "DELETE" }
      );

      toast.success("Inspection clip removed.");

      if (onUploadSuccess) await onUploadSuccess();
    } catch (error) {
      console.error("Inspection video removal failed:", error);
      toast.error("Unable to remove the inspection clip.", {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setRemovingId(null);
      setConfirmingId(null);
    }
  }

  /*
   * Fetch a short-lived presigned GET URL from `/api/r2/view` and open it in a
   * new tab so the operator can preview the clip before deciding to keep or
   * remove it. The URL is signed with the same admin gate as the gallery.
   */
  async function viewVideo(video: InspectionVideo) {
    try {
      const data = await adminApi<{
        success: boolean;
        urls: Record<string, string>;
      }>("/api/r2/view", {
        method: "POST",
        body: {
          keys: [video.url],
        },
      });

      const previewUrl = data.urls?.[video.url];
      if (!previewUrl) {
        throw new Error("No preview URL returned.");
      }

      window.open(previewUrl, "_blank");
    } catch (error) {
      console.error("Inspection video preview failed:", error);
      toast.error("Unable to preview the inspection clip.", {
        description: error instanceof Error ? error.message : undefined,
      });
    }
  }

  return (
    <Section
      title="Inspection Video"
      subtitle={`Clips, each up to ${MAX_MEGABYTES} MB (MP4 or WebM)`}
    >
      <div className="space-y-5">
        {videos.length === 0 ? (
          <p className="text-sm text-slate-400">No clip recorded yet.</p>
        ) : (
          <ul className="space-y-2">
            {videos.map((video) => {
              const details = [
                formatSize(video.sizeBytes),
                formatUploadedAt(video.uploadedAt),
              ]
                .filter(Boolean)
                .join(" · ");

              const confirming = confirmingId === video.id;
              const removing = removingId === video.id;

              return (
                <li
                  key={video.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-700 p-3"
                >
                  <div className="min-w-0">
                    <p className="truncate text-sm text-slate-200">
                      {video.caption?.trim() || "Inspection clip"}
                    </p>
                    <p className="text-xs text-slate-400">
                      {details || "Size and time not recorded"}
                    </p>
                  </div>

                  <button
                    type="button"
                    onClick={() => removeVideo(video)}
                    disabled={removing || uploading}
                    aria-label={`Remove ${video.caption?.trim() || "inspection clip"}`}
                    className={`shrink-0 rounded-md border px-3 py-1.5 text-sm transition disabled:opacity-60 ${
                      confirming
                        ? "border-red-500 text-red-400"
                        : "border-slate-600 text-slate-300"
                    }`}
                  >
                    {removing
                      ? "Removing..."
                      : confirming
                        ? "Confirm remove"
                        : "Remove"}
                  </button>

                  <button
                    type="button"
                    onClick={() => viewVideo(video)}
                    disabled={removing || uploading}
                    aria-label={`Preview ${video.caption?.trim() || "inspection clip"}`}
                    className={`shrink-0 rounded-md border px-3 py-1.5 text-sm transition disabled:opacity-60 ${
                      confirming || removing ? "opacity-60" : ""
                    }`}
                  >
                    View
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        <input
          type="file"
          accept={ALLOWED_VIDEO_TYPES.join(",")}
          disabled={uploading}
          onChange={(e) => {
            setFile(e.target.files?.[0] ?? null);
            setProgress(0);
          }}
        />

        {file && (
          <p className="text-sm text-slate-400">
            {file.name} - {(file.size / (1024 * 1024)).toFixed(1)} MB
          </p>
        )}

        {uploading && (
          <div className="space-y-1">
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-700">
              <div
                className="h-full bg-[var(--accent)] transition-all"
                style={{ width: `${progress}%` }}
              />
            </div>
            <p className="text-xs text-slate-400">
              {progress < 100 ? `Uploading ${progress}%` : "Saving…"}
            </p>
          </div>
        )}

        <ActionButton onClick={uploadVideo} disabled={uploading || !file}>
          {uploading ? "Uploading..." : "Upload Video"}
        </ActionButton>
      </div>
    </Section>
  );
}
