import type { Metadata } from "next";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import LegalDocument from "@/components/legal/LegalDocument";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/refund-policy") },
  robots: INDEX_ROBOTS,
  title: "Refund & Cancellation Policy",
  description:
    "When ShipIN refunds a request, how cancellations work before and after procurement, and what happens when items are damaged in transit.",
};

const linkClass =
  "text-orange-700 underline underline-offset-2 decoration-orange-700/50 hover:decoration-orange-700 dark:text-orange-300 dark:decoration-orange-300/50 dark:hover:decoration-orange-300";

export default function RefundPolicyPage() {
  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path: "/refund-policy",
            name: "Refund & Cancellation Policy",
            description:
              "Cancellation windows, refund methods and how transit damage and seller returns are handled for ShipIN forwarding requests.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Refund & Cancellation Policy", path: "/refund-policy" },
          ]),
        ]}
      />
      <LegalDocument
        title="Refund & Cancellation Policy"
        updated="9 December 2026"
      >
        <section id="summary" className="mb-12">
          <h2>1. In short</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              Cancel before we buy: everything we received is refunded,
              including the service fee, minus the transaction fee PayPal itself
              keeps when it processes a refund.
            </li>
            <li>
              Cancel after we buy: only what the seller&apos;s own return policy
              allows, while the seller&apos;s return window is still open, less
              the deductions the seller makes.
            </li>
            <li>
              We do not accept returns: we are a forwarding service, not the
              shop you bought from.
            </li>
            <li>
              Damage during international carriage is a carrier matter - we give
              you the inspection record and help you file the carrier claim; any
              compensation comes from the carrier, not from us.
            </li>
            <li>
              We charge no restocking fee, no cancellation penalty and no fee to
              open a claim.
            </li>
          </ul>
        </section>

        <section id="what-we-are" className="mb-12">
          <h2>2. What ShipIN is, and what we are not</h2>
          <p>
            ShipIN is a forwarding service. You choose the product and the
            seller; we buy on your instruction, inspect, pack and forward. We
            are not the seller of the goods, and we do not accept returns -
            there is no shop to send a product back to.
          </p>
          <p>
            Returns and refunds after purchase are governed by each
            seller&apos;s own policy. Not every seller accepts returns or
            refunds, sellers set their own return windows, and many deduct
            charges such as RTO (return to origin) fees or cancellation fees
            from what they send back. You must check the seller&apos;s own
            website for their return and refund policy before you approve a
            quote. We do not guarantee that any seller accepts returns, and we
            cannot recover more from a seller than that seller&apos;s policy
            allows.
          </p>
        </section>

        <section id="cancellation" className="mb-12">
          <h2>3. Cancelling a request</h2>
          <h3>3.1 Before procurement starts</h3>
          <p>
            A request is not charged until you approve its quote. While the
            request is still in <em>quote pending</em> or{" "}
            <em>quote approved, not yet purchased</em>, you can cancel from the
            request page and everything we received is refunded: the full quoted
            amount, including the service fee and any add-ons you selected. The
            one deduction is the transaction fee PayPal itself retains when it
            processes a refund - that money is taken by PayPal, not by us, so we
            cannot refund it.
          </p>
          <h3>3.2 After procurement starts</h3>
          <p>
            Once we have paid the seller the request cannot be cancelled
            outright. What happens next depends entirely on the seller&apos;s
            own return and refund policy:
          </p>
          <ul className="list-disc list-inside space-y-2">
            <li>
              If the seller accepts returns and the seller&apos;s return window
              is still open, we ask the seller for a return and resell or return
              the items on your behalf. You receive the proceeds, less the
              deductions the seller makes - restocking charges, RTO fees,
              cancellation fees - and the domestic shipping already spent.
            </li>
            <li>
              If the seller&apos;s return window has closed, there is nothing
              for us to recover and no refund is due. This is why the return
              window matters: we can only work inside it.
            </li>
            <li>
              If the seller does not accept returns or refunds, we cannot
              recover the amount from them at all.
            </li>
          </ul>
          <p>
            We tell you the exact figure before we act on it; nothing further is
            deducted silently.
          </p>
          <h3>3.3 Service fee</h3>
          <p>
            The service fee is calculated from the value of the products in your
            quote and is part of the quoted amount, so it is refunded with it
            under 3.1. The same applies to the optional add-ons - detailed
            inspection and hold. Nothing recurring is charged.
          </p>
        </section>

        <section id="problems" className="mb-12">
          <h2>4. Problems with items</h2>
          <h3>4.1 What inspection catches</h3>
          <p>
            Every parcel is inspected at the hub and photographed or videoed
            before consolidation, so a mismatch is usually caught before
            international dispatch. If inspection finds a problem, we resolve it
            with the seller before your parcel ships - a replacement or a refund
            under the seller&apos;s policy, exactly as set out in section 3.2.
          </p>
          <h3>4.2 After inspection has passed</h3>
          <p>
            When inspection passes an item, the inspection photos and videos are
            the record of its condition when it left the hub. If a problem was
            not visible at inspection, we are not responsible for it: we showed
            you the condition at dispatch, and we did not manufacture, sell or
            own the item before that point.
          </p>
          <h3>4.3 Damage during international carriage</h3>
          <p>
            Once a parcel is with the carrier, its handling is the
            carrier&apos;s responsibility, not ours. If a parcel is mishandled
            in international transit, report it within <strong>7 days</strong>{" "}
            of delivery with photos of the item and the packaging, so we can
            file the carrier claim inside the carrier&apos;s deadline. We give
            you the inspection photos and videos as evidence of the condition at
            dispatch and help you file the claim. Any compensation comes from
            the carrier&apos;s claim process, not from ShipIN.
          </p>
        </section>

        <section id="how-refunds-are-paid" className="mb-12">
          <h2>5. How refunds are paid</h2>
          <div className="overflow-x-auto my-6">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
              <thead className="bg-gray-50 dark:bg-gray-800">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                    Method
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                    Timing
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-700">
                <tr>
                  <td className="px-4 py-3">Wallet credit</td>
                  <td className="px-4 py-3">Immediately, once approved</td>
                </tr>
                <tr>
                  <td className="px-4 py-3">
                    PayPal (original payment method)
                  </td>
                  <td className="px-4 py-3">
                    5-10 business days, as processed by PayPal
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
          <p>
            You choose the method when the refund is agreed. A refund to PayPal
            can only go to the account that paid for the request; a wallet
            credit is always available and can be used on any future request.
          </p>
        </section>

        <section id="not-refundable" className="mb-12">
          <h2>6. What is not refundable</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              The transaction fee PayPal itself retains when it processes a
              refund - it is taken by PayPal, not by us.
            </li>
            <li>
              Any amount a seller deducts - RTO fees, cancellation fees,
              restocking charges - beyond what the seller actually returns to
              us.
            </li>
            <li>International freight once the parcel has left the hub.</li>
            <li>
              Duties and taxes already paid to a customs authority - these are
              collected by the government, not by ShipIN.
            </li>
            <li>
              Items seized or destroyed by customs because the goods are
              prohibited, restricted, or were described incorrectly by the
              customer.
            </li>
            <li>
              Storage beyond the free period, where the customer asked us to
              hold the parcel.
            </li>
          </ul>
        </section>

        <section id="chargebacks" className="mb-12">
          <h2>7. Before you open a chargeback</h2>
          <p>
            Contact support first. A chargeback freezes the request while the
            payment provider investigates, which usually delays the outcome you
            want. We resolve the overwhelming majority of claims directly, and
            we answer every claim in writing.
          </p>
        </section>

        <section id="your-rights" className="mb-12">
          <h2>8. Your statutory rights</h2>
          <p>
            Nothing in this policy limits rights you have under the Indian
            Consumer Protection Act, 2019 or the consumer law of your own
            country. If our decision is wrong, you can escalate it to your local
            consumer forum.
          </p>
        </section>

        <section id="contact" className="mb-12">
          <h2>9. Contact</h2>
          <p>
            Open a support ticket from the request itself - it carries the
            request ID and inspection photos - or email{" "}
            <a href="mailto:contact.shipin@gmail.com" className={linkClass}>
              contact.shipin@gmail.com
            </a>{" "}
            or call +91 9356609154. We answer refund questions within one
            business day.
          </p>
        </section>
      </LegalDocument>
    </>
  );
}
