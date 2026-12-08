# Privacy Policy

**Last updated:** 8 December 2026
**Effective date:** 8 December 2026

## 1. Overview

ShipIN ("we", "our", "us") is an India-based cross-border proxy-buying and
international package-forwarding platform, registered in Visakhapatnam, India.
International customers submit product links from Indian online marketplaces,
pay an itemised quote covering the item price, service fee and international
shipping via PayPal, and receive photo and video warehouse inspection of their
items before consolidated global dispatch through carriers serving the United
Kingdom, European Union, United Arab Emirates, Singapore, the United States and
Canada.

This Privacy Policy describes what personal information we collect, how we use
it, how we share it, how long we keep it, and the choices you have regarding
your data. Questions? Reading this policy will help you understand your privacy
rights and choices. If you do not agree with our policies and practices, please
do not use our Services.

**A note on consent and enforcement.** Two of the retention periods below are
enforced by an automated daily job, your consent choices are recorded as
timestamped log entries with the policy version you accepted, and your rights
are exercisable self-service in your account. Where this document makes a
promise, there is code behind it.

## 2. Information We Collect

### 2.1 Information you provide

When you sign in (with Google or email/password) and use the Services, we
collect and store:

- **Account information**: display name (initially derived from your email
  address), email address, phone number (optional), profile photo (from Google,
  if you use Google sign-in), and - where our age-verification flow requires it
  - your **date of birth**.
- **Shipping and purchase information**: shipping addresses (recipient name,
  address lines, phone, postal code, country); item details for each purchase
  (product name, quantity, product URL, unit price); order numbers and carrier
  tracking numbers.
- **Payment records**: PayPal order and capture identifiers, amounts, currency.
- **Support communications**: messages you send through our support system.
- **Authentication security**: multi-factor authentication configuration
  (TOTP secrets and backup codes, stored hashed) if you enable it. The
  authenticator app is the standard second factor; administrators may
  additionally enrol a phone factor, whose verification codes are sent by
  Google's identity service.
- **Consent records**: which policy versions you accepted, which optional
  processing (such as WhatsApp updates) you consented to, and when - recorded
  with your IP address and user agent, so your choices are provable.

### 2.2 Payment information

Payments are processed entirely by **PayPal**. We never collect or store card
numbers or bank details - no card data exists on our servers. When you pay, you
interact with PayPal (which acts as an independent controller of your payment
data under its own privacy policy), and our system receives only the
transaction result and the identifiers needed to mark your request as paid,
issue refunds and reconcile payments. Wallet credits and refunds are managed as
internal store credit.

### 2.3 Information collected automatically

Some information - such as your IP address and browser characteristics - is
collected automatically when you visit the Services:

- **Log and usage data**: request logs (IP address, browser type, timestamps,
  pages viewed), rate-limit counters keyed by IP address, error and security
  logs, and Content-Security-Policy violation reports.
- **Location data**: country-level location derived from your IP address by
  our analytics provider. We do not use GPS or collect precise geolocation.
- **Aggregated analytics**: page views, device type and performance metrics,
  collected in aggregate.

### 2.4 Google API

Our use of information received from Google APIs will adhere to the Google API
Services User Data Policy, including the Limited Use requirements.

## 3. How We Process Your Information

We process your personal information to provide, improve and administer the
Services, to communicate with you, for security and fraud prevention, and to
comply with law. Specifically:

- **Account creation, authentication and account management** - so you can
  create and log in to your account and keep it in working order.
- **Delivering the service** - receiving your purchases, inspecting them,
  packing and forwarding them, and keeping you informed with quotes, order
  status and shipping updates.
- **Fulfilling and managing orders** - creating and reconciling PayPal orders,
  settling payments, issuing refunds and managing wallet credits.
- **Responding to inquiries** - support tickets and messages.
- **Sending administrative information** - transactional email (receipts,
  policy changes) and opt-in WhatsApp order updates.
- **Protecting the Services** - rate limiting, error tracking, audit records,
  App Check bot protection and multi-factor authentication.
- **Identifying usage trends** - aggregated, to understand and improve the
  service.
- **Vital interests** - where necessary to protect someone's life or safety.

We do **not** use your data to train AI or machine-learning models, we do not
sell it, and we do not make automated decisions that produce legal or similarly
significant effects about you.

