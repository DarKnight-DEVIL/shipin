/*
 * These are not invented statistics: they state what the page itself can prove
 * - the lanes it lists, their published transit, and the pricing rules. A
 * dashboard cannot show four measured numbers nobody measured.
 */
export const metrics = [
  {
    value: "6",
    label: "Published corridors",
    detail: "Mumbai lanes listed below, each with its own cut-off days.",
  },
  {
    value: "3–10",
    label: "Transit, in days",
    detail: "Door to door per published lane, excluding customs holds.",
  },
  {
    value: "1",
    label: "Quote before purchase",
    detail:
      "Product, freight, service fee and duties itemised before you approve.",
  },
  {
    value: "0",
    label: "Subscriptions",
    detail: "Pay per request. Nothing recurring, nothing auto-renewed.",
  },
];

export default function ProofSection() {
  return (
    <section className="proof">
      <div className="shell proof__inner proof__inner--single">
        <div className="proof__statement">
          <p className="eyebrow">Track record</p>
          <h2>One accountable partner, from checkout to customs.</h2>
          <p>
            Most cross border orders fail in the handoffs. ShipIN keeps
            purchasing, warehousing, export filing and delivery inside one
            operating team, so a missing parcel has one place to go.
          </p>
        </div>
      </div>
    </section>
  );
}
