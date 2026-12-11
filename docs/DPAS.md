# Data processing agreements — operator checklist

Status of the data-processing terms for every subprocessor in
`/subprocessors`, and the exact action each one needs from the account
owner. Facts checked 2026-12-03 against the vendors' published pages;
re-verify when a contract renews or a vendor is added.

The public list lives at `/subprocessors` (page: `apps/web/src/app/subprocessors`).
Adding a subprocessor in code without adding a row there and to the privacy
policy's sharing table is a disclosure gap — the three move together.

## Summary

| Vendor | Relationship | DPA status | Action needed |
|---|---|---|---|
| Vercel | Processor (rollback host, being removed) | DPA published, **plan-gated** | Gone when the project is deleted (ADR 0014) |
| Google (Firebase/GCP) | Processor (auth, DB, App Check, SMTP) | **Incorporated** into GCP terms | None — applies by use |
| PayPal | **Independent controller** | N/A — own privacy policy governs | None |
| Meta (WhatsApp) | Independent controller | Own solution terms | None |
| Cloudflare | Processor (hosting, edge, R2 storage) | DPA part of self-serve agreement | Verify in dashboard; it now covers the app host too |
| Sentry | Processor (errors, replay) | DPA effective on **electronic acceptance** | **Done (2026-12-03)** |
| Upstash | Processor (rate limiting) | **No published DPA found** | Optional: request one |

## Per-vendor detail

### Vercel — hosting, edge, analytics

- DPA: <https://vercel.com/legal/dpa> (checked 2026-12-03).
- **Applies to Enterprise and Pro plans** and forms part of the Enterprise
  Terms. On the Hobby (free) plan the DPA does not formally attach.
- Binding when the customer enters the agreement; SCCs are deemed signed by
  entering it.
- Subprocessor changes: list updated at security.vercel.com; change notices
  only reach subscribers who email privacy@vercel.com.
- **Action:** leaving rather than upgrading. Production moved to Cloudflare
  Workers (ADR 0014), whose self-serve DPA covers hosting. Vercel stays only
  as the rollback host for the cutover week; when the project is deleted this
  row and the Vercel entry on `/subprocessors` come out together.

### Google — Firebase Authentication, Firestore, App Check, Gmail SMTP relay

- Firebase Data Processing and Security Terms:
  <https://firebase.google.com/terms/data-processing-terms>
- Firestore, Authentication and App Check are governed by the **Google Cloud
  Platform Terms of Service**, whose **Cloud Data Processing Addendum**
  (<https://cloud.google.com/terms/data-processing-addendum>) is incorporated
  into the agreement — it applies by using the services; no separate
  acceptance step exists or is needed.
- Google publishes ISO 27001 and SOC 1/2/3 attestations for these services.
- **Action:** none. Re-check if a Firebase service is added whose terms are
  not the GCP ones (the Firebase terms page carries the per-service table).

### PayPal — payments

- PayPal processes payment data as an **independent controller** under its
  own privacy policy; there is no processor DPA between merchant and PayPal
  for the payment itself.
- **Action:** none beyond the disclosure already in the privacy policy and
  subprocessor page.

### Meta — WhatsApp Business API

- Meta acts under the WhatsApp Business Solution Terms; the business is
  responsible for obtaining opt-in (done — per-channel notification
  preferences).
- **Action:** none. Keep the opt-in per channel; no marketing use exists.

### Cloudflare — R2 object storage

- DPA v6.4: <https://www.cloudflare.com/cloudflare-customer-dpa/> — forms
  part of the Self-Serve Subscription Agreement and is effective from when
  the customer agreed to it.
- **Action:** one-time — open the Cloudflare dashboard and confirm the DPA
  acceptance state for the account (Cloudflare surfaces DPA acceptance in
  the account's legal settings for self-serve plans).

### Sentry — error monitoring, session replay

- DPA 5.1.0: <https://sentry.io/legal/dpa> — "effective as of the date
  electronically agreed and accepted".
- Sentry publishes its subprocessor list with an RSS change feed:
  <https://sentry.io/legal/subprocessors>
- **Status: ACCEPTED (2026-12-03)** — accepted in Organization Settings →
  Legal & Compliance by the org owner; the audit log records who and when.
  The Article 28 contract with Sentry is in force. Sentry's subprocessor
  list (<https://sentry.io/legal/subprocessors>) carries an RSS change feed
  worth following.
- Note: Sentry's own subprocessors include AI/ML providers (Anthropic,
  OpenAI) for its AI features. ShipIN does not enable Sentry AI features
  (Seer analysis exists — confirm its data handling is acceptable or leave
  it disabled if the customer data in replays makes that preferable).

### Upstash — Redis rate limiting

- No published DPA was found when checked (2026-12-03); the Terms of Service
  govern. Only hashed, short-lived rate-limit counters (keyed by IP) touch
  Upstash — no message content or profile data.
- **Action:** optional. If a customer or audit demands a DPA, email
  Upstash support to request one, or accept the gap in writing given the
  minimal data involved.

## Rotation and review

- Re-verify this page's facts when: a subprocessor is added, a contract
  renews, or at the annual OPERATIONS review — whichever comes first.
- The launch-day credential rotation (OPERATIONS §11) is separate from and
  does not affect these agreements.
