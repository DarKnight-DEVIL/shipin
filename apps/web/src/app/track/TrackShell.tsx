"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

import { parseTrackingLookup } from "@/lib/trackingInput";

export default function TrackShell() {
  const router = useRouter();

  const [trackingId, setTrackingId] = useState("");

  function handleTrack(e: React.FormEvent) {
    e.preventDefault();

    const lookup = parseTrackingLookup(trackingId);

    if (!lookup) {
      return;
    }

    // A pasted tracking link carries the signed token a legacy id needs; keep
    // it on the result page so the API lookup can verify it.
    const query = lookup.token
      ? `?token=${encodeURIComponent(lookup.token)}`
      : "";

    router.push(`/track/${encodeURIComponent(lookup.trackingId)}${query}`);
  }

  return (
    <form
      onSubmit={handleTrack}
      className="mkt-track__form"
      aria-label="Track a shipment"
    >
      <div className="mkt-field">
        <label htmlFor="tracking-id" className="mkt-label">
          ShipIN Tracking ID
        </label>
        <p id="tracking-id-hint" className="mkt-hint">
          Find it in your order confirmation or tracking email. You can paste
          the whole tracking link if you have it.
        </p>
        <input
          // A stable name, so the field is addressable by autofill, screen
          // readers and the E2E suite (`input[name="trackingId"]`).
          id="tracking-id"
          name="trackingId"
          autoComplete="off"
          aria-describedby="tracking-id-hint"
          value={trackingId}
          onChange={(e) => setTrackingId(e.target.value)}
          placeholder="SHP-XXXXXXXXXXXXXXXX"
          className="mkt-input mkt-track__input"
        />
      </div>

      <button type="submit" className="mkt-btn mkt-btn--primary">
        Track Shipment
      </button>
    </form>
  );
}
