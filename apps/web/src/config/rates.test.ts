import { describe, expect, it } from "vitest";

import { PRICING } from "@/config/pricing";
import {
  estimateCharges,
  roundCurrency,
  toAmount,
  type ChargeEstimateInput,
} from "./rates";

const base: ChargeEstimateInput = {
  productsTotal: 0,
  inspection: "standard",
  shippingPreference: "approval",
};

describe("estimateCharges", () => {
  it("follows the service-fee bands that charge the order", () => {
    expect(
      estimateCharges({ ...base, productsTotal: PRICING.FREE_SERVICE_LIMIT })
        .serviceFee
    ).toBe(0);
    expect(
      estimateCharges({
        ...base,
        productsTotal: PRICING.FREE_SERVICE_LIMIT + 1,
      }).serviceFee
    ).toBe(PRICING.FLAT_FEE);
    expect(
      estimateCharges({ ...base, productsTotal: PRICING.FLAT_FEE_LIMIT })
        .serviceFee
    ).toBe(PRICING.FLAT_FEE);
  });

  it("applies the percentage band with its minimum", () => {
    // 10% of $40 is $4, below the $10 minimum.
    expect(estimateCharges({ ...base, productsTotal: 40 }).serviceFee).toBe(
      PRICING.MIN_PERCENTAGE_FEE
    );
    expect(estimateCharges({ ...base, productsTotal: 200 }).serviceFee).toBe(
      20
    );
  });

  it("flips to a manual quote above the self-serve ceiling", () => {
    const estimate = estimateCharges({
      ...base,
      productsTotal: PRICING.PERCENTAGE_LIMIT + 1,
    });

    expect(estimate.manualQuote).toBe(true);
    expect(estimate.serviceFee).toBe(0);
    expect(estimate.serviceRule).toBe("Manual Quote Required");
  });

  it("adds the inspection and hold add-ons to the total", () => {
    const detailedHold = estimateCharges({
      ...base,
      productsTotal: 200,
      inspection: "detailed",
      shippingPreference: "hold",
    });

    expect(detailedHold.inspectionFee).toBe(PRICING.inspection.detailed.price);
    expect(detailedHold.holdFee).toBe(PRICING.shipping.hold.price);
    expect(detailedHold.total).toBe(
      20 + PRICING.inspection.detailed.price + PRICING.shipping.hold.price
    );

    const standard = estimateCharges({ ...base, productsTotal: 200 });
    expect(standard.inspectionFee).toBe(0);
    expect(standard.holdFee).toBe(0);
  });

  it("reports the free storage window for each shipping preference", () => {
    expect(
      estimateCharges({ ...base, shippingPreference: "auto" }).freeStorageDays
    ).toBe(3);
    expect(
      estimateCharges({ ...base, shippingPreference: "approval" })
        .freeStorageDays
    ).toBe(7);
    expect(
      estimateCharges({ ...base, shippingPreference: "hold" }).freeStorageDays
    ).toBe(14);
    expect(estimateCharges(base).dailyFine).toBeGreaterThan(0);
  });

  it("rounds money to the cent", () => {
    // 10% of 333.33 is 33.333.
    expect(estimateCharges({ ...base, productsTotal: 333.33 }).serviceFee).toBe(
      33.33
    );
    expect(roundCurrency(0.1 + 0.2)).toBe(0.3);
  });

  it("treats empty, negative and nonsense input as zero", () => {
    for (const productsTotal of ["", -25, Number.NaN, "abc", "  "]) {
      const estimate = estimateCharges({ ...base, productsTotal });

      expect(estimate.productsTotal).toBe(0);
      expect(estimate.serviceFee).toBe(0);
      expect(estimate.manualQuote).toBe(false);
    }

    expect(toAmount("12.5")).toBe(12.5);
    expect(toAmount(Infinity)).toBe(0);
  });
});
