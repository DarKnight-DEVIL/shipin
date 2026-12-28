/**
 * Guards the corridor table the landing page and the six lane pages share.
 *
 * The failure modes are mechanical: a duplicated slug (two pages at one path),
 * a missing or future `scheduleAsOf` date (a stale lane presented as current), a
 * copied cadence paragraph (the near-duplicate pages this data replaced), and a
 * canonical URL pointing at the wrong lane.
 */

import { describe, expect, it, vi } from "vitest";

vi.mock("@/config/env", () => ({
  isProduction: true,
  clientEnv: {
    NEXT_PUBLIC_APP_URL: "https://shipin.example",
    NEXT_PUBLIC_FIREBASE_API_KEY: "test",
    NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: "test.firebaseapp.com",
    NEXT_PUBLIC_FIREBASE_PROJECT_ID: "test",
    NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET: "test-bucket",
    NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: "123456",
    NEXT_PUBLIC_FIREBASE_APP_ID: "1:123456:web:abcdef",
    NEXT_PUBLIC_PAYPAL_CLIENT_ID: "test",
    NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY: "",
    NEXT_PUBLIC_FIREBASE_APP_CHECK_DEBUG: "",
    NEXT_PUBLIC_FIREBASE_AUTH_EMULATOR_HOST: "",
    NEXT_PUBLIC_FIRESTORE_EMULATOR_HOST: "",
  },
  serverEnv: {},
}));

import { CORRIDORS, corridorHref, corridorMetadata } from "./corridors";
import { canonicalUrl } from "./seo";

describe("corridor data", () => {
  it("publishes six distinct lanes", () => {
    expect(CORRIDORS).toHaveLength(6);
    expect(new Set(CORRIDORS.map((corridor) => corridor.slug)).size).toBe(6);
    expect(new Set(CORRIDORS.map(corridorHref)).size).toBe(6);
  });

  it("dates every lane and never claims a future date", () => {
    for (const corridor of CORRIDORS) {
      expect(corridor.scheduleAsOf, corridor.slug).toMatch(
        /^\d{4}-\d{2}-\d{2}$/
      );
      const stamp = Date.parse(corridor.scheduleAsOf);
      expect(Number.isNaN(stamp), corridor.slug).toBe(false);
      expect(stamp, corridor.slug).toBeLessThanOrEqual(Date.now());
    }
  });

  it("gives each lane its own planning copy", () => {
    expect(new Set(CORRIDORS.map((corridor) => corridor.angle)).size).toBe(6);
    expect(new Set(CORRIDORS.map((corridor) => corridor.cadence)).size).toBe(6);
  });

  it("builds canonical metadata per lane", () => {
    for (const corridor of CORRIDORS) {
      const metadata = corridorMetadata(corridor);

      expect(metadata.alternates?.canonical).toBe(
        canonicalUrl(corridorHref(corridor))
      );
      expect(String(metadata.title)).toContain(corridor.countryName);
      expect(String(metadata.description)).toContain(corridor.transit);
    }
  });

  it("cites an official source for every lane", () => {
    // The corridor pages point readers to the authority behind their duty
    // figures; a lane with no live source citation would present numbers with
    // no provenance.
    for (const corridor of CORRIDORS) {
      expect(corridor.customsSources.length, corridor.slug).toBeGreaterThan(0);
      for (const source of corridor.customsSources) {
        expect(new URL(source.url).protocol, corridor.slug).toBe("https:");
        expect(source.name.length, corridor.slug).toBeGreaterThan(0);
        expect(source.what.length, corridor.slug).toBeGreaterThan(0);
      }
    }
  });
});
