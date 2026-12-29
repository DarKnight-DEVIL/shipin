"use client";

import Link from "next/link";
import { useId, useMemo, useState } from "react";

import { PRICING } from "@/config/pricing";
import {
  estimateCharges,
  type InspectionTier,
  type ShippingPreference,
} from "@/config/rates";
import { formatUsd } from "@/config/serviceBands";

const INSPECTION_OPTIONS: { value: InspectionTier; label: string }[] = [
  { value: "none", label: "No inspection - free" },
  { value: "standard", label: "Standard inspection - included" },
  {
    value: "detailed",
    label: `Detailed inspection with photos - ${formatUsd(PRICING.inspection.detailed.price)}`,
  },
];

const SHIPPING_OPTIONS: { value: ShippingPreference; label: string }[] = [
  { value: "auto", label: "Auto-ship as soon as it reaches the hub" },
  { value: "approval", label: "Wait for my approval after inspection" },
  {
    value: "hold",
    label: `Hold it in the warehouse - ${formatUsd(PRICING.shipping.hold.price)}`,
  },
];

export default function CalculatorForm() {
  const amountId = useId();
  const amountHintId = useId();
  const [productsTotal, setProductsTotal] = useState("120");
  const [inspection, setInspection] = useState<InspectionTier>("standard");
  const [shippingPreference, setShippingPreference] =
    useState<ShippingPreference>("approval");

  const estimate = useMemo(
    () => estimateCharges({ productsTotal, inspection, shippingPreference }),
    [productsTotal, inspection, shippingPreference]
  );

  return (
    <div className="mkt-calc">
      <form
        className="mkt-calc__form"
        aria-label="Cost estimate inputs"
        onSubmit={(event) => event.preventDefault()}
      >
        <div className="mkt-field">
          <label htmlFor={amountId} className="mkt-label">
            Products total in USD
          </label>
          <p id={amountHintId} className="mkt-hint">
            What the items cost in the Indian store, before domestic delivery
            inside India.
          </p>
          <input
            id={amountId}
            type="number"
            inputMode="decimal"
            min="0"
            step="0.01"
            value={productsTotal}
            aria-describedby={amountHintId}
            onChange={(event) => setProductsTotal(event.target.value)}
            className="mkt-input"
          />
        </div>

        <fieldset className="mkt-choice-group">
          <legend className="mkt-label">Inspection</legend>
          <div className="mkt-choice-list">
            {INSPECTION_OPTIONS.map((option) => (
              <label key={option.value} className="mkt-choice">
                <input
                  type="radio"
                  name="inspection"
                  value={option.value}
                  checked={inspection === option.value}
                  onChange={() => setInspection(option.value)}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset className="mkt-choice-group">
          <legend className="mkt-label">Shipping preference</legend>
          <div className="mkt-choice-list">
            {SHIPPING_OPTIONS.map((option) => (
              <label key={option.value} className="mkt-choice">
                <input
                  type="radio"
                  name="shippingPreference"
                  value={option.value}
                  checked={shippingPreference === option.value}
                  onChange={() => setShippingPreference(option.value)}
                />
                <span>{option.label}</span>
              </label>
            ))}
          </div>
        </fieldset>
      </form>

      <div aria-live="polite" className="mkt-calc__result">
        <h2>ShipIN&rsquo;s charges</h2>
        <dl className="mkt-summary">
          <div className="mkt-summary__row">
            <dt>
              Service fee
              <span>{estimate.serviceRule}</span>
            </dt>
            <dd>{formatUsd(estimate.serviceFee)}</dd>
          </div>
          <div className="mkt-summary__row">
            <dt>Inspection</dt>
            <dd>{formatUsd(estimate.inspectionFee)}</dd>
          </div>
          <div className="mkt-summary__row">
            <dt>Hold fee</dt>
            <dd>{formatUsd(estimate.holdFee)}</dd>
          </div>
          <div className="mkt-summary__row mkt-summary__row--total">
            <dt>Total ShipIN charges</dt>
            <dd>{formatUsd(estimate.total)}</dd>
          </div>
        </dl>

        <p>
          Free warehouse storage on this choice:{" "}
          <strong>{estimate.freeStorageDays} days</strong>, then{" "}
          {formatUsd(estimate.dailyFine)} per day.
        </p>

        {estimate.manualQuote ? (
          <p className="mkt-notice">
            Orders above {formatUsd(PRICING.PERCENTAGE_LIMIT)} of products are
            quoted by hand. Send the product links and we will price the whole
            order before you approve anything.
          </p>
        ) : null}

        <p>
          International freight and import duties are not estimated here: they
          depend on the destination and the packed weight, and are itemised in
          your quote before dispatch. The{" "}
          <Link href="/customs-duties">customs and duties guide</Link> explains
          the duty line.
        </p>
      </div>
    </div>
  );
}
