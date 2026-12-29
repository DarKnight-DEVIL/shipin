/**
 * Event bridge for the dashboard tour.
 *
 * Kept free of driver.js and its CSS so the dashboard page can import the
 * replay helper without pulling the tour styles into the initial bundle.
 */

export const DASHBOARD_TOUR_REPLAY_EVENT = "shipin:dashboard-tour:replay";

/** Ask the mounted tour component to open again, even if it was seen. */
export function replayDashboardTour(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(DASHBOARD_TOUR_REPLAY_EVENT));
}
