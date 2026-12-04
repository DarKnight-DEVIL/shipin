const steps = [
  {
    number: "01",
    title: "Send the link",
    body: "Paste a product URL from any Indian retailer. We confirm the seller, variant and live price before anything is charged.",
    meta: "Any Indian marketplace",
  },
  {
    number: "02",
    title: "We inspect it",
    body: "Every parcel stops at the Mumbai hub. Quantity, condition and serial numbers are checked against your order and photographed.",
    meta: "Photo QA on arrival",
  },
  {
    number: "03",
    title: "We pack as one",
    body: "Orders from different stores become a single manifest. Repacking cuts volumetric weight and one export filing covers the batch.",
    meta: "One manifest per batch",
  },
  {
    number: "04",
    title: "It moves",
    body: "Duties are quoted before dispatch, paperwork is pre-cleared, and the last mile is tracked to the address you gave us.",
    meta: "DDP on every lane",
  },
];

export default function PlatformSection() {
  return (
    <section className="section" id="platform">
      <div className="shell">
        <div className="section-head">
          <div>
            <p className="eyebrow">01 / The pipeline</p>
            <h2>One request. Four checkpoints.</h2>
          </div>
          <p className="lede">
            You do not need a seller, a freight desk and a customs broker on
            separate threads. The same team owns the parcel from checkout to
            doorstep.
          </p>
        </div>

        <ol className="steps">
          {steps.map((step) => (
            <li className="step" key={step.number}>
              <span className="step__number">{step.number}</span>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
              <span className="step__meta">{step.meta}</span>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}
