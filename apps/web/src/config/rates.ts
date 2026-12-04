/**
 * Charge estimation for the public cost calculator.
 *
 * The calculator publishes only the fees this repository actually charges:
 * the service fee (`calculateServiceFee`), the inspection add-on and the
 * hold fee (`PRICING`), plus the storage window (`warehousePolicy`). It does
 * not estimate international freight or import duty — those are quoted per
 * destination before dispatch, and putting a guessed number on the page is
 * how a quote dispute starts.
 *
 * Pure functions, no server-only imports: the calculator runs in the browser,
 * and the same helpers stay testable without a DOM.
 */

import {
  calculateHoldFee,
  calculateInspectionFee,
  calculateServiceFee,
} from "@/features/finance/services/calculateServiceFee";
import {
  getStorageParams,
  STORAGE_DAILY_FINE_USD,
} from "@/features/requests/services/warehousePolicy";
import type { ServiceSelections } from "@/types/request";

export type InspectionTier = ServiceSelections["inspection"];
export type ShippingPreference = ServiceSelections["shippingPreference"];

export interface ChargeEstimateInput {
  /** Products total in USD, as typed or as a number. */
  productsTotal: number | string;
  inspection: InspectionTier;
  shippingPreference: ShippingPreference;
}

export interface ChargeEstimate {
  productsTotal: number;
  serviceFee: number;
  /** The band that produced the fee, as `calculateServiceFee` names it. */
  serviceRule: string;
  /** True above `PRICING.PERCENTAGE_LIMIT`: the quote is prepared by hand. */
  manualQuote: boolean;
  inspectionFee: number;
  holdFee: number;
  /** ShipIN's own charges only; freight and duty are added in the quote. */
  total: number;
  freeStorageDays: number;
  dailyFine: number;
}

/** Money is stored and shown to the cent. */
export function roundCurrency(amount: number): number {
  return Math.round(amount * 100) / 100;
}

/**
 * A non-negative finite amount, or 0.
 *
 * An empty input, a negative number and "abc" all mean "nothing entered yet",
 * not an error: the calculator updates as the customer types, so it must not
 * render `NaN` or a negative fee halfway through a number.
 */
export function toAmount(value: number | string): number {
  const parsed =
    typeof value === "number" ? value : Number.parseFloat(value.trim());

  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

export function estimateCharges(input: ChargeEstimateInput): ChargeEstimate {
  const productsTotal = roundCurrency(toAmount(input.productsTotal));
  const selections: ServiceSelections = {
    inspection: input.inspection,
    shippingPreference: input.shippingPreference,
  };

  const service = calculateServiceFee(productsTotal);
  const inspectionFee = calculateInspectionFee(selections);
  const holdFee = calculateHoldFee(selections);
  const storage = getStorageParams(input.shippingPreference);

  return {
    productsTotal,
    serviceFee: roundCurrency(service.fee),
    serviceRule: service.rule,
    manualQuote: service.manualQuote,
    inspectionFee,
    holdFee,
    total: roundCurrency(service.fee + inspectionFee + holdFee),
    freeStorageDays: storage.freeStorageDays,
    dailyFine: STORAGE_DAILY_FINE_USD,
  };
}
