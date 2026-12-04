import { describe, expect, it } from "vitest";

import { PRICING } from "@/config/pricing";
import { formatUsd } from "@/config/serviceBands";
import { STORAGE_DAILY_FINE_USD } from "@/features/requests/services/warehousePolicy";
import {
  COMPETITORS_CHECKED_ON,
  COMPETITOR_PROFILES,
  OUR_TERMS,
} from "./competitors";

const profiles = Object.values(COMPETITOR_PROFILES);

describe("competitor comparison content", () => {
  it("date-stamps every page it describes", () => {
    expect(COMPETITORS_CHECKED_ON).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(Number.isNaN(Date.parse(COMPETITORS_CHECKED_ON))).toBe(false);
  });

  it("gives every claim a source that the page also lists", () => {
    for (const profile of profiles) {
      const urls = profile.sources.map((source) => source.url);

      expect(profile.sources.length).toBeGreaterThanOrEqual(3);
      expect(profile.rows.length).toBeGreaterThanOrEqual(6);

      for (const source of profile.sources) {
        expect(source.url, source.label).toMatch(/^https:\/\//);
      }

      for (const row of profile.rows) {
        expect(urls, `${profile.slug}: ${row.topic}`).toContain(row.source);
        expect(row.theirs.trim().length).toBeGreaterThan(0);
        expect(row.ours.trim().length).toBeGreaterThan(0);
        expect(row.theirs).not.toContain("undefined");
      }
    }
  });

  it("keeps the ShipIN column derived from the configuration that bills", () => {
    expect(OUR_TERMS.serviceFee).toContain(
      formatUsd(PRICING.FREE_SERVICE_LIMIT)
    );
    expect(OUR_TERMS.serviceFee).toContain(formatUsd(PRICING.FLAT_FEE));
    expect(OUR_TERMS.serviceFee).toContain(`${PRICING.PERCENTAGE * 100}%`);
    expect(OUR_TERMS.serviceFee).toContain(formatUsd(PRICING.PERCENTAGE_LIMIT));
    expect(OUR_TERMS.storage).toContain(formatUsd(STORAGE_DAILY_FINE_USD));
    expect(OUR_TERMS.inspection).toContain(
      formatUsd(PRICING.inspection.detailed.price)
    );
  });

  it("says where the competitor is the better fit", () => {
    for (const profile of profiles) {
      expect(profile.whereTheyWin.length).toBeGreaterThan(0);
      for (const reason of profile.whereTheyWin) {
        expect(reason.trim().length).toBeGreaterThan(0);
      }
    }
  });
});
