import type { Metadata } from "next";
import { INDEX_ROBOTS, canonicalUrl } from "@/config/seo";
import JsonLd from "@/components/seo/JsonLd";
import LegalDocument from "@/components/legal/LegalDocument";
import { breadcrumbSchema, webPageSchema } from "@/lib/seo/structuredData";

export const metadata: Metadata = {
  alternates: { canonical: canonicalUrl("/cookie-policy") },
  robots: INDEX_ROBOTS,
  title: "Cookie Policy",
  description:
    "Every cookie and browser storage key ShipIN sets, which services receive data, and how to change your choice.",
};

export default function CookiePolicyPage() {
  return (
    <>
      <JsonLd
        data={[
          webPageSchema({
            path: "/cookie-policy",
            name: "Cookie Policy",
            description:
              "The cookies and browser storage ShipIN uses, the processors behind them, and how to withdraw consent.",
          }),
          breadcrumbSchema([
            { name: "Home", path: "/" },
            { name: "Cookie Policy", path: "/cookie-policy" },
          ]),
        ]}
      />
      <LegalDocument title="Cookie Policy" updated="8 December 2026">
        <section id="summary" className="mb-12">
          <h2>1. In short</h2>
          <p>
            ShipIN sets <strong>no advertising or tracking cookies</strong>.
            Your signed-in session is kept by your sign-in provider (Firebase
            Authentication) in your browser&apos;s storage and cleared when you
            sign out. Its API calls authenticate with tokens in headers. Admin
            pages additionally set one first-party, HttpOnly session cookie (
            <code>shipin_page_session</code>) so the admin area stays signed in
            until it expires or you sign out. The analytics we use are
            cookieless.
          </p>
        </section>

        <section id="what-is-a-cookie" className="mb-12">
          <h2>2. What cookies and local storage are</h2>
          <p>
            A cookie is a small text file a site stores in your browser. Local
            storage and IndexedDB are similar, larger stores that stay on your
            device. This policy covers all three, because the privacy impact -
            and your control over it - is the same.
          </p>
        </section>

        <section id="other-trackers" className="mb-12">
          <h2>3. Web beacons and other tracking technologies</h2>
          <p>
            We use none. There are no tracking pixels or clear gifs on the site,
            and the emails we send contain no open-tracking images - a received
            email tells us nothing beyond what the mail server logs already
            record. If we ever add a technology that tracks visitors, this
            policy will describe it here first.
          </p>
        </section>

        <section id="cookies-we-set" className="mb-12">
          <h2>4. Cookies and storage ShipIN sets</h2>
          <div className="overflow-x-auto my-6">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
              <thead className="bg-gray-50 dark:bg-gray-800">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                    Name
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                    Type
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                    Purpose / lifetime
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-700">
                <tr>
                  <td className="px-4 py-3">Firebase Auth (IndexedDB)</td>
                  <td className="px-4 py-3">Strictly necessary storage</td>
                  <td className="px-4 py-3">
                    Your signed-in session token, so you stay signed in between
                    pages. Cleared when you sign out.
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3">
                    <code>shipin_request_draft</code>
                  </td>
                  <td className="px-4 py-3">Convenience (local storage)</td>
                  <td className="px-4 py-3">
                    Your in-progress purchase request on the new-request page,
                    so a refresh or an accidental tab close does not lose it.
                    Never sent to a server; cleared when you submit the request
                    or discard the draft.
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3">
                    <code>cookie-consent</code>
                  </td>
                  <td className="px-4 py-3">Preference (local storage)</td>
                  <td className="px-4 py-3">
                    Your answer in the consent banner, with the date and policy
                    version. Never sent to a server.
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3">
                    <code>theme</code>
                  </td>
                  <td className="px-4 py-3">Preference (local storage)</td>
                  <td className="px-4 py-3">Light or dark appearance.</td>
                </tr>
                <tr>
                  <td className="px-4 py-3">
                    <code>shipin_locale</code>
                  </td>
                  <td className="px-4 py-3">Preference (cookie, HttpOnly)</td>
                  <td className="px-4 py-3">
                    Your chosen language, English or Hindi. Set only when you
                    press a language button on a page that is translated; kept
                    for one year. Read by our own server to pick the page
                    language and sent nowhere else.
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3">
                    <code>shipin_page_session</code>
                  </td>
                  <td className="px-4 py-3">
                    Strictly necessary storage (cookie, HttpOnly)
                  </td>
                  <td className="px-4 py-3">
                    The admin-area sign-in session: it proves to our server that
                    an administrator already verified with multi-factor
                    authentication, so protected pages render. SameSite=Strict,
                    never readable by JavaScript, expires after one hour or on
                    sign-out.
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section id="analytics" className="mb-12">
          <h2>5. Analytics and error reporting</h2>
          <p>
            We do not use a third-party analytics product, so there is no
            page-view or performance tracker on this site and nothing here
            builds a cross-site profile. What exists is our error-monitoring
            provider (Sentry) and the hosting platform&apos;s aggregate request
            logs, both described below.
          </p>
          <p>
            Because none of these use cookies or track you across other sites,
            they are not consent-gated. We still tell you they exist - the
            banner is transparency, not a permission wall in front of content.
          </p>
        </section>

        <section id="processors" className="mb-12">
          <h2>6. Services that receive your data</h2>
          <div className="overflow-x-auto my-6">
            <table className="min-w-full divide-y divide-gray-200 dark:divide-gray-700">
              <thead className="bg-gray-50 dark:bg-gray-800">
                <tr>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                    Service
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                    Role
                  </th>
                  <th className="px-4 py-3 text-left text-xs font-medium text-gray-500 dark:text-gray-300 uppercase tracking-wider">
                    Data
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white dark:bg-gray-900 divide-y divide-gray-200 dark:divide-gray-700">
                <tr>
                  <td className="px-4 py-3">Google Firebase</td>
                  <td className="px-4 py-3">Database and sign-in</td>
                  <td className="px-4 py-3">
                    Account, request and address records
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3">PayPal</td>
                  <td className="px-4 py-3">Payments</td>
                  <td className="px-4 py-3">
                    Order amount, email, transaction IDs
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3">Cloudflare R2</td>
                  <td className="px-4 py-3">File storage</td>
                  <td className="px-4 py-3">
                    Inspection photos, packing photos
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3">Resend / Gmail SMTP</td>
                  <td className="px-4 py-3">Email delivery</td>
                  <td className="px-4 py-3">
                    Your email address, message content
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3">Upstash</td>
                  <td className="px-4 py-3">
                    Rate limiting and security counters
                  </td>
                  <td className="px-4 py-3">
                    IP address and request identifiers; no account content
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3">WhatsApp Business API (Meta)</td>
                  <td className="px-4 py-3">Opt-in status updates</td>
                  <td className="px-4 py-3">Phone number, message content</td>
                </tr>
                <tr>
                  <td className="px-4 py-3">Sentry</td>
                  <td className="px-4 py-3">Error monitoring</td>
                  <td className="px-4 py-3">
                    Error stack traces and technical request context (URL,
                    route, browser). Request bodies, cookies and auth headers
                    are redacted and never sent. Session replays are masked
                    (text and inputs hidden) and network payload capture is
                    disabled
                  </td>
                </tr>
                <tr>
                  <td className="px-4 py-3">Carrier services</td>
                  <td className="px-4 py-3">Shipping labels and delivery</td>
                  <td className="px-4 py-3">Recipient name, address, phone</td>
                </tr>
              </tbody>
            </table>
          </div>
        </section>

        <section id="choices" className="mb-12">
          <h2>7. Your choices</h2>
          <ul className="list-disc list-inside space-y-2">
            <li>
              The consent banner records your choice on this device. Click{" "}
              <strong>Cookie settings</strong> in the footer to change it.
            </li>
            <li>
              Blocking browser storage does not stop the site working; signing
              out clears the session token as well.
            </li>
            <li>
              Your browser can delete these stores at any time. Signing out
              removes the session token as well.
            </li>
          </ul>
        </section>

        <section id="contact" className="mb-12">
          <h2>8. Contact</h2>
          <p>
            Questions about this policy:{" "}
            <a
              href="mailto:contact.shipin@gmail.com"
              className="text-orange-700 underline underline-offset-2 decoration-orange-700/50 hover:decoration-orange-700 dark:text-orange-300 dark:decoration-orange-300/50 dark:hover:decoration-orange-300"
            >
              contact.shipin@gmail.com
            </a>{" "}
            or by post to ShipIN, Visakhapatnam, Andhra Pradesh, India (phone:
            +91 9356609154). See also our{" "}
            <a
              href="/privacy-policy"
              className="text-orange-700 underline underline-offset-2 decoration-orange-700/50 hover:decoration-orange-700 dark:text-orange-300 dark:decoration-orange-300/50 dark:hover:decoration-orange-300"
            >
              Privacy Policy
            </a>
            .
          </p>
        </section>
      </LegalDocument>
    </>
  );
}