## 4. Legal Bases for Processing

Where data protection law requires a legal basis - the GDPR in the EEA and UK,
and India's Digital Personal Data Protection Act, 2023 - this is what we rely
on for each purpose.

| Purpose                                                                 | Legal basis                                     | Why                                                                                                   |
| ----------------------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| Account and sign-in                                                     | Contract - Art. 6(1)(b)                         | There is no service without an account.                                                               |
| Buying, inspecting, shipping                                            | Contract - Art. 6(1)(b)                         | Includes sharing the delivery address with the carrier.                                               |
| Payments, refunds, invoices                                             | Contract + legal obligation - Art. 6(1)(b), (c) | Tax and accounting law requires the records.                                                          |
| Fraud prevention, rate limiting, security logs                          | Legitimate interests - Art. 6(1)(f)             | Keeping the platform and payments safe for everyone.                                                  |
| Order and status email                                                  | Contract - Art. 6(1)(b)                         | You can turn the channel off from any email.                                                          |
| WhatsApp status updates                                                 | Consent - Art. 6(1)(a)                          | Opt-in only, timestamped, revocable in Settings.                                                      |
| Error monitoring, aggregate analytics and privacy-masked session replay | Legitimate interests - Art. 6(1)(f)             | Cookieless and aggregated; no advertising profile. Replays carry no readable content (see Analytics). |

Under India's DPDP Act, we process your personal data on the basis of your
consent (given when you accept this policy and, separately, when you opt into
WhatsApp updates) and for the legitimate uses the Act permits - fulfilling
your orders, keeping records the law requires, and protecting the service and
its users. You can withdraw consent at any time in Settings; withdrawal does
not affect processing that was lawful before it.

If you are located in Canada: we process your information with your express
consent where required, or where your consent can reasonably be inferred, and
in the exceptional circumstances Canadian law permits (fraud detection,
legal compliance, and the others listed in PIPEDA).

## 5. When and With Whom We Share Your Information

We do **not** sell your personal data, and we do not share it for advertising.
We share it only with the service providers below - the same list published,
with more detail, on our [Subprocessors page](/subprocessors) - and in the
situations described afterwards.

| Recipient                              | Purpose                                            | Data shared                                                                                                             |
| -------------------------------------- | -------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| **Google** (Firebase and Google Cloud) | Accounts, database, bot protection, email relay    | Auth credentials and profile data, your requests and their state, App Check signals, transactional email via Gmail SMTP |
| **PayPal**                             | Payment processing (independent controller)        | Order IDs, amounts, the email you use to pay                                                                            |
| **Meta** (WhatsApp Business API)       | Order status updates (opt-in only)                 | Phone number, message content                                                                                           |
| **Cloudflare, Inc.**                   | Object storage (R2) and backups                    | Inspection photos and videos, shipment documents, nightly Firestore snapshots                                           |
| **Vercel**                             | Hosting and analytics                              | Pages requested, request metadata (IP, user agent), aggregated analytics                                                |
| **Sentry**                             | Error monitoring and privacy-masked session replay | Technical error data (message, stack trace, page URL, browser type); text, form inputs and media are masked or blocked  |
| **Upstash Inc.**                       | Rate limiting and login-abuse protection           | Short-lived, hashed rate-limit counters keyed by IP address                                                             |
| **Delivery carriers**                  | Shipping labels and delivery                       | Recipient name, address, phone - what the parcel must carry to reach you                                                |

Each provider is engaged under the data processing terms it publishes for its
service (see the Subprocessors page for the governing terms of each). PayPal
processes payment data as an independent controller under its own privacy
policy, not as a subprocessor acting on our instructions.

We may also disclose your personal information where the law requires or
permits it - to comply with a subpoena, court order or regulatory request, to
exercise or defend legal rights, or as evidence in litigation - and in a
**business transfer**: in connection with, or during negotiations of, any
merger, sale of company assets, financing or acquisition of all or a portion
of our business, in which case we will require the recipient to honour this
policy or notify you before your information becomes subject to a different
one.

## 6. Cookies and Tracking Technologies

