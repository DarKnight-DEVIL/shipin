import Link from "next/link";

import { PRICING } from "@/config/pricing";
import type { ServiceBand } from "@/config/serviceBands";
import { formatUsd, SERVICE_BANDS } from "@/config/serviceBands";
import { Check } from "./icons";

export default function PricingSection({
  onSelectPlan,
}: {
  onSelectPlan: (plan: ServiceBand) => void;
}) {
  return (
    <section className="section pricing" id="pricing">
      <div className="shell">
        <div className="section-head">
          <div>
            <p className="eyebrow">03 / Access</p>
            <h2>Pricing that follows the work.</h2>
          </div>
          <p className="lede">
            No subscription and no tiers: the service fee is the one the quote
            charges, based on the value of what you are buying.
          </p>
        </div>

        <div className="pricing__grid">
          {SERVICE_BANDS.map((plan) => (
            <article
              key={plan.id}
              className={plan.featured ? "plan plan--featured" : "plan"}
            >
              <div className="plan__head">
                <span className="plan__code">{plan.code}</span>
                {plan.featured && (
                  <span className="chip chip--outline">Most orders</span>
                )}
              </div>
              <h3 className="plan__name">{plan.name}</h3>
              <p className="plan__price">
                {plan.price}
                <span>{plan.unit}</span>
              </p>
              <p className="plan__description">{plan.description}</p>

              <ul className="plan__features">
                {plan.features.map((feature) => (
                  <li key={feature}>
                    <span className="plan__check" aria-hidden="true">
                      <Check />
                    </span>
                    {feature}
                  </li>
                ))}
              </ul>

              <button
                type="button"
                className={
                  plan.featured
                    ? "btn btn--accent plan__cta"
                    : "btn btn--ghost plan__cta"
                }
                onClick={() => onSelectPlan(plan)}
              >
                {plan.cta}
              </button>
            </article>
          ))}
        </div>

        <div className="pricing__note">
          <span>
            Every quote itemises product cost, domestic shipping, international
            freight, the service fee and duties before you approve.
          </span>
          <span>
            Above {formatUsd(PRICING.PERCENTAGE_LIMIT)} of products we quote by
            hand. The full fee list is on the{" "}
            <Link href="/pricing">pricing page</Link>. Cancel free before
            procurement starts — see the{" "}
            <a href="/refund-policy">Refund Policy</a>.
          </span>
        </div>
      </div>
    </section>
  );
}
