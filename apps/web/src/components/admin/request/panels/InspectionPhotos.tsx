"use client";

import { useState } from "react";
import Section from "@/components/ui/Section";
import ActionButton from "@/components/ui/ActionButton";
import { toast } from "sonner";
import { adminApi } from "@/lib/adminApiClient";
import { auth, getAppCheckToken } from "@/lib/firebase";

interface Props {
  requestId: string;
  onUploadSuccess?: () => void | Promise<void>;
}

/** How many photos are in flight at once during a batch upload. */
const UPLOAD_CONCURRENCY = 3;

/**
 * Runs `task` for every item with at most `limit` running at once.
 *
 * Results keep their input order. The first rejection rejects the batch: a
 * half-uploaded inspection set is reported to the operator, who retries the
 * whole selection rather than reasoning about which photos landed.
 */
async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  task: (item: T) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;

  const worker = async () => {
    while (cursor < items.length) {
      const index = cursor;
      cursor += 1;
      results[index] = await task(items[index]);
    }
  };

  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, () => worker())
  );

  return results;
}

export default function InspectionPhotos({
  requestId,
  onUploadSuccess,
}: Props) {
  const [files, setFiles] = useState<File[]>([]);
  const [uploading, setUploading] = useState(false);

  async function uploadPhotos() {
    if (files.length === 0) {
      toast.warning("Please select at least one photo.");
      return;
    }

    try {
      setUploading(true);

      const currentUser = auth.currentUser;

      if (!currentUser) {
        throw new Error("You must be signed in to upload inspection photos.");
      }

      const idToken = await currentUser.getIdToken();

      const appCheckToken = await getAppCheckToken();

      const objectKeys = await mapWithConcurrency(
        files,
        UPLOAD_CONCURRENCY,
        async (file) => {
          const formData = new FormData();

          formData.append("file", file);
          formData.append("requestId", requestId);

          const response = await fetch("/api/r2/upload", {
            method: "POST",
            headers: {
              Authorization: `Bearer ${idToken}`,
              // The route runs the shared auth gate, which verifies App Check
              // when enforcement is on. Null (App Check unconfigured) sends none.
              ...(appCheckToken
                ? { "X-Firebase-AppCheck": appCheckToken }
                : {}),
            },
            body: formData,
          });

          const result = await response.json();

          if (!response.ok || !result.success || !result.key) {
            throw new Error(
              result.error || "Unable to upload inspection photo."
            );
          }

          return result.key as string;
        }
      );

      /*
       * Store the private R2 object keys
       * in the request document.
       * saveInspectionPhoto expects a single photo object with id, url, and optional caption.
       */
      await mapWithConcurrency(objectKeys, UPLOAD_CONCURRENCY, (key) =>
        adminApi<void>(
          `/api/admin/requests/${requestId}/warehouse/inspection/photos`,
          {
            method: "POST",
            body: {
              id: crypto.randomUUID(),
              url: key,
              caption: "",
            },
          }
        )
      );

      setFiles([]);

      toast.success("Inspection photos uploaded successfully.");

      if (onUploadSuccess) {
        await onUploadSuccess();
      }
    } catch (error) {
      console.error("Inspection photo upload failed:", error);

      toast.error("Unable to upload inspection photos.", {
        description: error instanceof Error ? error.message : undefined,
      });
    } finally {
      setUploading(false);
    }
  }

  return (
    <Section
      title="Inspection Photos"
      subtitle="Upload warehouse inspection photos"
    >
      <div className="space-y-5">
        <input
          multiple
          type="file"
          accept="image/jpeg,image/png,image/webp"
          disabled={uploading}
          onChange={(e) => setFiles(Array.from(e.target.files || []))}
        />

        {files.length > 0 && (
          <div className="space-y-2">
            {files.map((file, index) => (
              <div
                key={`${file.name}-${index}`}
                className="rounded-lg border border-slate-700 p-3"
              >
                {file.name}
              </div>
            ))}
          </div>
        )}

        <ActionButton onClick={uploadPhotos} disabled={uploading}>
          {uploading ? "Uploading..." : "Upload Photos"}
        </ActionButton>
      </div>
    </Section>
  );
}
