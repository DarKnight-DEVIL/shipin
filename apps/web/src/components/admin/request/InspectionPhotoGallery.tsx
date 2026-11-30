"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { ImageOff, ShieldAlert } from "lucide-react";

import { auth, getAppCheckToken } from "@/lib/firebase";
import EmptyState from "@/components/ui/EmptyState";

interface Props {
  photos?: string[];
}

interface Photo {
  key: string;
  url: string;
}

export default function InspectionPhotoGallery({ photos = [] }: Props) {
  const [resolvedPhotos, setResolvedPhotos] = useState<Photo[]>([]);

  const [loading, setLoading] = useState(false);
  /**
   * The route refused because the admin session is not elevated. This is not an
   * empty request: showing "No inspection photos" here told a non-elevated
   * admin that the warehouse had uploaded nothing.
   */
  const [needsMfa, setNeedsMfa] = useState(false);

  useEffect(() => {
    let cancelled = false;

    async function loadPhotos() {
      if (!photos.length) {
        setResolvedPhotos([]);
        return;
      }

      try {
        setLoading(true);

        setNeedsMfa(false);

        const currentUser = auth.currentUser;

        if (!currentUser) {
          throw new Error("You must be signed in to view inspection photos.");
        }

        const idToken = await currentUser.getIdToken();

        const appCheckToken = await getAppCheckToken();

        /*
         * One request for the gallery: the route authorizes the request and runs
         * the admin gate once, rather than once per photo.
         */
        const response = await fetch("/api/r2/view", {
          method: "POST",

          headers: {
            "Content-Type": "application/json",

            Authorization: `Bearer ${idToken}`,
            // The route runs the shared auth gate, which verifies App
            // Check when enforcement is on. Null sends none.
            ...(appCheckToken
              ? { "X-Firebase-AppCheck": appCheckToken }
              : {}),
          },

          body: JSON.stringify({ keys: photos }),
        });

        const result = await response.json();

        if (!response.ok || !result.success || !result.urls) {
          // Carry the refusal code so the catch can tell "verify your second
          // factor" from a failure no retry will fix.
          const failure = new Error(
            result.error || "Unable to load inspection photos."
          ) as Error & { code?: string };

          failure.code = result.code;

          throw failure;
        }

        const urls = result.urls as Record<string, string>;

        if (!cancelled) {
          setResolvedPhotos(
            photos.flatMap((key) => {
              const url = urls[key];

              return url ? [{ key, url }] : [];
            })
          );
        }
      } catch (error) {
        console.error("Inspection photos load failed:", error);

        if (!cancelled) {
          setResolvedPhotos([]);

          setNeedsMfa(
            (error as { code?: string } | null)?.code === "MFA_REQUIRED"
          );
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadPhotos();

    return () => {
      cancelled = true;
    };
  }, [photos]);

  if (!photos.length) {
    return (
      <EmptyState
        icon={<ImageOff size={26} />}
        title="No inspection photos"
        description="Inspection photos uploaded by the warehouse team will appear here."
      />
    );
  }

  if (needsMfa) {
    return (
      <EmptyState
        icon={<ShieldAlert size={26} />}
        title="Verify your second factor to view these photos"
        description="Inspection photos are evidence, so the route needs an elevated session. Verify with your second factor and the gallery reloads."
      />
    );
  }

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-800 bg-slate-950 p-5">
        <p className="text-sm text-slate-400">Loading inspection photos...</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-4 md:grid-cols-3">
      {resolvedPhotos.map((photo) => (
        <a
          key={photo.key}
          href={photo.url}
          target="_blank"
          rel="noopener noreferrer"
          className="group overflow-hidden rounded-xl border border-slate-800 bg-slate-950"
        >
          {/* Presigned R2 URL (15-minute signature, per-account host): the
                image optimizer cannot cache it, so it is bypassed. */}
          <Image
            src={photo.url}
            unoptimized
            width={400}
            height={176}
            alt="Warehouse inspection"
            className="h-44 w-full object-cover transition-transform group-hover:scale-105"
          />

          <div className="border-t border-slate-800 p-3">
            <p className="text-xs font-medium text-purple-400">
              View Full Photo
            </p>
          </div>
        </a>
      ))}
    </div>
  );
}
