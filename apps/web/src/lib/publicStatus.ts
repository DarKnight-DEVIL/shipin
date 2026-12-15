/**
 * Public status projection.
 *
 * This is a *separate* projection from `adminStatus.ts` on purpose. The admin
 * view explains internals to an operator (release SHA, source maps, App Check
 * rejections); a customer must never see those, and must never be told a
 * component is degraded for a reason that is ours to fix, like an unconfigured
 * carrier feed.
 *
 * Two rules the tests enforce:
 *
 *  1. A component that is merely *not built yet* ("coming soon") is excluded
 *     from the overall verdict. Otherwise the site would announce a permanent
 *     outage for a feature customers do not have.
 *  2. Nothing here invents a number. There is no uptime percentage and no
 *     history, because this app does not measure either — it renders the live
 *     check it has. The page states that in plain words rather than implying an
 *     SLA the operator has not agreed to.
 */

import type { HealthPayload } from "./adminStatus";

export type ComponentState =
  "operational" | "degraded" | "outage" | "coming_soon";

export type PublicComponent = {
  id: string;
  name: string;
  /** Plain language, written for a customer, never for an operator. */
  summary: string;
  state: ComponentState;
};

export type PublicStatus = {
  overall: "operational" | "degraded" | "outage";
  headline: string;
  components: PublicComponent[];
};

const SEVERITY: Record<ComponentState, number> = {
  operational: 0,
  coming_soon: 0,
  degraded: 1,
  outage: 2,
};

/**
 * Whether a stored health sample counts as degraded *for this page*.
 *
 * The stored `status` is the internal verdict, which includes the India Post
 * tracking placeholder — deliberately not a fault here, since tracking is shown
 * as "not available yet" rather than as an outage. Counting the raw status made
 * this page contradict itself: "All services are operating normally" above "3 of
 * 3 hourly checks recorded a degraded service". Same three conditions the verdict
 * above uses, so the history and the banner cannot disagree.
 */
export function isPubliclyDegraded(sample: {
  errorsRecent: number;
  cronsDegraded: boolean;
  redisConnected: boolean;
}): boolean {
  return (
    sample.errorsRecent > 0 || sample.cronsDegraded || !sample.redisConnected
  );
}

export function buildPublicStatus(health: HealthPayload): PublicStatus {
  const errors = health.errors?.trackedLast10Min ?? 0;
  const redisDown = health.redis?.status !== "connected";

  const websiteDegraded = errors > 0 || redisDown;

  const components: PublicComponent[] = [
    {
      id: "website",
      name: "Website, sign-in and checkout",
      state: websiteDegraded ? "degraded" : "operational",
      summary: websiteDegraded
        ? "Some requests are failing right now. Signing in and paying still work, but a retry may be needed."
        : "Pages, sign-in and wallet payments are responding normally.",
    },
    {
      id: "updates",
      name: "Request updates",
      state: health.crons?.degraded === true ? "degraded" : "operational",
      summary:
        health.crons?.degraded === true
          ? "Quotes, notifications or payment confirmations may arrive later than usual."
          : "Quotes, notifications and payment confirmations are being processed on schedule.",
    },
    {
      id: "tracking",
      name: "Shipment tracking",
      state:
        health.tracking?.status === "placeholder"
          ? "coming_soon"
          : "operational",
      summary:
        health.tracking?.status === "placeholder"
          ? "Not available yet. Tracking will appear here once carrier integration is switched on."
          : "Live carrier statuses are shown on each request.",
    },
  ];

  const worst = components.reduce<ComponentState>(
    (acc, component) =>
      SEVERITY[component.state] > SEVERITY[acc] ? component.state : acc,
    "operational"
  );

  const overall =
    worst === "outage"
      ? "outage"
      : worst === "degraded"
        ? "degraded"
        : "operational";

  const headline =
    overall === "operational"
      ? "All services are operating normally"
      : overall === "degraded"
        ? "Some services are degraded"
        : "Service disruption";

  return { overall, headline, components };
}

/** The verdict shown when the health check itself cannot be read. */
export const STATUS_UNAVAILABLE: PublicStatus = {
  overall: "outage",
  headline: "Status information is unavailable",
  components: [
    {
      id: "website",
      name: "Website, sign-in and checkout",
      state: "outage",
      summary:
        "The automatic check did not answer. Try the page again in a moment; if it loads, the app itself is up.",
    },
    {
      id: "updates",
      name: "Request updates",
      state: "outage",
      summary: "Unknown while the automatic check is unreachable.",
    },
    {
      id: "tracking",
      name: "Shipment tracking",
      state: "outage",
      summary: "Unknown while the automatic check is unreachable.",
    },
  ],
};
