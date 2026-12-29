"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter, useSearchParams } from "next/navigation";
import { Info, Truck } from "lucide-react";

const TRACKING_STAGES = [
  { status: "shipped", label: "Shipment Dispatched" },
  { status: "out_for_delivery", label: "Out For Delivery" },
  { status: "delivered", label: "Delivered" },
];

interface TrackingEvent {
  code: string;
  description: string;
  location?: string;
  occurredAt: string;
}

interface Shipment {
  trackingId: string;
  status: string;
  carrier?: string | null;
  estimatedDelivery: string | null;
  createdAt: string | null;
  statusHistory: Record<string, string | null>;
  /** Latest carrier events, newest first. */
  events?: TrackingEvent[];
  carrierStatus?: string | null;
  lastSyncedAt?: string | null;
  /** True once the parcel is delivered: we stop polling the carrier. */
  syncPaused?: boolean;
  syncPauseReason?: string | null;
  source?: "cache" | "carrier" | "placeholder";
  notice?: string;
}

function formatDate(value: string) {
  return new Date(value).toLocaleString(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });
}

export default function TrackingShell() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const trackingId = params.trackingId as string;
  /*
   * Legacy sequential ids are only readable with the signed token from their
   * tracking link. Modern random ids work without one; passing the token when
   * present keeps a shared link working for either.
   */
  const token = searchParams.get("token");

  const [shipment, setShipment] = useState<Shipment | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    async function loadTracking() {
      try {
        setLoading(true);

        const query = token ? `?token=${encodeURIComponent(token)}` : "";
        const response = await fetch(
          `/api/tracking/${encodeURIComponent(trackingId)}${query}`
        );
        const data = await response.json();

        if (!response.ok || !data.success) {
          throw new Error(data.error || "Shipment not found.");
        }

        setShipment(data.shipment);
        setError("");
      } catch (loadError) {
        setError(
          loadError instanceof Error
            ? loadError.message
            : "Unable to track shipment."
        );
      } finally {
        setLoading(false);
      }
    }

    if (trackingId) {
      void loadTracking();
    }
  }, [trackingId, token]);

  if (loading) {
    return (
      <div className="mkt-track" aria-busy="true" aria-label="Loading shipment">
        <div className="mkt-skeleton mkt-skeleton--title" />
        <div className="mkt-skeleton mkt-skeleton--card" />
        <div className="mkt-skeleton mkt-skeleton--tall" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="mkt-panel">
        <h2>Error Loading Shipment</h2>
        <p>{error}</p>
        <div className="mkt-actions">
          <button
            onClick={() => router.push("/track")}
            className="mkt-btn mkt-btn--primary"
          >
            Try Another Tracking ID
          </button>
        </div>
      </div>
    );
  }

  if (!shipment) {
    return (
      <div className="mkt-panel">
        <div className="mkt-track__empty">
          <Truck size={26} aria-hidden="true" />
        </div>
        <h2>Shipment not found</h2>
        <p>
          We couldn&apos;t find a shipment associated with this tracking ID.
          Check the tracking ID and try again.
        </p>
        <div className="mkt-actions">
          <button
            onClick={() => router.push("/track")}
            className="mkt-btn mkt-btn--primary"
          >
            Try Another Tracking ID
          </button>
        </div>
      </div>
    );
  }

  const currentIndex = TRACKING_STAGES.findIndex(
    (stage) => stage.status === shipment.status
  );
  const events = shipment.events ?? [];

  return (
    <div className="mkt-track">
      <div className="mkt-panel">
        <p className="mkt-k">ShipIN Tracking ID</p>
        <strong className="mkt-track__id">{shipment.trackingId}</strong>

        <div className="mkt-track__grid">
          <div>
            <p className="mkt-k">Carrier</p>
            <p className="mkt-v">{shipment.carrier ?? "-"}</p>
          </div>

          <div>
            <p className="mkt-k">Estimated Delivery</p>
            <p className="mkt-v">
              {shipment.estimatedDelivery ?? "To be confirmed"}
            </p>
          </div>

          <div>
            <p className="mkt-k">Last Update</p>
            <p className="mkt-v">
              {shipment.lastSyncedAt ? formatDate(shipment.lastSyncedAt) : "-"}
            </p>
          </div>
        </div>
      </div>

      {shipment.notice && (
        <div className="mkt-notice" role="status">
          <Info size={18} aria-hidden="true" />
          <p>{shipment.notice}</p>
        </div>
      )}

      {shipment.source === "placeholder" && (
        <div className="mkt-notice mkt-notice--quiet">
          <Info size={18} aria-hidden="true" />
          <p>
            The postal carrier feed is not connected yet, so the updates below
            are an illustrative sample rather than live scans.
          </p>
        </div>
      )}

      <div className="mkt-panel">
        <h2>Shipment Progress</h2>
        <ol className="mkt-stages">
          {TRACKING_STAGES.map((stage, index) => {
            const completed = currentIndex >= index;
            const active = currentIndex === index;
            const date = shipment.statusHistory[stage.status];

            const stateClass = active
              ? "mkt-stage mkt-stage--active"
              : completed
                ? "mkt-stage mkt-stage--done"
                : "mkt-stage mkt-stage--todo";

            return (
              <li key={stage.status} className={stateClass}>
                <div className="mkt-stage__dot" aria-hidden="true">
                  {completed ? "✓" : index + 1}
                </div>

                <div>
                  <p className="mkt-stage__label">{stage.label}</p>
                  {date && (
                    <p className="mkt-stage__date">{formatDate(date)}</p>
                  )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>

      {events.length > 0 && (
        <div className="mkt-panel">
          <h2>Carrier Updates</h2>
          <p className="mkt-k">Newest first</p>

          <ol className="mkt-events">
            {events.map((event, index) => (
              <li key={`${event.code}-${event.occurredAt}-${index}`}>
                <p>{event.description}</p>
                <p className="mkt-stage__date">
                  {formatDate(event.occurredAt)}
                  {event.location ? ` · ${event.location}` : ""}
                </p>
              </li>
            ))}
          </ol>

          {shipment.syncPaused && (
            <p className="mkt-hint mkt-sync-note">
              {shipment.syncPauseReason === "delivered"
                ? "This parcel is delivered, so live updates have stopped. The history above is final."
                : "Updates for this shipment are closed."}
            </p>
          )}
        </div>
      )}

      <div>
        <button
          onClick={() => router.push("/track")}
          className="mkt-btn mkt-btn--ghost"
        >
          ← Track another shipment
        </button>
      </div>
    </div>
  );
}
