"use client";

/**
 * First-visit guided tour of the customer dashboard.
 *
 * Runs once per signed-in user (keyed by account id in localStorage) and only
 * targets elements in the main dashboard column, so it works at mobile widths
 * where the sidebar is hidden. driver.js is imported on demand and only from
 * this component, which the dashboard loads lazily: a customer who has already
 * seen the tour, or is signing in on another page, never downloads it.
 */

import { useEffect } from "react";
import type { DriveStep, Driver } from "driver.js";

import "driver.js/dist/driver.css";
import "@/styles/dashboard-tour.css";

import { DASHBOARD_TOUR_REPLAY_EVENT } from "@/components/dashboard/dashboard-tour-events";
import { auth } from "@/lib/firebase";

/** Public for the test that proves the tour runs once per account. */
export const DASHBOARD_TOUR_STORAGE_KEY = "shipin:dashboard-tour:v1";

const TOUR_STEPS: DriveStep[] = [
  {
    element: '[data-tour="new-request"]',
    popover: {
      title: "Start a request",
      description:
        "Paste a product link and we buy, inspect, pack and ship it to your address. Every order starts here.",
    },
  },
  {
    element: '[data-tour="metrics"]',
    popover: {
      title: "Shipments at a glance",
      description:
        "These counts update as your requests move from quote to delivery.",
    },
  },
  {
    element: '[data-tour="recent-requests"]',
    popover: {
      title: "Your requests",
      description:
        "Every request you start stays here with its current status, so you can pick up where you left off.",
    },
  },
  {
    element: '[data-tour="shortcuts"]',
    popover: {
      title: "Shortcuts",
      description:
        "Jump straight to tracking, addresses or your wallet without opening the sidebar.",
    },
  },
];

export default function DashboardTour() {
  useEffect(() => {
    let cancelled = false;
    let starting = false;
    let tour: Driver | undefined;

    const start = async (force: boolean) => {
      let uid: string | null;
      try {
        uid = auth.currentUser?.uid ?? null;
      } catch {
        return;
      }
      if (!uid) return;

      const storageKey = `${DASHBOARD_TOUR_STORAGE_KEY}:${uid}`;
      if (!force) {
        try {
          if (window.localStorage.getItem(storageKey) === "1") return;
        } catch {
          // Storage blocked: skip rather than show the tour on every visit.
          return;
        }
      }

      const steps = TOUR_STEPS.filter((step) =>
        typeof step.element === "string"
          ? document.querySelector(step.element)
          : step.element
      );
      if (steps.length === 0) return;
      if (starting) return;

      // Replaying while the tour is open restarts it from step one.
      tour?.destroy();
      tour = undefined;
      starting = true;

      let driver: typeof import("driver.js").driver;
      try {
        ({ driver } = await import("driver.js"));
      } finally {
        starting = false;
      }
      if (cancelled) return;

      const reduceMotion = window.matchMedia(
        "(prefers-reduced-motion: reduce)"
      ).matches;

      tour = driver({
        steps,
        animate: !reduceMotion,
        smoothScroll: !reduceMotion,
        overlayOpacity: 0.65,
        stagePadding: 8,
        stageRadius: 12,
        popoverClass: "shipin-tour",
        focus: "popover",
        showProgress: true,
        progressText: "{{current}} of {{total}}",
        prevBtnText: "Back",
        closeBtnLabel: "Close tour",
        skipMissingElement: true,
        onDestroyed: () => {
          // Cleanup on unmount (route change) must not count as "seen".
          if (cancelled) return;
          try {
            window.localStorage.setItem(storageKey, "1");
          } catch {
            /* storage blocked: the tour will simply show again */
          }
        },
      });
      tour.drive();
    };

    const onReplay = () => {
      void start(true).catch((error) => {
        console.warn("Dashboard tour failed to start:", error);
      });
    };

    void start(false).catch((error) => {
      console.warn("Dashboard tour failed to start:", error);
    });
    window.addEventListener(DASHBOARD_TOUR_REPLAY_EVENT, onReplay);

    return () => {
      cancelled = true;
      window.removeEventListener(DASHBOARD_TOUR_REPLAY_EVENT, onReplay);
      tour?.destroy();
    };
  }, []);

  return null;
}