We use **no cookies for tracking, advertising or analytics**. The only cookie
we set is an essential **multi-factor authentication session cookie**
(`shipin_admin_mfa`), issued only after an administrator completes a
security-check challenge. It is set with `HttpOnly`, `Secure` and
`SameSite=Strict` flags and expires after 12 hours. All other requests are
authenticated with a bearer token in the request header, never with an ambient
cookie.

The site shows a small consent banner - not because anything needs
permission, since the only cookies are strictly necessary ones, but so the
use of analytics is disclosed and your answer is recorded. Both answers carry
equal weight, the choice is versioned so a changed disclosure asks again, and
"Cookie settings" in the footer reopens it. Our analytics (Section 8) are
cookieless. If we ever introduce cookie-based analytics or advertising, a
granular consent mechanism will come first.

## 7. Social Logins

Our Services offer one third-party login: **Google sign-in** ("Continue with
Google"). If you choose it, we receive your Google account's name, email
address and profile picture - no friends lists, no contacts, no social graph.
We use that information to create and identify your account, for the purposes
described in this policy and nothing else.

We do not control how Google handles your information on its own platform; we
recommend reviewing Google's privacy notice and your Google account's privacy
preferences. Our use of information received from Google APIs adheres to the
Google API Services User Data Policy, including the Limited Use requirements.

## 8. Analytics and Session Replay

We use **Vercel Analytics** and **Vercel Speed Insights** to understand how
our service is used. These services collect anonymous, aggregated data such as
page views, device type, country (derived from IP), and performance metrics.
No personally identifiable information is shared with these services, and we
do not export or independently store what they collect.

**Session replay.** To diagnose and fix errors, we use the session-replay
feature of our error-monitoring provider (Sentry). A replay is a screen-like
reconstruction of a page as you use it - its layout and structure, and your
interactions with it, such as clicks, scrolls and page changes. It does not
capture your content: all text, form inputs and media are masked or blocked
before anything is recorded, and the data your browser exchanges with our
servers is not recorded. A session in which an error occurs is always
recorded; other sessions may be recorded from time to time for quality checks.
Replays are stored by Sentry under its standard retention period and used only
to reproduce and fix errors.

## 9. Data Retention

| Record                               | Kept for                                                   |
| ------------------------------------ | ---------------------------------------------------------- |
| Profile and addresses                | Until you delete your account, then anonymised immediately |
| Orders, invoices and payment records | 8 years (tax and accounting law)                           |
| Inspection and packing photos        | 24 months after delivery                                   |
| Support conversations                | 24 months after the ticket closes                          |
| Error and security logs              | 90 days                                                    |
| PayPal webhook idempotency markers   | 30 days                                                    |
| Backups                              | Nightly snapshot to Cloudflare R2, kept for 30 days        |

We retain your personal data for as long as your account is active and as
needed to fulfil your orders. Order and payment records are retained for legal
and tax compliance purposes. You may request deletion of your account data at
any time (see Section 12).

Three of these periods are enforced by an automated daily job rather than left
to routine cleanup: inspection photos are deleted from storage once their
24-month post-delivery window closes, a support ticket is deleted with its
messages once it has been resolved for two years, and PayPal webhook markers
are deleted once they are older than thirty days. The job deliberately does
not touch orders, invoices or payment records, which the eight-year legal
period requires us to keep. Log and backup retention beyond what is listed
here is configured at the providers listed in Section 5.

## 10. Data Security

We take reasonable precautions to protect your data:

- All data is stored in **Firebase Firestore** with **row-level security rules**
  that restrict access to your own records
- **Server-side authentication** via Firebase ID tokens (verified, not trusted)
- **Email verification** is required before accessing your account
- **Multi-factor authentication** is enforced for administrative access
- **Rate limiting** prevents abuse, with bot protection via App Check
- **Content Security Policy** (CSP) blocks cross-site scripting
- **No secrets are stored in logs**
- Payment data is processed by PayPal using their PCI-compliant infrastructure

No electronic transmission or storage technology can be guaranteed 100%
secure, so we cannot promise that unauthorised third parties will never defeat
our security - but we design so that the data we hold is the least that the
service can run on, and what we hold is protected as described above.

## 11. International Data Transfers

ShipIN is established in India and processes data there, on Google Cloud
(Firestore) infrastructure. PayPal, Google, Meta, Cloudflare, Vercel, Sentry
and Upstash process payment, email, storage, hosting and monitoring data in
their own regions under their own terms (see the Subprocessors page for each
provider's data location and governing terms). If you are in the EEA or the UK
and need the transfer mechanism that applies to your order, and the contact
details of any representative appointed for your jurisdiction, ask us in
writing before you order and we will confirm what is in place.

## 12. Your Rights

Depending on where you live - the EEA, the United Kingdom, Switzerland,
Canada, the United States states listed in Section 12.3, or India - you have
rights over your personal information. **The easiest way to exercise them is
self-service, at https://shipin-psi.vercel.app/settings**, where you can view
and download your data, edit your profile and addresses, change your consent
toggles and notification channels, and delete your account and data. You can
also email us at contact.shipin@gmail.com or use the
[support feature](https://shipin-psi.vercel.app/support) in your account.

### 12.1 Rights in the EEA, the United Kingdom and Switzerland

You have the right to (i) access and obtain a copy of your personal
information, (ii) request rectification or erasure, (iii) restrict processing,
(iv) data portability, (v) object to processing, and (vi) not to be subject to
solely automated decision-making that produces legal or similarly significant
effects - we make none. Where we rely on consent, you can withdraw it at any
time; withdrawal does not affect the lawfulness of processing before it.

If you are located in the UK and are unhappy with how we have handled your
personal information, you can complain directly to us (we will acknowledge
within 30 days, investigate without undue delay and keep you informed of the
outcome), and you may refer the complaint to the Information Commissioner's
Office (ico.org.uk/make-a-complaint, helpline 0303 123 1113, ICO, Wycliffe
House, Water Lane, Wilmslow, Cheshire SK9 5AF). If you are in the EEA, you may
complain to your Member State data protection authority; in Switzerland, to
the Federal Data Protection and Information Commissioner.

### 12.2 Rights in Canada

Under PIPEDA you may access your personal information, challenge its accuracy,
and withdraw consent subject to legal and contractual restrictions. Quebec's
Law 25 grants equivalent rights, including privacy settings that apply by
default.

### 12.3 Rights of United States residents

If you are a resident of California, Colorado, Connecticut, Delaware, Florida,
Indiana, Iowa, Kentucky, Maryland, Minnesota, Montana, Nebraska, New Hampshire,
New Jersey, Oregon, Rhode Island, Tennessee, Texas, Utah or Virginia, you may
have the right to know, access, correct, delete, and obtain a copy of your
personal information, to non-discrimination for exercising your rights, and -
because we do not sell or share personal information and do not process
sensitive data or profile you - no targeted-advertising or sale opt-out is
required here; if that ever changes, the opt-out mechanism will come with it.

**Categories of personal information collected in the last 12 months**
(California Civil Code §1798.140 categories):

| Category                                                                                                    | Collected |
| ----------------------------------------------------------------------------------------------------------- | --------- |
| A. Identifiers (name, postal address, phone, email, IP, account name)                                       | **Yes**   |
| B. Personal information per the California Customer Records statute (name, contact information, address)    | **Yes**   |
| C. Protected classification characteristics (date of birth, age)                                            | **Yes**   |
| D. Commercial information (transactions, purchase history, payment records)                                 | **Yes**   |
| E. Biometric information                                                                                    | No        |
| F. Internet or similar network activity (usage of our Services)                                             | **Yes**   |
| G. Geolocation data (imprecise, country-level from IP)                                                      | **Yes**   |
| H. Audio, electronic, visual information (inspection photos and videos of your items, tied to your request) | **Yes**   |
| I. Professional or employment-related information                                                           | No        |
| J. Education information                                                                                    | No        |
| K. Inferences drawn to create a profile about you                                                           | No        |
| L. Sensitive personal information                                                                           | No        |

We have **not sold or shared** any personal information with third parties for
a business or commercial purpose in the preceding twelve (12) months. We have
disclosed the categories marked **Yes** above to the service providers listed
in Section 5, under written processing terms, for the business purposes of
delivering the service you ordered.

**Exercising US state rights**: visit https://shipin-psi.vercel.app/settings,
email contact.shipin@gmail.com, or use the contact details in Section 18. You
may designate an authorised agent, who must provide proof of valid authority;
we may deny a request we cannot verify. We verify requests against the
information we already hold and may ask for more only for verification and
security. Under certain state laws you may appeal a refusal by emailing
contact.shipin@gmail.com - we will inform you in writing of the action taken
and the reasons, and if your appeal is denied you may complain to your state
attorney general.

**California "Shine the Light"** (Civil Code §1798.83): California residents
may request, once a year and free of charge, the categories of personal
information disclosed to third parties for their direct marketing purposes in
the preceding calendar year. We do not share personal information for
third-party direct marketing.

### 12.4 Rights in India (DPDP Act, 2023)

As a Data Principal you have the right to access a summary of your data and
the processing carried out on it, to correction and completion, to erasure,
to withdraw consent at any time (Settings - consent toggles, with every change
logged), to nominate another individual to exercise your rights if you cannot,
and to register a grievance: use the support feature or email
contact.shipin@gmail.com - we will acknowledge and act on your grievance as
the Act requires. We do not process your data for behavioural advertising, and
children's data is handled only as described in Section 13.

## 13. Minors and Parental Consent

ShipIN is not intended for users under the age of 18 (or the equivalent age
under your jurisdiction's law). Where our age-verification flow identifies a
user as a minor, we do not process their data until **verifiable parental
consent** is given - our flow records the consent method (an emailed parental
code, a digital signature completed with our support team, or the identity
verification methods it advertises), timestamps it, and stores the parent's
consent record before any processing continues.

We do not knowingly collect data from children, do not conduct
behavioural advertising or targeted advertising at children or anyone else,
and do not process children's data in any way that could be detrimental to
their well-being. If we learn that we hold a child's data without the required
parental consent, we will deactivate the account and delete the data
promptly. If you believe a child's data has reached us, contact
contact.shipin@gmail.com. (For users in the United States: we do not
direct the Services to children under 13 and do not knowingly collect their
data, consistent with COPPA.)

## 14. Marketing and Consent

We do not run marketing or promotional email. Every message you receive is
transactional: a quote, a payment receipt, a shipping update, a support reply,
or a security notice. That is why there is no newsletter toggle in Settings -
there is no newsletter.

- **Email** is on by default because it carries order status. Every message
  has a one-click unsubscribe link and `List-Unsubscribe` headers;
  unsubscribing switches the channel off until you turn it back on in
  Settings.
- **WhatsApp** updates are never on by default. They require an explicit
  opt-in, which is stored with a consent timestamp, and can be withdrawn at
  any time.
- We do not send marketing or promotional SMS. Where multi-factor
  authentication by SMS is enabled, verification codes are sent through
  Google's identity service to users who enrolled that factor.
- If we ever introduce marketing email, it will be opt-in only and kept
  separate from transactional mail.

## 15. Do-Not-Track and Global Privacy Control

Most browsers offer a Do-Not-Track ("DNT") setting, and some offer the
Global Privacy Control ("GPC") signal. There is no uniform technology standard
for DNT, and we do not respond to DNT browser signals.

GPC is a "do not sell or share" signal. We do not sell or share personal
information as those laws define it, and we do not run the advertising or
cross-context tracking GPC exists to stop - so there is nothing for a GPC
signal to opt out of, and no processing of it is required. If we ever begin a
practice that GPC governs, we will honour the signal and update this section.

## 16. Personal Data Breaches

Suspected incidents are logged in an internal breach register with a severity,
an owner and a timeline. Where a breach is likely to put your rights and
freedoms at risk, we notify you without undue delay with what happened, what
data was involved and what you should do - and, where the GDPR applies, we
notify the competent supervisory authority within 72 hours of becoming aware
of it.

To report a suspected vulnerability or incident, email
contact.shipin@gmail.com.

## 17. Changes to This Policy

We may update this Privacy Policy from time to time. The updated version will
be indicated by an updated date at the top. If we make material changes, we
may notify you by prominently posting a notice or by directly sending you a
notification. Continued use of the Services after changes take effect
constitutes acceptance where that is how the law allows it; where your consent
is required for a change, we will ask for it.

## 18. Contact

For privacy-related questions, data access requests, grievances, or to report
a concern, use the support feature in your account dashboard
(https://shipin-psi.vercel.app/support) or email us at
[contact.shipin@gmail.com](mailto:contact.shipin@gmail.com).

ShipIN
Visakhapatnam, Andhra Pradesh
India
Phone: +91 9356609154
