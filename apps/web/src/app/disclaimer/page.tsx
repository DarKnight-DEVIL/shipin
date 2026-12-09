import type { Metadata } from "next";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import LegalDocument from "@/components/legal/LegalDocument";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";
import Link from "next/link";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/disclaimer") },
  robots: INDEX_ROBOTS,
  title: "Disclaimer",
  description:
    "How the information on the ShipIN site may be used, and how customer testimonials are collected and published.",
};

const linkClass =
  "text-orange-700 underline underline-offset-2 decoration-orange-700/50 hover:decoration-orange-700 dark:text-orange-300 dark:decoration-orange-300/50 dark:hover:decoration-orange-300";

export default function DisclaimerPage() {
  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path: "/disclaimer",
            name: "Disclaimer",
            description:
              "How the information on the ShipIN site may be used, and how customer testimonials are collected and published.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Disclaimer", path: "/disclaimer" },
          ]),
        ]}
      />
      <LegalDocument title="Disclaimer" updated="9 December 2026">
        <section id="website" className="mb-12">
          <h2>1. Website disclaimer</h2>
          <p>
            The information provided by ShipIN (&ldquo;we&rdquo;,
            &ldquo;us&rdquo;, or &ldquo;our&rdquo;) on this website is for
            general informational purposes only. All information on the Site is
            provided in good faith; however, we make no representation or
            warranty of any kind, express or implied, regarding the accuracy,
            adequacy, validity, reliability, availability, or completeness of
            any information on the Site.
          </p>
          <p>
            To the fullest extent permitted by law, we have no liability to you
            for any loss or damage of any kind incurred as a result of using the
            Site or relying on any information on it. Your use of the Site and
            your reliance on any information on it is solely at your own risk.
            This disclaimer works together with the{" "}
            <Link href="/terms" className={linkClass}>
              Terms of Service
            </Link>
            , including their Limitation of Liability section, and nothing here
            excludes liability that cannot be excluded under applicable law.
          </p>
        </section>

        <section id="testimonials" className="mb-12">
          <h2>2. Testimonials disclaimer</h2>
          <p>
            The Site may contain testimonials from users of our products and
            services. These testimonials reflect the real-life experiences and
            opinions of such users. However, the experiences are personal to
            those particular users, and may not necessarily be representative of
            all users of our products and services. We do not claim, and you
            should not assume, that all users will have the same experiences.
            Your individual results may vary.
          </p>
          <p>
            The testimonials on the Site are submitted in various forms such as
            text, audio and/or video, and are reviewed by us before being
            posted. They appear on the Site verbatim as given by the users,
            except for the correction of grammar or typing errors. Some
            testimonials may have been shortened for the sake of brevity where
            the full testimonial contained extraneous information not relevant
            to the general public. Testimonials are published only with the
            consent of the customer who gave them.
          </p>
          <p>
            The views and opinions contained in the testimonials belong solely
            to the individual user and do not reflect our views and opinions. We
            are not affiliated with users who provide testimonials, and users
            are not paid or otherwise compensated for their testimonials.
          </p>
        </section>
      </LegalDocument>
    </>
  );
}
