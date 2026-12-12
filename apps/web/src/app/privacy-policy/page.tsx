import type { Metadata } from "next";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";
import Link from "next/link";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/privacy-policy") },
  robots: INDEX_ROBOTS,
  title: "Privacy Policy",
  description:
    "Learn how ShipIN collects, uses, and protects your personal information.",
};

const H2 = "text-2xl font-bold text-gray-900 dark:text-white mb-4";
const H3 = "text-xl font-semibold text-gray-900 dark:text-white mb-3";
const P = "mb-4";
const LI = "list-disc list-inside mb-4 space-y-2";

export default function PrivacyPolicyPage() {
  return (
    <main className="min-h-screen bg-gray-50 dark:bg-gray-950">
      <JsonLd
        data={[
          webPageSchema({
            path: "/privacy-policy",
            name: "Privacy Policy",
            description:
              "How ShipIN collects, uses, shares and protects personal information for international forwarding orders.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Privacy Policy", path: "/privacy-policy" },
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
            Privacy Policy
          </h1>
          <p className="mt-4 text-lg text-gray-600 dark:text-gray-300">
            Last updated: 8 December 2026
          </p>
        </div>
      </header>

      <article className="max-w-4xl mx-auto px-4 py-12 sm:px-6 lg:px-8">
        <div className="prose prose-lg dark:prose-invert max-w-none">
          <section id="overview" className="mb-12">
            <h2 className={H2}>1. Overview</h2>
            <p className={P}>
              ShipIN (&ldquo;we&rdquo;, &ldquo;our&rdquo;, &ldquo;us&rdquo;) is
              an India-based cross-border proxy-buying and international
              package-forwarding platform, registered in Visakhapatnam, India.
              International customers submit product links from Indian online
              marketplaces, pay an itemised quote covering the item price,
              service fee and international shipping via PayPal, and receive
              photo and video warehouse inspection of their items before
              consolidated global dispatch through carriers serving the United
              Kingdom, European Union, United Arab Emirates, Singapore, the
              United States and Canada.
            </p>
            <p className={P}>
              This Privacy Policy describes what personal information we
              collect, how we use it, how we share it, how long we keep it, and
              the choices you have regarding your data. Questions? Reading this
              policy will help you understand your privacy rights and choices.
              If you do not agree with our policies and practices, please do not
              use our Services.
            </p>
            <p className={P}>
              <strong>A note on consent and enforcement.</strong> Two of the
              retention periods below are enforced by an automated daily job,
              your consent choices are recorded as timestamped log entries with
              the policy version you accepted, and your rights are exercisable
              self-service in your account. Where this document makes a promise,
              there is code behind it.
            </p>
          </section>

          <section id="information-collected" className="mb-12">
            <h2 className={H2}>2. Information We Collect</h2>

            <h3 className={H3}>2.1 Information you provide</h3>
            <p className={P}>
              When you sign in (with Google or email/password) and use the
              Services, we collect and store:
            </p>
            <ul className={LI}>
              <li>
                <strong>Account information</strong>: display name (initially
                derived from your email address), email address, phone number
                (optional), profile photo (from Google, if you use Google
                sign-in), and - where our age-verification flow requires it -
                your <strong>date of birth</strong>.
              </li>
              <li>
                <strong>Shipping and purchase information</strong>: shipping
                addresses (recipient name, address lines, phone, postal code,
                country); item details for each purchase (product name,
                quantity, product URL, unit price); order numbers and carrier
                tracking numbers.
              </li>
              <li>
                <strong>Payment records</strong>: PayPal order and capture
                identifiers, amounts, currency.
              </li>
              <li>
                <strong>Support communications</strong>: messages you send
                through our support system.
              </li>
              <li>
                <strong>Authentication security</strong>: multi-factor
                authentication configuration (TOTP secrets and backup codes,
                stored hashed) if you enable it. The authenticator app is the
                standard second factor.
              </li>
              <li>
                <strong>Consent records</strong>: which policy versions you
                accepted, which optional processing (such as WhatsApp updates)
                you consented to, and when - recorded with your IP address and
                user agent, so your choices are provable.
              </li>
            </ul>

            <h3 className={H3}>2.2 Payment information</h3>
            <p className={P}>
              Payments are processed entirely by <strong>PayPal</strong>. We
              never collect or store card numbers or bank details - no card data
              exists on our servers. When you pay, you interact with PayPal
              (which acts as an independent controller of your payment data
              under its own privacy policy), and our system receives only the
              transaction result and the identifiers needed to mark your request
              as paid, issue refunds and reconcile payments. Wallet credits and
              refunds are managed as internal store credit.
            </p>

            <h3 className={H3}>2.3 Information collected automatically</h3>
            <p className={P}>
              Some information - such as your IP address and browser
              characteristics - is collected automatically when you visit the
              Services:
            </p>
            <ul className={LI}>
              <li>
                <strong>Log and usage data</strong>: request logs (IP address,
                browser type, timestamps, pages viewed), rate-limit counters
                keyed by IP address, error and security logs, and
                Content-Security-Policy violation reports.
              </li>
              <li>
                <strong>Location data</strong>: country-level location derived
                from your IP address by our analytics provider. We do not use
                GPS or collect precise geolocation.
              </li>
              <li>
                <strong>Aggregated analytics</strong>: page views, device type
                and performance metrics, collected in aggregate.
              </li>
            </ul>

            <h3 className={H3}>2.4 Google API</h3>
            <p className={P}>
              Our use of information received from Google APIs will adhere to
              the Google API Services User Data Policy, including the Limited
              Use requirements.
            </p>
          </section>

          <section id="how-we-process" className="mb-12">
            <h2 className={H2}>3. How We Process Your Information</h2>
            <p className={P}>
              We process your personal information to provide, improve and
              administer the Services, to communicate with you, for security and
              fraud prevention, and to comply with law. Specifically:
            </p>
            <ul className={LI}>
              <li>
                <strong>
                  Account creation, authentication and account management
                </strong>{" "}
                - so you can create and log in to your account and keep it in
                working order.
              </li>
              <li>
                <strong>Delivering the service</strong> - receiving your
                purchases, inspecting them, packing and forwarding them, and
                keeping you informed with quotes, order status and shipping
                updates.
              </li>
              <li>
                <strong>Fulfilling and managing orders</strong> - creating and
                reconciling PayPal orders, settling payments, issuing refunds
                and managing wallet credits.
              </li>
              <li>
                <strong>Responding to inquiries</strong> - support tickets and
                messages.
              </li>
              <li>
                <strong>Sending administrative information</strong> -
                transactional email (receipts, policy changes) and opt-in
                WhatsApp order updates.
              </li>
              <li>
                <strong>Protecting the Services</strong> - rate limiting, error
                tracking, audit records, App Check bot protection and
                multi-factor authentication.
              </li>
              <li>
                <strong>Identifying usage trends</strong> - aggregated, to
                understand and improve the service.
              </li>
              <li>
                <strong>Vital interests</strong> - where necessary to protect
                someone&apos;s life or safety.
              </li>
            </ul>
            <p className={P}>
              We do <strong>not</strong> use your data to train AI or
              machine-learning models, we do not sell it, and we do not make
              automated decisions that produce legal or similarly significant
              effects about you.
            </p>
          </section>

          <section id="legal-basis" className="mb-12">
            <h2 className={H2}>4. Legal Bases for Processing</h2>
            <p className={P}>
              Where data protection law requires a legal basis - the GDPR in the
              EEA and UK, and India&apos;s Digital Personal Data Protection Act,
              2023 - this is what we rely on for each purpose.
            </p>
            <div className="overflow-x-auto my-6">
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-800">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Purpose
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Legal basis
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Why
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-700">
                  <tr>
                    <td className="px-4 py-3">Account and sign-in</td>
                    <td className="px-4 py-3">Contract - Art. 6(1)(b)</td>
                    <td className="px-4 py-3">
                      There is no service without an account.
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">Buying, inspecting, shipping</td>
                    <td className="px-4 py-3">Contract - Art. 6(1)(b)</td>
                    <td className="px-4 py-3">
                      Includes sharing the delivery address with the carrier.
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">Payments, refunds, invoices</td>
                    <td className="px-4 py-3">
                      Contract + legal obligation - Art. 6(1)(b), (c)
                    </td>
                    <td className="px-4 py-3">
                      Tax and accounting law requires the records.
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">
                      Fraud prevention, rate limiting, security logs
                    </td>
                    <td className="px-4 py-3">
                      Legitimate interests - Art. 6(1)(f)
                    </td>
                    <td className="px-4 py-3">
                      Keeping the platform and payments safe for everyone.
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">Order and status email</td>
                    <td className="px-4 py-3">Contract - Art. 6(1)(b)</td>
                    <td className="px-4 py-3">
                      You can turn the channel off from any email.
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">WhatsApp status updates</td>
                    <td className="px-4 py-3">Consent - Art. 6(1)(a)</td>
                    <td className="px-4 py-3">
                      Opt-in only, timestamped, revocable in Settings.
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">
                      Error monitoring, aggregate analytics and privacy-masked
                      session replay
                    </td>
                    <td className="px-4 py-3">
                      Legitimate interests - Art. 6(1)(f)
                    </td>
                    <td className="px-4 py-3">
                      Cookieless and aggregated; no advertising profile. Replays
                      carry no readable content (see Analytics).
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className={P}>
              Under India&apos;s DPDP Act, we process your personal data on the
              basis of your consent (given when you accept this policy and,
              separately, when you opt into WhatsApp updates) and for the
              legitimate uses the Act permits - fulfilling your orders, keeping
              records the law requires, and protecting the service and its
              users. You can withdraw consent at any time in Settings;
              withdrawal does not affect processing that was lawful before it.
            </p>
            <p className={P}>
              If you are located in Canada: we process your information with
              your express consent where required, or where your consent can
              reasonably be inferred, and in the exceptional circumstances
              Canadian law permits (fraud detection, legal compliance, and the
              others listed in PIPEDA).
            </p>
          </section>

          <section id="sharing" className="mb-12">
            <h2 className={H2}>
              5. When and With Whom We Share Your Information
            </h2>
            <p className={P}>
              We do <strong>not</strong> sell your personal data, and we do not
              share it for advertising. We share it only with the service
              providers below - the same list published, with more detail, on
              our <a href="/subprocessors">Subprocessors page</a> - and in the
              situations described afterwards.
            </p>
            <div className="overflow-x-auto my-6">
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-800">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Recipient
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Purpose
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Data shared
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-700">
                  <tr>
                    <td className="px-4 py-3">
                      Google (Firebase and Google Cloud)
                    </td>
                    <td className="px-4 py-3">
                      Accounts, database, bot protection, email relay
                    </td>
                    <td className="px-4 py-3">
                      Auth credentials and profile data, your requests and their
                      state, App Check signals, transactional email via Gmail
                      SMTP
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">PayPal</td>
                    <td className="px-4 py-3">
                      Payment processing (independent controller)
                    </td>
                    <td className="px-4 py-3">
                      Order IDs, amounts, the email you use to pay
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">Meta (WhatsApp Business API)</td>
                    <td className="px-4 py-3">
                      Order status updates (opt-in only)
                    </td>
                    <td className="px-4 py-3">Phone number, message content</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">Cloudflare, Inc.</td>
                    <td className="px-4 py-3">
                      Object storage (R2) and backups
                    </td>
                    <td className="px-4 py-3">
                      Inspection photos and videos, shipment documents, nightly
                      Firestore snapshots
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">Vercel</td>
                    <td className="px-4 py-3">Staging environment</td>
                    <td className="px-4 py-3">
                      Staging and test data only. Production customer data is
                      processed on Cloudflare, not Vercel.
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">Sentry</td>
                    <td className="px-4 py-3">
                      Error monitoring and privacy-masked session replay
                    </td>
                    <td className="px-4 py-3">
                      Technical error data (message, stack trace, page URL,
                      browser type); text, form inputs and media are masked or
                      blocked
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">Upstash Inc.</td>
                    <td className="px-4 py-3">
                      Rate limiting and login-abuse protection
                    </td>
                    <td className="px-4 py-3">
                      Short-lived, hashed rate-limit counters keyed by IP
                      address
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">Delivery carriers</td>
                    <td className="px-4 py-3">Shipping labels and delivery</td>
                    <td className="px-4 py-3">
                      Recipient name, address, phone - what the parcel must
                      carry to reach you
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className={P}>
              Each provider is engaged under the data processing terms it
              publishes for its service (see the Subprocessors page for the
              governing terms of each). PayPal processes payment data as an
              independent controller under its own privacy policy, not as a
              subprocessor acting on our instructions.
            </p>
            <p className={P}>
              We may also disclose your personal information where the law
              requires or permits it - to comply with a subpoena, court order or
              regulatory request, to exercise or defend legal rights, or as
              evidence in litigation - and in a{" "}
              <strong>business transfer</strong>: in connection with, or during
              negotiations of, any merger, sale of company assets, financing or
              acquisition of all or a portion of our business, in which case we
              will require the recipient to honour this policy or notify you
              before your information becomes subject to a different one.
            </p>
          </section>

          <section id="cookies" className="mb-12">
            <h2 className={H2}>6. Cookies and Tracking Technologies</h2>
            <p className={P}>
              <p className={P}>
                We use{" "}
                <strong>
                  no cookies for tracking, advertising or analytics
                </strong>
                . Your signed-in session is kept by Firebase Authentication in
                your browser&apos;s storage and cleared when you sign out; all
                other requests are authenticated with a bearer token in the
                request header, never with an ambient cookie. An in-progress
                purchase request may also be kept in your browser&apos;s storage
                so a refresh does not lose it; it never leaves your browser and
                is cleared when you submit or discard it (see the Cookie
                Policy).
              </p>
            </p>
            <p className={P}>
              The site shows a small consent banner - not because anything needs
              permission, since the only cookies are strictly necessary ones,
              but so the use of analytics is disclosed and your answer is
              recorded. Both answers carry equal weight, the choice is versioned
              so a changed disclosure asks again, and{" "}
              <strong>Cookie settings</strong> in the footer reopens it. Our
              analytics (Section 8) are cookieless. If we ever introduce
              cookie-based analytics or advertising, a granular consent
              mechanism will come first. Further detail is in our{" "}
              <a href="/cookie-policy">Cookie Policy</a>.
            </p>
          </section>

          <section id="social-logins" className="mb-12">
            <h2 className={H2}>7. Social Logins</h2>
            <p className={P}>
              Our Services offer one third-party login:{" "}
              <strong>Google sign-in</strong> (&ldquo;Continue with
              Google&rdquo;). If you choose it, we receive your Google
              account&apos;s name, email address and profile picture - no
              friends lists, no contacts, no social graph. We use that
              information to create and identify your account, for the purposes
              described in this policy and nothing else.
            </p>
            <p className={P}>
              We do not control how Google handles your information on its own
              platform; we recommend reviewing Google&apos;s privacy notice and
              your Google account&apos;s privacy preferences. Our use of
              information received from Google APIs adheres to the Google API
              Services User Data Policy, including the Limited Use requirements.
            </p>
          </section>

          <section id="analytics" className="mb-12">
            <h2 className={H2}>8. Analytics and Session Replay</h2>
            <p className={P}>
              We do not run a third-party analytics or advertising product, and
              we do not build a profile of you across sites. Two things do
              observe the service: our error-monitoring provider (Sentry),
              described below, and the hosting platform, which keeps aggregate
              request logs - pages requested, response status, and the request
              metadata needed to serve them - for capacity and reliability. We
              do not sell that data or use it for advertising.
            </p>
            <p className={P}>
              <strong>Session replay.</strong> To diagnose and fix errors, we
              use the session-replay feature of our error-monitoring provider
              (Sentry). A replay is a screen-like reconstruction of a page as
              you use it - its layout and structure, and your interactions with
              it, such as clicks, scrolls and page changes. It does not capture
              your content: all text, form inputs and media are masked or
              blocked before anything is recorded, and the data your browser
              exchanges with our servers is not recorded. A session in which an
              error occurs is always recorded; other sessions may be recorded
              from time to time for quality checks. Replays are stored by Sentry
              under its standard retention period and used only to reproduce and
              fix errors.
            </p>
          </section>

          <section id="data-retention" className="mb-12">
            <h2 className={H2}>9. Data Retention</h2>
            <div className="overflow-x-auto my-6">
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-800">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Record
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Kept for
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-700">
                  <tr>
                    <td className="px-4 py-3">Profile and addresses</td>
                    <td className="px-4 py-3">
                      Until you delete your account, then anonymised immediately
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">
                      Orders, invoices and payment records
                    </td>
                    <td className="px-4 py-3">
                      8 years (tax and accounting law)
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">Inspection and packing photos</td>
                    <td className="px-4 py-3">24 months after delivery</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">Support conversations</td>
                    <td className="px-4 py-3">
                      24 months after the ticket closes
                    </td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">Error and security logs</td>
                    <td className="px-4 py-3">90 days</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">
                      PayPal webhook idempotency markers
                    </td>
                    <td className="px-4 py-3">30 days</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">Backups</td>
                    <td className="px-4 py-3">
                      Nightly snapshot to Cloudflare R2, kept for 30 days
                    </td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className={P}>
              We retain your personal data for as long as your account is active
              and as needed to fulfil your orders. Order and payment records are
              retained for legal and tax compliance purposes. You may request
              deletion of your account data at any time (see Section 12).
            </p>
            <p className={P}>
              Three of these periods are enforced by an automated daily job
              rather than left to routine cleanup: inspection photos are deleted
              from storage once their 24-month post-delivery window closes, a
              support ticket is deleted with its messages once it has been
              resolved for two years, and PayPal webhook markers are deleted
              once they are older than thirty days. The job deliberately does
              not touch orders, invoices or payment records, which the
              eight-year legal period requires us to keep. Log and backup
              retention beyond what is listed here is configured at the
              providers listed in Section 5.
            </p>
          </section>

          <section id="data-security" className="mb-12">
            <h2 className={H2}>10. Data Security</h2>
            <p className={P}>
              We take reasonable precautions to protect your data:
            </p>
            <ul className={LI}>
              <li>
                All data is stored in <strong>Firebase Firestore</strong> with{" "}
                <strong>row-level security rules</strong> that restrict access
                to your own records
              </li>
              <li>
                <strong>Server-side authentication</strong> via Firebase ID
                tokens (verified, not trusted)
              </li>
              <li>
                <strong>Email verification</strong> is required before accessing
                your account
              </li>
              <li>
                <strong>Multi-factor authentication</strong> is available to
                protect your account
              </li>
              <li>
                <strong>Rate limiting</strong> prevents abuse, with bot
                protection via App Check
              </li>
              <li>
                <strong>Content Security Policy</strong> (CSP) blocks cross-site
                scripting
              </li>
              <li>
                <strong>No secrets are stored in logs</strong>
              </li>
              <li>
                Payment data is processed by PayPal using their PCI-compliant
                infrastructure
              </li>
            </ul>
            <p className={P}>
              No electronic transmission or storage technology can be guaranteed
              100% secure, so we cannot promise that unauthorised third parties
              will never defeat our security - but we design so that the data we
              hold is the least that the service can run on, and what we hold is
              protected as described above.
            </p>
          </section>

          <section id="international-transfers" className="mb-12">
            <h2 className={H2}>11. International Data Transfers</h2>
            <p className={P}>
              ShipIN is established in India and processes data there, on Google
              Cloud (Firestore) infrastructure. PayPal, Google, Meta,
              Cloudflare, Sentry and Upstash process payment, email, storage,
              hosting and monitoring data in their own regions under their own
              terms (see the Subprocessors page for each provider&apos;s data
              location and governing terms). If you are in the EEA or the UK and
              need the transfer mechanism that applies to your order, and the
              contact details of any representative appointed for your
              jurisdiction, ask us in writing before you order and we will
              confirm what is in place.
            </p>
          </section>

          <section id="your-rights" className="mb-12">
            <h2 className={H2}>12. Your Rights</h2>
            <p className={P}>
              Depending on where you live - the EEA, the United Kingdom,
              Switzerland, Canada, the United States states listed in Section
              12.3, or India - you have rights over your personal information.{" "}
              <strong>
                The easiest way to exercise them is self-service, at
                https://shipin-web.contact-shipin.workers.dev/settings
              </strong>
              , where you can view and download your data, edit your profile and
              addresses, change your consent toggles and notification channels,
              and delete your account and data. You can also email us at
              contact.shipin@gmail.com or use the{" "}
              <a href="https://shipin-web.contact-shipin.workers.dev/support">
                support feature
              </a>{" "}
              in your account.
            </p>

            <h3 className={H3}>
              12.1 Rights in the EEA, the United Kingdom and Switzerland
            </h3>
            <p className={P}>
              You have the right to (i) access and obtain a copy of your
              personal information, (ii) request rectification or erasure, (iii)
              restrict processing, (iv) data portability, (v) object to
              processing, and (vi) not to be subject to solely automated
              decision-making that produces legal or similarly significant
              effects - we make none. Where we rely on consent, you can withdraw
              it at any time; withdrawal does not affect the lawfulness of
              processing before it.
            </p>
            <p className={P}>
              If you are located in the UK and are unhappy with how we have
              handled your personal information, you can complain directly to us
              (we will acknowledge within 30 days, investigate without undue
              delay and keep you informed of the outcome), and you may refer the
              complaint to the Information Commissioner&apos;s Office
              (ico.org.uk/make-a-complaint, helpline 0303 123 1113, ICO,
              Wycliffe House, Water Lane, Wilmslow, Cheshire SK9 5AF). If you
              are in the EEA, you may complain to your Member State data
              protection authority; in Switzerland, to the Federal Data
              Protection and Information Commissioner.
            </p>

            <h3 className={H3}>12.2 Rights in Canada</h3>
            <p className={P}>
              Under PIPEDA you may access your personal information, challenge
              its accuracy, and withdraw consent subject to legal and
              contractual restrictions. Quebec&apos;s Law 25 grants equivalent
              rights, including privacy settings that apply by default.
            </p>

            <h3 className={H3}>12.3 Rights of United States residents</h3>
            <p className={P}>
              If you are a resident of California, Colorado, Connecticut,
              Delaware, Florida, Indiana, Iowa, Kentucky, Maryland, Minnesota,
              Montana, Nebraska, New Hampshire, New Jersey, Oregon, Rhode
              Island, Tennessee, Texas, Utah or Virginia, you may have the right
              to know, access, correct, delete, and obtain a copy of your
              personal information, and to non-discrimination for exercising
              your rights. Because we do not sell or share personal information
              and do not process sensitive data or profile you, no
              targeted-advertising or sale opt-out is required here; if that
              ever changes, the opt-out mechanism will come with it.
            </p>
            <p className={P}>
              <strong>
                Categories of personal information collected in the last 12
                months
              </strong>{" "}
              (California Civil Code §1798.140 categories):
            </p>
            <div className="overflow-x-auto my-6">
              <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
                <thead className="bg-gray-50 dark:bg-gray-800">
                  <tr>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Category
                    </th>
                    <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                      Collected
                    </th>
                  </tr>
                </thead>
                <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-700">
                  <tr>
                    <td className="px-4 py-3">
                      A. Identifiers (name, postal address, phone, email, IP,
                      account name)
                    </td>
                    <td className="px-4 py-3">Yes</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">
                      B. Personal information per the California Customer
                      Records statute (name, contact information, address)
                    </td>
                    <td className="px-4 py-3">Yes</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">
                      C. Protected classification characteristics (date of
                      birth, age)
                    </td>
                    <td className="px-4 py-3">Yes</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">
                      D. Commercial information (transactions, purchase history,
                      payment records)
                    </td>
                    <td className="px-4 py-3">Yes</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">E. Biometric information</td>
                    <td className="px-4 py-3">No</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">
                      F. Internet or similar network activity (usage of our
                      Services)
                    </td>
                    <td className="px-4 py-3">Yes</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">
                      G. Geolocation data (imprecise, country-level from IP)
                    </td>
                    <td className="px-4 py-3">Yes</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">
                      H. Audio, electronic, visual information (inspection
                      photos and videos of your items, tied to your request)
                    </td>
                    <td className="px-4 py-3">Yes</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">
                      I. Professional or employment-related information
                    </td>
                    <td className="px-4 py-3">No</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">J. Education information</td>
                    <td className="px-4 py-3">No</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">
                      K. Inferences drawn to create a profile about you
                    </td>
                    <td className="px-4 py-3">No</td>
                  </tr>
                  <tr>
                    <td className="px-4 py-3">
                      L. Sensitive personal information
                    </td>
                    <td className="px-4 py-3">No</td>
                  </tr>
                </tbody>
              </table>
            </div>
            <p className={P}>
              We have <strong>not sold or shared</strong> any personal
              information with third parties for a business or commercial
              purpose in the preceding twelve (12) months. We have disclosed the
              categories marked <strong>Yes</strong> above to the service
              providers listed in Section 5, under written processing terms, for
              the business purposes of delivering the service you ordered.
            </p>
            <p className={P}>
              <strong>Exercising US state rights</strong>: visit
              https://shipin-web.contact-shipin.workers.dev/settings, email
              contact.shipin@gmail.com, or use the contact details in Section
              18. You may designate an authorised agent, who must provide proof
              of valid authority; we may deny a request we cannot verify. We
              verify requests against the information we already hold and may
              ask for more only for verification and security. Under certain
              state laws you may appeal a refusal by emailing
              contact.shipin@gmail.com - we will inform you in writing of the
              action taken and the reasons, and if your appeal is denied you may
              complain to your state attorney general.
            </p>
            <p className={P}>
              <strong>California &ldquo;Shine the Light&rdquo;</strong>
              (Civil Code §1798.83): California residents may request, once a
              year and free of charge, the categories of personal information
              disclosed to third parties for their direct marketing purposes in
              the preceding calendar year. We do not share personal information
              for third-party direct marketing.
            </p>

            <h3 className={H3}>12.4 Rights in India (DPDP Act, 2023)</h3>
            <p className={P}>
              As a Data Principal you have the right to access a summary of your
              data and the processing carried out on it, to correction and
              completion, to erasure, to withdraw consent at any time (Settings
              - consent toggles, with every change logged), to nominate another
              individual to exercise your rights if you cannot, and to register
              a grievance: use the support feature or email
              contact.shipin@gmail.com - we will acknowledge and act on your
              grievance as the Act requires. We do not process your data for
              behavioural advertising, and children&apos;s data is handled only
              as described in Section 13.
            </p>
          </section>

          <section id="minors" className="mb-12">
            <h2 className={H2}>13. Minors and Parental Consent</h2>
            <p className={P}>
              ShipIN is not intended for users under the age of 18 (or the
              equivalent age under your jurisdiction&apos;s law). Where our
              age-verification flow identifies a user as a minor, we do not
              process their data until{" "}
              <strong>verifiable parental consent</strong> is given - our flow
              records the consent method (an emailed parental code, a digital
              signature completed with our support team, or the identity
              verification methods it advertises), timestamps it, and stores the
              parent&apos;s consent record before any processing continues.
            </p>
            <p className={P}>
              We do not knowingly collect data from children, do not conduct
              behavioural advertising or targeted advertising at children or
              anyone else, and do not process children&apos;s data in any way
              that could be detrimental to their well-being. If we learn that we
              hold a child&apos;s data without the required parental consent, we
              will deactivate the account and delete the data promptly. If you
              believe a child&apos;s data has reached us, contact
              contact.shipin@gmail.com. (For users in the United States: we do
              not direct the Services to children under 13 and do not knowingly
              collect their data, consistent with COPPA.)
            </p>
          </section>

          <section id="marketing" className="mb-12">
            <h2 className={H2}>14. Marketing and Consent</h2>
            <p className={P}>
              We do not run marketing or promotional email. Every message you
              receive is transactional: a quote, a payment receipt, a shipping
              update, a support reply, or a security notice. That is why there
              is no newsletter toggle in Settings - there is no newsletter.
            </p>
            <ul className={LI}>
              <li>
                <strong>Email</strong> is on by default because it carries order
                status. Every message has a one-click unsubscribe link and{" "}
                <code>List-Unsubscribe</code> headers; unsubscribing switches
                the channel off until you turn it back on in Settings.
              </li>
              <li>
                <strong>WhatsApp</strong> updates are never on by default. They
                require an explicit opt-in, which is stored with a consent
                timestamp, and can be withdrawn at any time.
              </li>
              <li>
                We do not send marketing or promotional SMS. Where multi-factor
                authentication by SMS is enabled, verification codes are sent
                through Google&apos;s identity service to users who enrolled
                that factor.
              </li>
              <li>
                If we ever introduce marketing email, it will be opt-in only and
                kept separate from transactional mail.
              </li>
            </ul>
          </section>

          <section id="dnt-gpc" className="mb-12">
            <h2 className={H2}>15. Do-Not-Track and Global Privacy Control</h2>
            <p className={P}>
              Most browsers offer a Do-Not-Track (&ldquo;DNT&rdquo;) setting,
              and some offer the Global Privacy Control (&ldquo;GPC&rdquo;)
              signal. There is no uniform technology standard for DNT, and we do
              not respond to DNT browser signals.
            </p>
            <p className={P}>
              GPC is a &ldquo;do not sell or share&rdquo; signal. We do not sell
              or share personal information as those laws define it, and we do
              not run the advertising or cross-context tracking GPC exists to
              stop - so there is nothing for a GPC signal to opt out of, and no
              processing of it is required. If we ever begin a practice that GPC
              governs, we will honour the signal and update this section.
            </p>
          </section>

          <section id="breach" className="mb-12">
            <h2 className={H2}>16. Personal Data Breaches</h2>
            <p className={P}>
              Suspected incidents are logged in an internal breach register with
              a severity, an owner and a timeline. Where a breach is likely to
              put your rights and freedoms at risk, we notify you without undue
              delay with what happened, what data was involved and what you
              should do - and, where the GDPR applies, we notify the competent
              supervisory authority within 72 hours of becoming aware of it.
            </p>
            <p className={P}>
              To report a suspected vulnerability or incident, email
              contact.shipin@gmail.com.
            </p>
          </section>

          <section id="changes" className="mb-12">
            <h2 className={H2}>17. Changes to This Policy</h2>
            <p className={P}>
              We may update this Privacy Policy from time to time. The updated
              version will be indicated by an updated date at the top. If we
              make material changes, we may notify you by prominently posting a
              notice or by directly sending you a notification. Continued use of
              the Services after changes take effect constitutes acceptance
              where that is how the law allows it; where your consent is
              required for a change, we will ask for it.
            </p>
          </section>

          <section id="contact" className="mb-12">
            <h2 className={H2}>18. Contact</h2>
            <p className={P}>
              For privacy-related questions, data access requests, grievances,
              or to report a concern, use the support feature in your account
              dashboard (https://shipin-web.contact-shipin.workers.dev/support)
              or email us at{" "}
              <a
                href="mailto:contact.shipin@gmail.com"
                className="text-orange-700 underline underline-offset-2 decoration-orange-700/50 hover:decoration-orange-700 dark:text-orange-300 dark:decoration-orange-300/50 dark:hover:decoration-orange-300"
              >
                contact.shipin@gmail.com
              </a>
              .
            </p>
            <address className="not-italic text-gray-700 dark:text-gray-300 leading-relaxed">
              <strong>ShipIN</strong>
              <br />
              Visakhapatnam, Andhra Pradesh
              <br />
              India
              <br />
              Phone: +91 9356609154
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
            <Link
              href="/"
              className="text-orange-700 underline underline-offset-2 decoration-orange-700/50 hover:decoration-orange-700 dark:text-orange-300 dark:decoration-orange-300/50 dark:hover:decoration-orange-300"
            >
              Home
            </Link>
            <Link
              href="/track"
              className="text-orange-700 underline underline-offset-2 decoration-orange-700/50 hover:decoration-orange-700 dark:text-orange-300 dark:decoration-orange-300/50 dark:hover:decoration-orange-300"
            >
              Track a shipment
            </Link>
            <Link
              href="/terms"
              className="text-orange-700 underline underline-offset-2 decoration-orange-700/50 hover:decoration-orange-700 dark:text-orange-300 dark:decoration-orange-300/50 dark:hover:decoration-orange-300"
            >
              Terms of Service
            </Link>
            <Link
              href="/refund-policy"
              className="text-orange-700 underline underline-offset-2 decoration-orange-700/50 hover:decoration-orange-700 dark:text-orange-300 dark:decoration-orange-300/50 dark:hover:decoration-orange-300"
            >
              Refund Policy
            </Link>
            <Link
              href="/cookie-policy"
              className="text-orange-700 underline underline-offset-2 decoration-orange-700/50 hover:decoration-orange-700 dark:text-orange-300 dark:decoration-orange-300/50 dark:hover:decoration-orange-300"
            >
              Cookie Policy
            </Link>
            <Link
              href="/licences"
              className="text-orange-700 underline underline-offset-2 decoration-orange-700/50 hover:decoration-orange-700 dark:text-orange-300 dark:decoration-orange-300/50 dark:hover:decoration-orange-300"
            >
              Licences
            </Link>
          </nav>
          <p className="text-gray-600 dark:text-gray-400">
            Questions?{" "}
            <Link
              href="/support"
              className="text-orange-700 underline underline-offset-2 decoration-orange-700/50 hover:decoration-orange-700 dark:text-orange-300 dark:decoration-orange-300/50 dark:hover:decoration-orange-300"
            >
              Contact Support
            </Link>
          </p>
        </div>
      </footer>
    </main>
  );
}
