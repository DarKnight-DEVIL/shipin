import type { Metadata } from "next";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";
import Link from "next/link";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/terms") },
  robots: INDEX_ROBOTS,
  title: "Terms of Service",
  description:
    "Read the Terms of Service for using ShipIN international shipping forwarding platform.",
};

const linkClass =
  "text-orange-700 underline underline-offset-2 decoration-orange-700/50 hover:decoration-orange-700 dark:text-orange-300 dark:decoration-orange-300/50 dark:hover:decoration-orange-300";

export default function TermsPage() {
  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <JsonLd
        data={[
          webPageSchema({
            path: "/terms",
            name: "Terms of Service",
            description:
              "The terms that govern ShipIN accounts, quotes, payments, shipping, customs duties and liability.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Terms of Service", path: "/terms" },
          ]),
        ]}
      />
      <header className="bg-white dark:bg-gray-900 border-b border-gray-200 dark:border-gray-800">
        <div className="max-w-4xl mx-auto px-4 py-12 sm:px-6 lg:px-8">
          <Link
            href="/"
            className="inline-flex items-center gap-2 text-lg font-semibold text-gray-900 dark:text-white hover:opacity-80 mb-8"
          >
            <span className="text-2xl font-bold bg-gradient-to-r from-orange-500 to-amber-500 bg-clip-text text-transparent">
              ShipIN
            </span>
          </Link>
          <h1 className="text-3xl sm:text-4xl font-bold text-gray-900 dark:text-white">
            Terms of Service
          </h1>
          <p className="mt-4 text-lg text-gray-600 dark:text-gray-300">
            Last updated: 8 December 2026
          </p>
        </div>
      </header>

      <article className="max-w-4xl mx-auto px-4 py-12 sm:px-6 lg:px-8">
        <div className="prose prose-lg dark:prose-invert max-w-none">
          <section id="acceptance" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              1. Acceptance of Terms
            </h2>
            <p className="mb-4">
              By accessing or using ShipIN (&ldquo;the Service&rdquo;,
              &ldquo;we&rdquo;, &ldquo;our&rdquo;, &ldquo;us&rdquo;), you agree
              to be bound by these Terms of Service (&ldquo;Terms&rdquo;), a
              legally binding agreement between you and ShipIN. If you do not
              agree to all of these Terms, you may not use the Service. We
              recommend you keep a copy of these Terms for your records.
            </p>
            <p className="mb-4">
              We will give you prior notice of any scheduled changes to the
              Service you are using. Updated Terms take effect when we post them
              or notify you by email, as stated in the notice. By continuing to
              use the Service after changes take effect, you agree to be bound
              by the updated Terms.
            </p>
          </section>

          <section id="what-we-do" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              2. What We Do
            </h2>
            <p className="mb-4">
              ShipIN is an international shopping and forwarding service. You
              shop from Indian stores or submit purchase requests through our
              platform; we review them, provide quotes, and, upon your approval,
              procure, receive, inspect, pack and forward your purchases
              worldwide, with customs-compliant documentation, shipment
              tracking, and inspection photos and videos recorded at our
              warehouse. The Service is operated primarily for customers in
              India and for international delivery routes including the United
              Kingdom, European Union, United Arab Emirates, Singapore, the
              United States and Canada.
            </p>
          </section>

          <section id="eligibility" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              3. Eligibility
            </h2>
            <p className="mb-4">
              You must be at least 18 years old to use the Service. By using the
              Service, you represent and warrant that:
            </p>
            <ul className="list-disc list-inside mb-4 space-y-2">
              <li>
                all registration information you submit is true, accurate,
                current and complete, and you will keep it up to date;
              </li>
              <li>
                you have the legal capacity to agree to these Terms and are not
                a minor in the jurisdiction where you reside;
              </li>
              <li>
                you will not access the Service through automated or non-human
                means, such as bots or scripts; and
              </li>
              <li>
                you will not use the Service for any illegal or unauthorized
                purpose.
              </li>
            </ul>
            <p className="mb-4">
              If you provide information that is untrue, inaccurate, not current
              or incomplete, we may suspend or terminate your account and refuse
              any current or future use of the Service.
            </p>
          </section>

          <section id="accounts" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              4. Accounts
            </h2>
            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-3">
              4.1 Registration
            </h3>
            <p className="mb-4">
              To use the Service, you must create an account. You may sign in
              with Google or with an email address and password. You are
              responsible for:
            </p>
            <ul className="list-disc list-inside mb-4 space-y-2">
              <li>
                Maintaining the confidentiality of your account credentials
              </li>
              <li>All activity that occurs under your account</li>
              <li>Providing accurate and up-to-date information</li>
            </ul>

            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-3">
              4.2 Email Verification
            </h3>
            <p className="mb-4">
              We require email verification before you can access your account.
              You must verify the email address you provide.
            </p>

            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-3">
              4.3 Account Security
            </h3>
            <p className="mb-4">
              You must not share your account, use another person&rsquo;s
              account, or attempt to access another user&rsquo;s account. You
              may not sell or transfer your account to another person. Notify us
              immediately of any unauthorized use of your account.
            </p>
          </section>

          <section id="purchase-requests" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              5. Purchase Requests and Quotes
            </h2>
            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-3">
              5.1 Submitting Requests
            </h3>
            <p className="mb-4">
              You may submit purchase requests for items available from Indian
              stores. You represent that you have the right to purchase the
              items you request.
            </p>

            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-3">
              5.2 Quotes
            </h3>
            <p className="mb-4">
              We provide quotes based on the information you submit. Quotes are
              estimates and are subject to change based on actual procurement
              costs, shipping rates, and fees. Quotes expire on the date
              indicated. Information displayed on the Service may contain
              typographical errors or inaccuracies; we may correct errors,
              inaccuracies or omissions and change or update information at any
              time without prior notice.
            </p>

            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-3">
              5.3 Approval
            </h3>
            <p className="mb-4">
              Nothing is charged until you approve a quote. By approving a
              quote, you authorize us to procure the items and charge the agreed
              amount.
            </p>
          </section>

          <section id="fees" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              6. Fees and Payments
            </h2>
            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-3">
              6.1 Pricing
            </h3>
            <p className="mb-4">
              Our fees include: product costs, domestic shipping, international
              shipping, service fees, inspection fees, and any applicable taxes.
              We will provide a detailed breakdown before you approve any quote.
            </p>

            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-3">
              6.2 Payment Methods
            </h3>
            <p className="mb-4">
              We accept PayPal and wallet credits. Wallet credits are issued by
              ShipIN - typically when a refund is settled as credit, or as a
              goodwill amount - and cannot be purchased; there is no way to add
              funds to a wallet yourself. We do not store your payment
              credentials.
            </p>

            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-3">
              6.3 Refunds
            </h3>
            <p className="mb-4">
              Our{" "}
              <Link href="/refund-policy" className={linkClass}>
                Refund Policy
              </Link>{" "}
              forms part of these Terms and sets out what is refundable. In
              summary:
            </p>
            <ul className="list-disc list-inside space-y-2 mb-4">
              <li>
                Cancel before we have paid the seller and everything we received
                is refunded, including the service fee - minus the transaction
                fee PayPal itself retains when it processes a refund, which we
                never received.
              </li>
              <li>
                Once we have paid the seller, we ask the seller for a return
                only where their own policy allows it and their return window is
                still open, resell or return the items for you, and refund the
                proceeds less the deductions the seller makes - such as
                restocking charges, RTO fees or cancellation fees - and the
                domestic shipping already spent. Once the seller&apos;s return
                window has closed, there is nothing for us to recover. We tell
                you the figure before acting on it.
              </li>
              <li>
                Problems that inspection catches are resolved with the seller
                before international dispatch. Once inspection has passed, the
                inspection photos and videos are the record of condition at
                dispatch; mishandling during international carriage is a carrier
                matter - we help you file the carrier claim, and any
                compensation comes from the carrier, not from ShipIN.
              </li>
              <li>
                Refunds are paid to your wallet immediately once agreed, or to
                the original PayPal account within 5-10 business days. We charge
                no restocking fee, cancellation penalty or claim fee.
              </li>
            </ul>
            <p className="mb-4">
              Nothing in this section limits your statutory rights.
            </p>
          </section>

          <section id="shipping" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              7. Shipping and Delivery
            </h2>
            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-3">
              7.1 Transit Times
            </h3>
            <p className="mb-4">
              Transit times are estimates provided by carriers and are not
              guaranteed. We are not liable for delays caused by carriers,
              customs, or events beyond our control. We ship to a wide range of
              international destinations, including the United Kingdom, European
              Union, United Arab Emirates, Singapore, the United States and
              Canada. Some destinations and items are restricted by carrier or
              customs rules; if we cannot ship to your address, we will tell you
              before you approve a quote.
            </p>

            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-3">
              7.2 Customs and Duties
            </h3>
            <p className="mb-4">
              You are responsible for all customs duties, taxes, and import fees
              in the destination country. We do not pay or collect these on your
              behalf.
            </p>

            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-3">
              7.3 Restricted Items
            </h3>
            <p className="mb-4">
              You must not use the Service to ship prohibited, illegal, or
              restricted items. We reserve the right to refuse or cancel any
              request.
            </p>

            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-3">
              7.4 Carriers
            </h3>
            <p className="mb-4">
              Shipments are carried by third-party carriers. To arrange
              delivery, carriers receive the recipient&rsquo;s name, delivery
              address and phone number. How carriers handle that information is
              described in our{" "}
              <Link href="/privacy-policy" className={linkClass}>
                Privacy Policy
              </Link>
              .
            </p>

            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-3">
              7.5 Delivery periods
            </h3>
            <p className="mb-4">
              All times and dates given for delivery are given in good faith but
              are estimates only, and reflect the earliest available delivery.
              Unless your quote states a different period, where consumer law
              requires it - for EU and UK consumers - delivery will be made
              within 30 days after the day we accept your order. This does not
              affect your statutory rights.
            </p>

            <h3 className="text-xl font-semibold text-gray-900 dark:text-white mb-3">
              7.6 Delays
            </h3>
            <p className="mb-4">
              If delivery is delayed for any reason, we will let you know as
              soon as possible and advise you of a revised estimated date for
              delivery.
            </p>
          </section>

          <section id="prohibited" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              8. Prohibited Activities
            </h2>
            <p className="mb-4">
              You may not use the Service for any purpose other than the one it
              is provided for. You agree not to use the Service to:
            </p>
            <ul className="list-disc list-inside space-y-2">
              <li>Violate any applicable law or regulation</li>
              <li>Infringe the intellectual property rights of others</li>
              <li>
                Transmit spam, malware, or harmful content, including excessive
                repetitive posting
              </li>
              <li>
                Attempt to gain unauthorized access to the Service or its
                systems, or circumvent security-related features
              </li>
              <li>
                Interfere with, disrupt, or create an undue burden on the
                Service or the networks connected to it
              </li>
              <li>
                Systematically retrieve data or content to build a collection,
                compilation, database or directory without our written
                permission
              </li>
              <li>
                Use automated systems such as scripts, bots, scrapers or
                data-mining tools, except standard search engine or browser
                usage
              </li>
              <li>
                Upload or transmit material that secretly collects or transmits
                information, such as tracking pixels, web bugs or similar
                devices
              </li>
              <li>Submit false reports of abuse or misuse</li>
              <li>Harass or threaten our employees, agents or other users</li>
              <li>
                Impersonate another person or entity, or use another
                user&rsquo;s identity
              </li>
              <li>Engage in fraudulent or deceptive activity</li>
              <li>
                Advertise or offer to sell goods and services through the
                Service
              </li>
              <li>Sell or otherwise transfer your account</li>
            </ul>
          </section>

          <section id="ip" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              9. Intellectual Property
            </h2>
            <p className="mb-4">
              The Service, including all content, software, design, and
              branding, is owned by ShipIN or its licensors and protected by
              intellectual property laws. Subject to your compliance with these
              Terms, we grant you a personal, non-exclusive, non-transferable,
              revocable license to access the Service and to view or print
              content you have properly gained access to, for your personal,
              non-commercial use. You may not copy, reproduce, republish,
              distribute, sell or exploit any part of the Service for any
              commercial purpose without our prior written permission, which you
              can request at contact.shipin@gmail.com.
            </p>
            <p className="mb-4">
              You retain ownership of the information you submit, but grant us a
              license to use it to fulfill your requests and operate the
              Service. We reserve all rights not expressly granted to you.
            </p>
          </section>

          <section id="messages" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              10. Your Messages and Feedback
            </h2>
            <p className="mb-4">
              You may send us messages, support requests, and feedback through
              the Service. You are responsible for what you send: it must be
              lawful, accurate, and must not infringe anyone&rsquo;s rights or
              contain anything abusive, defamatory or misleading. By sending
              suggestions or feedback, you agree that we may use and share them
              for any purpose without compensation to you. We do not claim
              ownership of the information you send us.
            </p>
          </section>

          <section id="third-party" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              11. Third-Party Websites and Content
            </h2>
            <p className="mb-4">
              The Service may contain links to third-party websites, such as
              Indian store product pages, and to third-party services, such as
              payment providers. We do not control and are not responsible for
              third-party websites or content, including their accuracy, privacy
              practices, or policies. Purchases you make from third-party stores
              are between you and that store, and their terms and privacy
              policies apply. If you leave the Service to visit a third-party
              website, you do so at your own risk.
            </p>
          </section>

          <section id="privacy" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              12. Privacy
            </h2>
            <p className="mb-4">
              Our{" "}
              <Link href="/privacy-policy" className={linkClass}>
                Privacy Policy
              </Link>{" "}
              is incorporated into these Terms. The Service is hosted in India.
              If you access the Service from another region with laws governing
              personal data collection, use or disclosure that differ from
              applicable laws in India, your continued use of the Service means
              you consent to your data being transferred to and processed in
              India.
            </p>
          </section>

          <section id="disclaimers" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              13. Disclaimers
            </h2>
            <p className="mb-4">
              The Service is provided &ldquo;as is&rdquo; and &ldquo;as
              available&rdquo; without warranties of any kind, express or
              implied. We do not warrant that the Service will be uninterrupted,
              error-free, or secure. We make no warranties about the accuracy or
              completeness of content on the Service or on third-party websites
              linked to it. The Service is not tailored to comply with
              industry-specific regulations, and may not be used where such
              regulations would apply to your use.
            </p>
          </section>

          <section id="liability" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              14. Limitation of Liability
            </h2>
            <p className="mb-4">
              To the fullest extent permitted by law, ShipIN shall not be liable
              for any indirect, incidental, special, consequential, or punitive
              damages arising out of or related to your use of the Service. Our
              total liability shall not exceed the amount you paid us in the 12
              months preceding the claim. Certain laws do not allow the
              exclusion or limitation of certain damages or warranties; where
              such laws apply to you, some of the above limitations may not
              apply and you may have additional rights.
            </p>
          </section>

          <section id="termination" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              15. Term and Termination
            </h2>
            <p className="mb-4">
              These Terms remain in effect while you use the Service. We may
              terminate or suspend your account at any time, with or without
              cause, including for violation of these Terms. Upon termination,
              your right to use the Service ceases immediately. If we terminate
              or suspend your account, you may not register a new account under
              your own name, a different name, or any other person&apos;s name.
            </p>
          </section>

          <section id="changes" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              16. Changes to These Terms
            </h2>
            <p className="mb-4">
              We may update these Terms from time to time. We will notify you of
              significant changes by email or through a notice on our website.
              Continued use of the Service after changes take effect constitutes
              acceptance of the updated Terms.
            </p>
          </section>

          <section id="interruptions" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              17. Modifications and Interruptions
            </h2>
            <p className="mb-4">
              We may change, modify, suspend, or discontinue any part of the
              Service at any time without notice. We cannot guarantee the
              Service will be available at all times; maintenance, hardware,
              software or other problems may cause interruptions, delays or
              errors. We are not liable for any loss, damage, or inconvenience
              caused by your inability to access or use the Service during
              downtime or discontinuance.
            </p>
          </section>

          <section id="governing-law" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              18. Governing Law and Disputes
            </h2>
            <p className="mb-4">
              These Terms are governed by the laws of India. Any disputes shall
              be resolved in the courts of Visakhapatnam, India. Nothing in
              these Terms limits any non-waivable consumer rights you have under
              the law of your residence, including, where the law so provides,
              the right to bring proceedings in the courts of your country of
              residence.
            </p>
          </section>

          <section id="electronic" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              19. Electronic Communications
            </h2>
            <p className="mb-4">
              Visiting the Service, sending us emails, and completing forms on
              the Service are electronic communications. You consent to receive
              electronic communications, and you agree that agreements, notices,
              disclosures and other communications we provide to you
              electronically, by email and on the Service, satisfy any legal
              requirement that such communications be in writing.
            </p>
          </section>

          <section id="contact" className="mb-12">
            <h2 className="text-2xl font-bold text-gray-900 dark:text-white mb-4">
              20. Contact
            </h2>
            <p className="mb-4">
              For questions about these Terms, please use the support feature in
              your account dashboard, or contact us at:
            </p>
            <address className="not-italic text-gray-700 dark:text-gray-300 leading-relaxed">
              <strong>ShipIN</strong>
              <br />
              Visakhapatnam, Andhra Pradesh
              <br />
              India
              <br />
              Phone:{" "}
              <a href="tel:+919356609154" className={linkClass}>
                +91 9356609154
              </a>
              <br />
              <a href="mailto:contact.shipin@gmail.com" className={linkClass}>
                contact.shipin@gmail.com
              </a>
            </address>
          </section>
        </div>
      </article>

      <footer className="bg-white dark:bg-gray-900 border-t border-gray-200 dark:border-gray-800 mt-16">
        <div className="max-w-4xl mx-auto px-4 py-8 sm:px-6 lg:px-8 text-center">
          <nav
            aria-label="Site"
            className="flex flex-wrap justify-center gap-x-6 gap-y-2 mb-4"
          >
            <Link href="/" className={linkClass}>
              Home
            </Link>
            <Link href="/track" className={linkClass}>
              Track a shipment
            </Link>
            <Link href="/privacy-policy" className={linkClass}>
              Privacy Policy
            </Link>
            <Link href="/disclaimer" className={linkClass}>
              Disclaimer
            </Link>
            <Link href="/acceptable-use" className={linkClass}>
              Acceptable Use
            </Link>
            <Link href="/refund-policy" className={linkClass}>
              Refund Policy
            </Link>
            <Link href="/cookie-policy" className={linkClass}>
              Cookie Policy
            </Link>
            <Link href="/licences" className={linkClass}>
              Licences
            </Link>
          </nav>
          <p className="text-gray-600 dark:text-gray-400">
            Questions?{" "}
            <Link href="/support" className={linkClass}>
              Contact Support
            </Link>
          </p>
        </div>
      </footer>
    </main>
  );
}
