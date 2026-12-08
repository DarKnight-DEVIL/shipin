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
  const [productsTotal, setProductsTotal] = useState("120");
  const [inspection, setInspection] = useState<InspectionTier>("standard");
  const [shippingPreference, setShippingPreference] =
    useState<ShippingPreference>("approval");

  const estimate = useMemo(
    () => estimateCharges({ productsTotal, inspection, shippingPreference }),
    [productsTotal, inspection, shippingPreference]
  );

  return (
    <div className="grid gap-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
      <form className="space-y-6" aria-label="Cost estimate inputs">
        <div>
          <label
            htmlFor={amountId}
            className="block text-sm font-semibold text-gray-900 dark:text-white"
          >
            Products total in USD
          </label>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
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
            onChange={(event) => setProductsTotal(event.target.value)}
            className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-4 py-3 text-lg text-gray-900 focus:border-purple-600 focus:ring-2 focus:ring-purple-200 dark:border-gray-700 dark:bg-gray-900 dark:text-white dark:focus:ring-purple-900"
          />
        </div>

        <fieldset>
          <legend className="text-sm font-semibold text-gray-900 dark:text-white">
            Inspection
          </legend>
          <div className="mt-2 space-y-2">
            {INSPECTION_OPTIONS.map((option) => (
              <label
                key={option.value}
                className="flex items-center gap-3 text-sm text-gray-700 dark:text-gray-300"
              >
                <input
                  type="radio"
                  name="inspection"
                  value={option.value}
                  checked={inspection === option.value}
                  onChange={() => setInspection(option.value)}
                  className="h-4 w-4"
                />
                {option.label}
              </label>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-sm font-semibold text-gray-900 dark:text-white">
            Shipping preference
          </legend>
          <div className="mt-2 space-y-2">
            {SHIPPING_OPTIONS.map((option) => (
              <label
                key={option.value}
                className="flex items-center gap-3 text-sm text-gray-700 dark:text-gray-300"
              >
                <input
                  type="radio"
                  name="shippingPreference"
                  value={option.value}
                  checked={shippingPreference === option.value}
                  onChange={() => setShippingPreference(option.value)}
                  className="h-4 w-4"
                />
                {option.label}
              </label>
            ))}
          </div>
        </fieldset>
      </form>

      <div aria-live="polite">
        <h2 className="text-lg font-semibold text-gray-900 dark:text-white">
          ShipIN&rsquo;s charges
        </h2>
        <dl className="mt-4 divide-y divide-gray-200 rounded-xl border border-gray-200 bg-white dark:divide-gray-800 dark:border-gray-800 dark:bg-gray-900">
          <div className="flex items-baseline justify-between gap-4 px-4 py-3">
            <dt className="text-sm text-gray-600 dark:text-gray-300">
              Service fee
              <span className="block text-xs text-gray-500 dark:text-gray-400">
                {estimate.serviceRule}
              </span>
            </dt>
            <dd className="text-lg font-semibold text-gray-900 dark:text-white">
              {formatUsd(estimate.serviceFee)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4 px-4 py-3">
            <dt className="text-sm text-gray-600 dark:text-gray-300">
              Inspection
            </dt>
            <dd className="text-lg font-semibold text-gray-900 dark:text-white">
              {formatUsd(estimate.inspectionFee)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4 px-4 py-3">
            <dt className="text-sm text-gray-600 dark:text-gray-300">
              Hold fee
            </dt>
            <dd className="text-lg font-semibold text-gray-900 dark:text-white">
              {formatUsd(estimate.holdFee)}
            </dd>
          </div>
          <div className="flex items-baseline justify-between gap-4 px-4 py-4">
            <dt className="text-sm font-semibold text-gray-900 dark:text-white">
              Total ShipIN charges
            </dt>
            <dd className="text-2xl font-bold text-gray-900 dark:text-white">
              {formatUsd(estimate.total)}
            </dd>
          </div>
        </dl>

        <p className="mt-4 text-sm text-gray-600 dark:text-gray-300">
          Free warehouse storage on this choice:{" "}
          <strong>{estimate.freeStorageDays} days</strong>, then{" "}
          {formatUsd(estimate.dailyFine)} per day.
        </p>

        {estimate.manualQuote ? (
          <p className="mt-4 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200">
            Orders above {formatUsd(PRICING.PERCENTAGE_LIMIT)} of products are
            quoted by hand. Send the product links and we will price the whole
            order before you approve anything.
          </p>
        ) : null}

        <p className="mt-4 text-sm text-gray-600 dark:text-gray-300">
          International freight and import duties are not estimated here: they
          depend on the destination and the packed weight, and are itemised in
          your quote before dispatch. The{" "}
          <Link
            href="/customs-duties"
            className="font-medium underline underline-offset-2"
          >
            customs and duties guide
          </Link>{" "}
          explains the duty line.
        </p>
      </div>
    </div>
  );
}
