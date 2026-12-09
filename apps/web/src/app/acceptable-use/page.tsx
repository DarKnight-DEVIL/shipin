import type { Metadata } from "next";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import LegalDocument from "@/components/legal/LegalDocument";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";
import Link from "next/link";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/acceptable-use") },
  robots: INDEX_ROBOTS,
  title: "Acceptable Use Policy",
  description:
    "How the ShipIN service may and may not be used: prohibited activities, consequences of breach, and how to report abuse.",
};

const linkClass =
  "text-orange-700 underline underline-offset-2 decoration-orange-700/50 hover:decoration-orange-700 dark:text-orange-300 dark:decoration-orange-300/50 dark:hover:decoration-orange-300";

export default function AcceptableUsePage() {
  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path: "/acceptable-use",
            name: "Acceptable Use Policy",
            description:
              "How the ShipIN service may and may not be used: prohibited activities, consequences of breach, and how to report abuse.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Acceptable Use Policy", path: "/acceptable-use" },
          ]),
        ]}
      />
      <LegalDocument title="Acceptable Use Policy" updated="9 December 2026">
        <section id="about" className="mb-12">
          <h2>1. About this policy</h2>
          <p>
            This Acceptable Use Policy (&ldquo;Policy&rdquo;) is part of our{" "}
            <Link href="/terms" className={linkClass}>
              Terms of Service
            </Link>{" "}
            and should be read alongside them. If you do not agree with the
            Terms, please do not use the Service. It applies to your use of the
            Service and to all content available on it.
          </p>
        </section>

        <section id="prohibited" className="mb-12">
          <h2>2. Prohibited uses</h2>
          <p>
            Section 8 (&ldquo;Prohibited Activities&rdquo;) of our Terms of
            Service applies in full. In addition, you may not:
          </p>
          <ul className="list-disc list-inside space-y-2">
            <li>
              Engage in unauthorized framing of or linking to the Service.
            </li>
            <li>
              Collect names, email addresses or other contact details of users
              by electronic or other means, to send unsolicited email or to
              create accounts by automated means or under false pretenses.
            </li>
            <li>
              Use the Service as part of any effort to compete with us, or
              otherwise use the Service or its content for any revenue-
              generating endeavor or commercial enterprise of your own.
            </li>
            <li>
              Delete the copyright or other proprietary rights notice from any
              content on the Service.
            </li>
            <li>
              Copy or adapt the Service&apos;s software, including its HTML,
              JavaScript or other code.
            </li>
            <li>
              Decipher, decompile, disassemble, or reverse engineer any of the
              software making up the Service, except as expressly permitted by
              applicable law.
            </li>
            <li>Disparage, tarnish, or otherwise harm us or the Service.</li>
          </ul>
          <p>
            Two prohibitions from the Terms deserve repeating, because they
            matter most for a forwarding service:
          </p>
          <ul className="list-disc list-inside space-y-2">
            <li>
              Do not submit purchase requests for items you do not have the
              right to purchase (section 5.1 of the Terms).
            </li>
            <li>
              Do not use the Service to ship prohibited, illegal, or restricted
              items (section 7.3 of the Terms).
            </li>
          </ul>
        </section>

        <section id="consequences" className="mb-12">
          <h2>3. Consequences of breaching this policy</h2>
          <p>
            What we do depends on how serious the breach is and your history on
            the Service. We may give a warning; if the breach is serious, or if
            you keep breaching the Terms or this Policy, we may suspend or
            terminate your access and disable your account, as set out in
            section 15 of the Terms. We may notify law enforcement or take legal
            action where we believe there is a genuine risk to a person or a
            threat to public safety.
          </p>
          <p>
            To the fullest extent permitted by law, we are not liable for any
            action we take in response to a breach of this Policy.
          </p>
        </section>

        <section id="reporting" className="mb-12">
          <h2>4. Reporting abuse</h2>
          <p>
            If another user of the Service is acting in breach of this Policy,
            report it through the support feature in your account dashboard, or
            email{" "}
            <a href="mailto:contact.shipin@gmail.com" className={linkClass}>
              contact.shipin@gmail.com
            </a>
            . We review every report.
          </p>
        </section>
      </LegalDocument>
    </>
  );
}
