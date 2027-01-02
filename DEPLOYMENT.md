## Production Deployment Checklist

> **Operations:** schema migrations, backups/disaster recovery, rollback and
> monitoring are documented in [`docs/OPERATIONS.md`](docs/OPERATIONS.md).

### Cloudflare Workers (production host)

Production runs on Cloudflare Workers (`apps/web/wrangler.jsonc`, built by
`@opennextjs/cloudflare`). `.github/workflows/cloudflare-deploy.yml` builds and
deploys every push to `main`. A manual deploy is `npm run cf:deploy` from
`apps/web` after `wrangler login`.

The deploy workflow needs these repository secrets: `CLOUDFLARE_API_TOKEN`,
`CLOUDFLARE_ACCOUNT_ID`, `PRODUCTION_URL`, and the `NEXT_PUBLIC_*` values in the
table below (the build inlines them).

> **`wrangler deploy` reads `apps/web/.dev.vars`.** In this repo it hands off to
> `opennextjs-cloudflare deploy`, which logs `Using secrets defined in .dev.vars`
> and applies those values to the deployed Worker. That file is local-dev
> scaffolding full of `[TODO: paste real value]` placeholders, so a deploy made
> from a workstation can change production behaviour that has nothing to do with
> the code being shipped — this is how `APP_CHECK_ENFORCEMENT` was flipped to
> `true` on staging and every synthetic checkout started failing App Check with
> `audience-mismatch`. Keep `.dev.vars` in sync with the intended posture, and
> prefer the CI deploy workflow, which has no `.dev.vars`.

### Scheduled jobs (Cloudflare Cron Triggers)

Eight of the ten heartbeat jobs run from `triggers.crons` in
`apps/web/wrangler.jsonc`, executed by Cloudflare against the Worker's
`scheduled` handler. The handler does not contain job logic: it signs a request
with the same `CRON_SECRET` HMAC the cron routes verify and calls the route
(`apps/web/worker.ts` → `src/lib/cronTriggers.ts`), so the heartbeat write and
the auth check stay in exactly one place.

They moved off GitHub Actions schedules because GitHub starves `schedule` on a
low-traffic repository: the "hourly" workflows were delivered every 17-18 hours
and the 15-minute watchdog every 5-6 hours, which kept the heartbeat document in
`/api/health` permanently stale. The workflows remain, with `workflow_dispatch`
only, as the path `scripts/watchdog/cron-watchdog.mjs` uses to re-dispatch a job
whose heartbeat has gone stale.

Two jobs stay on GitHub because they are Node scripts that need credentials a
Worker must not hold: `analyticsDrift` and `firestoreBackup`.

**Five expressions, eight jobs.** The Workers Free plan allows five cron
triggers per account; a sixth fails the deploy with `code: 10072` and Wrangler
leaves the earlier trigger changes in place, so the worker ends up half
scheduled. Jobs of the same cadence therefore share an expression and run in
sequence inside that tick — the three hourly sweeps share `7 * * * *`.
`cronTriggers.test.ts` asserts the limit so the grouping is not quietly undone.
On Workers Paid the limit is 1000 and each job could have its own expression
again; nothing else would change.

**Changing a schedule means editing two files.** The expression lives in
`CRON_TRIGGERS` (`apps/web/src/lib/cronTriggers.ts`) and in
`wrangler.jsonc` `triggers.crons`; `src/lib/cronTriggers.test.ts` fails the build
if the two disagree, or if a heartbeat key in `CRON_JOBS` has no trigger at all.
Cloudflare evaluates these expressions in **UTC**, the same as GitHub's cron, so
times carry over unchanged.

### Required environment variables

Runtime values live in the Worker. Set each one with
`wrangler secret put <NAME> --name shipin-web` from `apps/web`; the table below
is the contract, and `wrangler.jsonc` never holds a secret.

Caller identity for rate limits comes from `cf-connecting-ip`: `src/lib/clientIp.ts`
detects workerd at runtime, so no `TRUST_PROXY` or `VERCEL` variable is needed
on Workers, and setting them there is not required.

| Variable | Required | Description |
|----------|----------|-------------|
| `NEXT_PUBLIC_APP_URL` | Yes | Production URL (`https://ship-in.tech`) |
| `NEXT_PUBLIC_FIREBASE_API_KEY` | Yes | Firebase client config |
| `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` | Yes | Firebase client config |
| `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Yes | Firebase client config |
| `NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID` | Yes | Firebase client config |
| `NEXT_PUBLIC_FIREBASE_APP_ID` | Yes | Firebase client config |
| `FIREBASE_ADMIN_PROJECT_ID` | Yes | Server-only (not exposed to client) |
| `FIREBASE_ADMIN_CLIENT_EMAIL` | Yes | Server-only (not exposed to client) |
| `FIREBASE_ADMIN_PRIVATE_KEY` | Yes | Server-only (not exposed to client) — keep `\n` as literal newlines |
| `NEXT_PUBLIC_PAYPAL_CLIENT_ID` | Yes | PayPal client SDK |
| `PAYPAL_CLIENT_ID` | Yes | Server-side PayPal API |
| `PAYPAL_CLIENT_SECRET` | Yes | Server-side PayPal API |
| `PAYPAL_ENV` | Yes | `live` or `sandbox` |
| `PAYPAL_WEBHOOK_ID` | Yes | PayPal webhook verification |
| `RESEND_API_KEY` | Yes | Transactional emails |
| `MAIL_FROM` | **Yes** | Sender address for transactional emails, e.g. `ShipIN <support@ship-in.tech>`. Resend only sends from a verified sender or domain, so the domain of this address must be verified in Resend. Production boot fails without it. SMTP is no longer used (the Worker cannot open the raw TCP connection it needs) |
| `R2_ACCOUNT_ID` / `R2_ACCESS_KEY_ID` / `R2_SECRET_ACCESS_KEY` / `R2_BUCKET_NAME` | Yes | Cloudflare R2 uploads |
| `WHATSAPP_ACCESS_TOKEN` / `WHATSAPP_PHONE_NUMBER_ID` | Optional | WhatsApp Business API |
| `MFA_SESSION_SECRET` | **Yes** | Signs admin MFA session cookies (min 32 chars). Production boot fails without it |
| `BREACH_ALERT_WEBHOOK_URL` | Optional | Slack/incident webhook pinged for a critical data breach |
| Alert webhook (any of `APP_CHECK_ALERT_WEBHOOK_URL`, `ERROR_ALERT_WEBHOOK_URL`, `ALERT_WEBHOOK_URL`, `BREACH_ALERT_WEBHOOK_URL`) | **Yes, at least one** | Operator channel for App Check outage, payment drift, MFA revocation-store failure and cron failure. **Production boot fails without one** |
| `UPSTASH_REDIS_REST_URL` | **Yes** | **Global rate limiting. The server refuses to start without it** |
| `UPSTASH_REDIS_REST_TOKEN` | **Yes** | **Global rate limiting. The server refuses to start without it** |

The startup check also refuses to boot production with an emulator redirect
(`FIRESTORE_EMULATOR_HOST`, `FIREBASE_AUTH_EMULATOR_HOST`, `FIREBASE_EMULATOR_HUB`
or their `NEXT_PUBLIC_` twins) in the environment: the server would read and
write a throwaway emulator instead of live Firestore. The local E2E suite opts
out with `EMULATOR_GUARD_OPTIONAL=1`.

`NEXT_PUBLIC_FIREBASE_PROJECT_ID` also sets the `/__/auth` rewrite target. A
production deployment must set it: `next build` fails with
`NEXT_PUBLIC_FIREBASE_PROJECT_ID is required for a production build` when the
variable is missing. Only an env-less check build (a bare `turbo run build` in a
sandbox) falls back to `projects.default` in `.firebaserc`, logs a warning, and
continues; the Cloudflare deploy never takes that fallback.

### Cloudflare R2 bucket setup (required for inspection clip uploads)

Inspection **photos** are uploaded through `/api/r2/upload`, so the bytes never leave a serverless function and this section does not apply to them. Inspection **clips** are different: `/api/r2/upload-url` only mints a presigned PUT, and the browser sends the bytes directly to R2. That PUT is a cross-origin XHR, so the **bucket must allow `PUT` from the site's origin** — a rule that exists only in Cloudflare, not in this repository.

1. Create the bucket and an R2 API token with Object Read & Write **and Object Read/List** on that one bucket, then set `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` and `R2_BUCKET_NAME` (table above).

   The **List** permission is the one that gets missed: Cloudflare scopes R2 tokens per operation, and Object Read & Write does not include listing a bucket's keys. The nightly inspection-object sweep (`inspection-object-sweep.yml`) lists `inspection/` to find uploads no request document references, and without List it fails with `SWEEP_STAGE_FAILED` / stage `list_objects` / `Access Denied` — `/api/health` then reads degraded, on purpose, because an unreachable sweep means uploaded evidence can outlive the retention the Privacy Policy promises. Verify with `npm run check:r2-cors` (which exercises the same credentials) or a one-off `workflow_dispatch`.
2. Add a CORS rule on the bucket (Settings → CORS Policy). List every origin the app is served from — the production domain(s) accepted by `src/lib/cors.ts` plus `http://localhost:3000` for local work — and nothing more:

   ```json
   [
     {
       "AllowedOrigins": ["https://shipin.example.com", "http://localhost:3000"],
       "AllowedMethods": ["PUT"],
       "AllowedHeaders": ["Content-Type"],
       "MaxAgeSeconds": 3600
     }
   ]
   ```

3. Verify the rule from the deployment's own origin — not with `curl` alone: a server-side PUT succeeds without CORS, which is exactly how a missing rule ships unnoticed.

   ```bash
   cd apps/web
   npm run check:r2-cors -- --origin https://shipin.example.com
   ```

4. End-to-end: in the admin warehouse panel upload a small MP4. A CORS failure shows "The upload could not reach storage." in the toast and a `blocked by CORS policy` error on the presigned PUT in the browser console.

5. Add an R2 bucket lifecycle rule as a backstop for unreferenced inspection objects. This expires `inspection/` objects after 730 days (24 months), which is the published Privacy Policy retention period. The rule does not delete live inspection photos or clips — they are always referenced by a request document and are also covered by the daily sweep once the request is purged. Configure it in the Cloudflare dashboard (R2 → bucket → Settings → Object lifecycle rules) or via the S3 API:

   ```json
   {
     "Rules": [
       {
         "ID": "inspection-retention-24m",
         "Filter": { "Prefix": "inspection/" },
         "Expiration": { "Days": 730 },
         "Status": "Enabled"
       }
     ]
   }
   ```

   Because the lifecycle rule is age-based and not reference-aware, it only kicks in at 24 months — well after the sweep has had many chances to reclaim the object. It never deletes live inspection photos or clips.

### Retention cleanup

`executeRetentionCleanup()` deletes documents past their processing-register
retention period, and defaults to a dry run. Schedule the handler with
`?dryRun=false` only after reading one dry-run report: it skips anything under a
legal/litigation/audit hold, anything whose owner has an open rights request,
any `users` document whose account is not closed, and it deletes the Firebase
Auth account before the profile so no sign-in is ever left without a record. If
Auth refuses, the profile is kept for the next run and an entry is written to
`retentionFailures/{uid}` (attempts, last error). Clear that collection's entries
only after fixing the cause. `deleteOrphanedAuthAccounts()` covers the reverse
case — an Auth account with no profile — and also defaults to a dry run, skipping
accounts younger than seven days so a signup is never raced. Deletions are batched
(100 per collection per run) and the result lists every document with the
reason it expired.

### Pre-deploy checks

These are deliberately not CI steps: each needs production credentials that CI
does not hold. The one exception is the authorized-domains check, which gains a
CI step once the Workload Identity Federation provider below is wired. Run the
rest before promoting a deploy.

1. **App Check is actually on.** Production must set
   `NEXT_PUBLIC_FIREBASE_APP_CHECK_SITE_KEY` and `APP_CHECK_ENFORCEMENT=true`.
   With enforcement off, `requireAdmin` skips the App Check check and the admin
   API gate is inert; locally `/api/health` reports
   `appCheck: { configured: false, enforced: false }`, which is expected. After
   deploying, `/api/health` must report both as `true`. The production host also
   has to be registered on the reCAPTCHA key in the reCAPTCHA admin console, or
   the client cannot mint a token and requests fail with `APP_CHECK_FAILED`.

   **Which reCAPTCHA, and why it matters.** `NEXT_PUBLIC_FIREBASE_APP_CHECK_PROVIDER`
   selects the provider and must match the site key — the two key types are not
   interchangeable, and exchanging one through the other's provider gets a `400`
   from the App Check backend on every attempt. This deployment uses
   `enterprise` to match its key.

   **Enterprise is free without a billing account.** Google's Essentials tier is
   applied automatically to keys in a project with no billing account: 10,000
   assessments per calendar month per organization, after which
   `CreateAssessment` returns `429 Resource Exhausted` until the month resets. It
   does not charge. Only the Premium tier (billing attached) is paid, and only
   above that same 10,000 free allowance.

   If the exchange still 403s after that, check that the browser API key's *API
   restrictions* include reCAPTCHA Enterprise (or are unset). Verify the
   exchange returns 200 in a **real** browser before flipping
   `APP_CHECK_ENFORCEMENT` on; with attestation broken, `true` rejects every
   authenticated API call.

   **`403 App attestation failed` is usually the score threshold, not a config
   error.** `riskAnalysis.minValidScore` on the App Check app config defaults to
   `0.5`, and App Check rejects any token whose reCAPTCHA risk score falls below
   it. A human in a normal browser clears that easily; **every headless or
   automated client scores like a bot and fails**, so a passing client-side mint
   plus a 403 on the exchange looks exactly like a broken key or a missing API
   enablement. Check this before recreating keys:

   ```bash
   # Project NUMBER goes in the path; the quota-project header is required or
   # Application Default Credentials answer 403 SERVICE_DISABLED.
   curl -s -H "Authorization: Bearer $(gcloud auth print-access-token)" \
     -H "x-goog-user-project: shipin-9576a" \
     "https://firebaseappcheck.googleapis.com/v1/projects/1088532314053/apps/<APP_ID>/recaptchaEnterpriseConfig"
   ```

   A healthy answer carries the site key and the threshold:

   ```json
   { "siteKey": "6Lcd…", "tokenTtl": "3600s", "riskAnalysis": { "minValidScore": 0.5 } }
   ```

   To prove the pipeline independently, PATCH `minValidScore` down to `0.1`, run
   the same client, then restore `0.5` (`?updateMask=riskAnalysis.minValidScore`,
   body `{"siteKey":"…","riskAnalysis":{"minValidScore":0.1}}`). A 200 there
   with a 403 at `0.5` means attestation works and only the score was failing —
   do not go hunting through keys, APIs or billing.

   The same app can also carry a stale `recaptchaV3Config` (this one has no
   `siteKey`). It is inert while Enterprise is configured, but if anyone flips
   the console back to v3 the exchange fails silently for every client.

   Enforcement is one Worker secret, and reverting it needs no rebuild:
   `printf 'false' | npx wrangler secret put APP_CHECK_ENFORCEMENT --name shipin-web`.
   Watch `appCheck.rejectionsInvalidToken` on `/api/health` after enabling; real
   users who trip the score threshold surface there as `APP_CHECK_FAILED`.
2. **The declared URL is the canonical one.** Run `npm run check:production-env`
   with the deploy's environment. It now compares `APP_URL` and
   `NEXT_PUBLIC_APP_URL` with `SITE_URL_FALLBACK` in
   `packages/config/src/site.ts`, so a deploy that still names a retired host
   fails there instead of emailing reset links to it. Loopback is exempt for the
   E2E suite. If the app has really moved, update that constant first; the
   authorized-domains script reads the same line.
3. **Firebase authorized domains.** Google sign-in only works on hosts listed in
   Firebase Auth. Run `npm run check:authorized-domains` and confirm the canonical
   host (the `SITE_URL_FALLBACK` origin in `packages/config/src/site.ts`, the
   `ship-in.tech` custom domain) appears. The script gets its token from
   `FIREBASE_ACCESS_TOKEN`, else `gcloud auth print-access-token`; the project
   from `FIREBASE_PROJECT_ID` / `GCLOUD_PROJECT`, else the gcloud default. On
   Windows it calls the `gcloud.cmd` shim. Unset credentials still exit 0 with a
   "Skipped" line; the CI step closes that gap once the WIF provider below is
   wired. The Vercel rollback host (`shipin-psi.vercel.app`) is no longer
   authorized; remove it from the list if it is still present (Console, or the
   PATCH in "Firebase Auth on preview deployments" below).
5. **Cron alerting.** The `ALERT_WEBHOOK_URL` repository secret is
   configured (Discord, 2026-12-03; delivery verified with a test post): a
   failed scheduled job posts there and writes a job summary. A run with the
   secret unset still emits an `::error::` annotation, so the gap is visible
   if the secret is ever removed.
6. **Provider contract secrets.** `provider-contract-daily.yml` runs the suites
   in `apps/web/tests/contract/` once a day against the real providers. Both
   jobs *fail* rather than skip when their secrets are missing, because a green
   daily run that verified nothing is the failure mode they exist to catch.

   | Secret | What it is |
   | --- | --- |
   | `PAYPAL_CONTRACT_CLIENT_ID` / `PAYPAL_CONTRACT_CLIENT_SECRET` | A **sandbox** application, never live. Creating an order charges nothing and the suite only asserts PayPal's failure paths. |
   | `R2_CONTRACT_ACCOUNT_ID` / `R2_CONTRACT_ACCESS_KEY_ID` / `R2_CONTRACT_SECRET_ACCESS_KEY` | An R2 token scoped to Object Read & Write on **one** bucket, not the production token. |
   | `R2_CONTRACT_BUCKET` | A bucket for the daily write/delete under `contract/`; a dedicated bucket keeps the test object out of the real one. |

   The Firebase side needs no secret: `npm run test:admin` drives the suite in
   `apps/web/tests/admin-contract/` against the emulators (real Firestore and
   Auth behaviour, no network), and `npm run test:rules` drives the security
   rules. App Check verification is exercised by the signed-in staging E2E,
   which exchanges a real debug token with the Firebase project.

7. **Synthetic checkout.** `synthetic-checkout-cron.yml` runs nightly against
   staging and the PayPal sandbox: it creates a real order, a sandbox buyer
   approves it in a browser, and the app captures and settles it. It *skips*
   with a visible warning until its secrets exist (unlike the provider
   contracts, which fail closed, this one cannot half-run — there is nothing to
   assert until a browser can log a buyer in). Two of the secrets need a human:

   | Secret | What it is |
   | --- | --- |
   | `E2E_PAYPAL_BUYER_EMAIL` / `E2E_PAYPAL_BUYER_PASSWORD` | A **sandbox** *personal* (buyer) account created in the PayPal developer dashboard, with its password confirmed. Never a live account. |
   | staging's `PAYPAL_ENV` | Must be `sandbox` with sandbox client id/secret. The spec is fail-safe even if it is not — a live order cannot be approved on the sandbox domain, so the run fails at approval rather than capturing — but a staging that cannot create sandbox orders makes the check meaningless. |

   The rest reuse the staging secrets the refund smoke already uses
   (`E2E_STAGING_URL`, the staging service account triple, the App Check debug
   token, `E2E_FIREBASE_API_KEY`, `E2E_FIREBASE_APP_ID`).

### Activating the CI gate for authorized domains

The `Verify Firebase authorized domains contract` step in `ci.yml` does nothing
until a Workload Identity Federation (WIF) provider exists. With the repository
variable below unset, the Google auth step is skipped, the check prints
`Skipped:` and exits 0, and CI stays green; fork PRs take the same path because
repository variables do not reach forks. To turn the step into a real gate:

1. In the `shipin-9576a` project, create the WIF pool, the GitHub OIDC provider,
   the service account and the impersonation binding with the commands in "WIF
   setup commands" below. The attribute condition limits tokens to this
   repository only. Do not set `--allowed-audiences`: Google's default audience
   matches the token audience the auth action sends.
2. Set the **repository variable** (Settings → Secrets and variables → Actions →
   Variables) `FIREBASE_WIF_PROVIDER` to
   `projects/<project-number>/locations/global/workloadIdentityPools/shipin-github/providers/shipin-repo`.

#### WIF setup commands

Run these once in Google Cloud Shell or any shell signed in with `gcloud auth
login` as a project Owner. The pool and provider IDs are fixed values used by
`ci.yml`; the service account email
`firebase-auth-domains-reader@shipin-9576a.iam.gserviceaccount.com` is also
hard-coded in the auth step.

```sh
PROJECT_ID="shipin-9576a"
POOL_ID="shipin-github"
PROVIDER_ID="shipin-repo"
SA_EMAIL="firebase-auth-domains-reader@${PROJECT_ID}.iam.gserviceaccount.com"
REPO="DarKnight-DEVIL/shipin"

PROJECT_NUMBER="$(gcloud projects describe "${PROJECT_ID}" --format='value(projectNumber)')"

# The action uses the Security Token Service and IAM Credentials APIs.
gcloud services enable sts.googleapis.com iamcredentials.googleapis.com \
  --project="${PROJECT_ID}"

# 1. Workload Identity pool.
gcloud iam workload-identity-pools create "${POOL_ID}" \
  --project="${PROJECT_ID}" \
  --location="global" \
  --display-name="GitHub Actions (ShipIN)" \
  --description="GitHub Actions OIDC for DarKnight-DEVIL/shipin"

# 2. GitHub OIDC provider. Attribute condition: this repository only.
#    Do not pass --allowed-audiences: Google's default audience matches the
#    action's default token audience.
gcloud iam workload-identity-pools providers create-oidc "${PROVIDER_ID}" \
  --project="${PROJECT_ID}" \
  --location="global" \
  --workload-identity-pool="${POOL_ID}" \
  --display-name="ShipIN repository" \
  --issuer-uri="https://token.actions.githubusercontent.com/" \
  --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.repository_id=assertion.repository_id,attribute.repository_owner_id=assertion.repository_owner_id,attribute.ref=assertion.ref" \
  --attribute-condition="assertion.repository == '${REPO}'"

# 3. Dedicated service account for the CI check.
gcloud iam service-accounts create firebase-auth-domains-reader \
  --project="${PROJECT_ID}" \
  --display-name="Firebase authorized domains reader (CI)"

# 4. Read-only access to the Firebase Auth config: roles/firebaseauth.viewer
#    includes firebaseauth.configs.get, the permission that the Identity
#    Toolkit method identitytoolkit.projects.getConfig requires.
gcloud projects add-iam-policy-binding "${PROJECT_ID}" \
  --member="serviceAccount:${SA_EMAIL}" \
  --role="roles/firebaseauth.viewer"

# 5. Let only identities from this repository in the pool impersonate it.
gcloud iam service-accounts add-iam-policy-binding "${SA_EMAIL}" \
  --project="${PROJECT_ID}" \
  --role="roles/iam.workloadIdentityUser" \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL_ID}/attribute.repository/${REPO}"

# Print the value for the repository variable FIREBASE_WIF_PROVIDER.
echo "projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL_ID}/providers/${PROVIDER_ID}"
```

Optional hardening: Google recommends numeric IDs in the attribute condition
(`assertion.repository_id` and `assertion.repository_owner_id`), because a
renamed repository name can be claimed again. Get them with
`gh api repos/DarKnight-DEVIL/shipin --jq .id` and
`gh api users/DarKnight-DEVIL --jq .id`, then change the condition with
`gcloud iam workload-identity-pools providers update-oidc`. The binding above
uses `attribute.repository`, so keep `attribute.repository=assertion.repository`
in the mapping if you switch the condition to IDs.

On the next run the step exchanges the OIDC token for a short-lived access token
and checks the project's authorized domains against the canonical host read from
`SITE_URL_FALLBACK`. CI sets no `NEXT_PUBLIC_APP_URL` override, so the host
checked is always the code fallback, the `ship-in.tech` custom domain. A missing
host now fails CI instead of printing `Skipped:`.

### Staging environment

**There is none, deliberately.** Staging used to be a Vercel deployment
(`shipin-staging.vercel.app`) rebuilt by `staging-bootstrap.yml`; both were
retired once production finished moving to Cloudflare. The product has no
customers yet, so a second copy of the stack was protecting no data — and it had
quietly gone stale, still serving a build from before the AOT codegen fix, the
CSP fix and the Cron Triggers move. The environment the end-to-end checks
trusted was not the code being shipped.

What changed with it:

- `staging-bootstrap.yml` is deleted, along with the `VERCEL_*` repository
  secrets.
- `synthetic-checkout-cron.yml` is **manual dispatch only**. Its nightly schedule
  is parked: the check writes real PayPal-sandbox orders and real Firestore
  fixtures, and the only environment left to point it at is production. The spec
  is unchanged and still passes against any environment whose PayPal app is in
  sandbox mode.
- The CI staging smoke jobs in `ci.yml` stay, gated on `E2E_STAGING_URL`. With
  the secret unset they skip; they are the wiring for a staging environment if
  one returns.

**Bringing it back.** Deploy a second Worker (`shipin-web-staging`) from the same
commit with its own `wrangler.staging.jsonc`, its own cache bucket, and secrets
pointed at the staging Firebase project and the **sandbox** PayPal app
(`PAYPAL_ENV=sandbox`); then set `E2E_STAGING_URL` and restore both the
`schedule:` block and the `CI_ONLY_SCHEDULES` entry in `src/lib/cronJobs.ts` —
the watchdog reads that table and would otherwise re-dispatch on a schedule a
workflow no longer has. It must never hold production credentials; that
separation, not the hostname, is what made staging safe.

### Domains and origins

This app is reachable from more than one hostname, and origin handling is
explicit rather than wildcarded:

| Host | Role |
|------|------|
| `https://ship-in.tech` | **Production** — custom domain on the `shipin-web` Worker. Use for `NEXT_PUBLIC_APP_URL`, `APP_URL`, `PRODUCTION_URL`, links, and the code fallback (`SITE_URL_FALLBACK`) when the variable is unset |
| `https://www.ship-in.tech` | **Redirect** — second custom domain on the same Worker; `worker.ts` answers every path with a 308 to `https://ship-in.tech` |
| `https://shipin-web.contact-shipin.workers.dev` | Worker host — still serves the app for old links and rollback; accepted by CORS through `DEPLOYMENT_URL` |
| `https://shipin.co` | Intended long-term domain, but it answers **410 Gone** today. Do not make it canonical, and do not use it as a fallback, until hosting is live |
| `https://shipin-9576a.web.app` | Firebase Hosting alias (secondary, API access only) |
| `https://shipin-9576a.firebaseapp.com` | Firebase Hosting alias (secondary, API access only) |
| `http://localhost:3000`, `http://127.0.0.1:3000` | Local development |

- All of the hosts above are accepted by `src/lib/cors.ts`. Add or change hosts
  with `APP_ALLOWED_ORIGINS` (comma-separated) instead of editing code; the
  variable is optional and unset by default.
- **Deployment hosts need no code edit.** The allowlist is extended at runtime
  with `DEPLOYMENT_URL` (set it to the host the build runs on). That is
  deliberately not a `*.workers.dev` wildcard, which would trust every
  unrelated project hosted there. Note that `NEXT_PUBLIC_APP_URL` stays the
  canonical domain on a preview, so links in emails sent from it still point at
  production.
- Set both `NEXT_PUBLIC_APP_URL` and `APP_URL` to the canonical domain users
  actually visit. They build verification links and password-reset links, so a
  mismatch sends users to the wrong site.
- **Security keys and passkeys are withdrawn** (an authenticator app is the only
  second factor today), so there is no relying-party ID to configure and no
  credential that a domain move can invalidate. Moving to a custom domain still
  needs the Firebase Auth authorized-domain list, the App Check reCAPTCHA key's
  domain allowlist and both URL variables updated — see `docs/OPERATIONS.md` §4a.
- `firebase.json` configures Firestore rules and indexes only. Firebase
  Storage is not used (files live in Cloudflare R2), so there are no Storage
  rules to deploy and the client config carries no `storageBucket`. There is
  no `hosting` block, so the Firebase Hosting URLs do not serve this Next.js
  app yet; they need a Hosting target (static export or a Cloud Run / Functions
  backend).

### Firebase Auth on preview deployments

CORS being automatic does **not** make preview URLs usable for Google sign-in.
`signInWithPopup` — and the `signInWithRedirect` fallback in
`src/app/login/LoginClient.tsx` — only run on hostnames listed in **Firebase
Console → Authentication → Settings → Authorized domains**. Any other host
fails with `auth/unauthorized-domain`, which the login page maps to a support
message.

Which flows need the preview host authorized:

| Flow | Preview host must be authorized? |
|------|----------------------------------|
| Google sign-in (popup or redirect) | **Yes** |
| Email + password sign-in / registration | No |
| Email-verification links | No — `NEXT_PUBLIC_APP_URL` stays canonical, so links point at production. Only a preview that overrides `NEXT_PUBLIC_APP_URL` needs its own host, otherwise `sendEmailVerification` fails with `auth/unauthorized-continue-uri` |
| CORS, rate limiting, the App Check header | No — handled per request |

Every Cloudflare Workers preview deployment gets its own host
(`shipin-psi-<hash>-<team>.cloudflare-workers.app` or similar, depending on
the preview setup), and the authorized-domain list holds
exact hostnames: **there is no wildcard entry**, and `*.workers.dev` would
be wrong anyway because it would authorize every unrelated project hosted
there. Authorizing each commit URL is therefore not practical.

**Use the branch alias instead.** Cloudflare Workers keeps a branch alias
stable across deployments when the worker hostname is used, so it only has to be
added once:

1. Cloudflare dashboard → Project → Domains: copy the preview worker
   hostname used for auth QA.
2. Firebase Console → project `shipin-9576a` → Authentication → Settings →
   Authorized domains → **Add domain**.
3. Enter the **bare hostname**: no scheme, no path, no port.
4. Open the alias in a fresh tab and sign in with Google; the error should be
   gone. The change can take a minute to propagate.
5. Remove the host when the branch is deleted. An authorized host can run OAuth
   against the project, so stale preview hosts are unnecessary surface.

Ephemeral per-commit URLs still cannot do Google sign-in. Use the branch alias,
the canonical domain, or email + password for those.

**Automating the list** (optional). The Firebase Admin SDK does not expose
authorized domains; the Identity Toolkit Admin API does. `PATCH` replaces the
whole field, so read the current list first and write it back with the new host:

```bash
PROJECT=shipin-9576a
HOST=shipin-psi-git-develop-<team>.vercel.app
TOKEN="$(gcloud auth print-access-token)"   # needs the cloud-platform scope
URL="https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/config"

DOMAINS="$(curl -sf -H "Authorization: Bearer ${TOKEN}" \
  -H "x-goog-user-project: ${PROJECT}" "${URL}" | jq -c '.authorizedDomains // []')"

BODY="$(jq -c --arg h "${HOST}" \
  'if any(.[]; . == $h) then . else . + [$h] end | {authorizedDomains: .}' \
  <<<"${DOMAINS}")"

curl -sf -X PATCH -H "Authorization: Bearer ${TOKEN}" \
  -H "x-goog-user-project: ${PROJECT}" -H "Content-Type: application/json" \
  -d "${BODY}" "${URL}?updateMask=authorizedDomains"
```

This is the same read-modify-write the Firebase CLI performs when it authorizes
a Hosting preview channel.

Two adjacent settings are separate from this list:

- If `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN` is ever pointed at a custom host instead
  of the project's `firebaseapp.com` domain, that host must be authorized **and**
  the Google OAuth client needs `https://<host>/__/auth/handler` as a redirect
  URI. Nothing to do today: the app keeps the default `authDomain`.
- App Check is not covered by this list. A reCAPTCHA v3 site key only works on
  the domains registered on the key in Google Cloud Console. With
  `APP_CHECK_ENFORCEMENT=true`, a preview host must be added there too, or the
  client cannot mint a token and requests fail with `APP_CHECK_FAILED`.

### SMS MFA (Identity Platform)

SMS second factors are issued and verified by Firebase Identity Platform, not
by this app. The server trusts the `firebase.sign_in_second_factor` claim on a
verified ID token, so no SMS secret, hashed code, or delivery provider lives in
this codebase.

Setup, once per Firebase project:

1. Upgrade the project to Identity Platform (Firebase console → Authentication
   → Identity Platform → Upgrade). Identity Platform requires the Blaze
   (pay-as-you-go) plan.
2. Authentication → Sign-in method → Phone: enable it.
3. Authentication → Settings → SMS region policy: the default denies every
   region. Allow only the countries you actually deliver to.
4. Authentication → Settings → Authorized domains: list every origin that serves
   the app, including preview domains that should be able to enrol or sign in
   with SMS.
5. Accounts using SMS need a verified email; the app already requires one for
   admins.

What to expect operationally:

- Google sends the message, so delivery failures show up as Firebase errors
  (`auth/quota-exceeded`, `auth/too-many-requests`), not in app logs.
- The invisible reCAPTCHA is rendered by the SDK. The CSP already allows
  `https://www.google.com/recaptcha/`, `https://recaptcha.google.com` and
  `https://www.gstatic.com`; keep them if the CSP is edited.
- Default quotas are 10 SMS per phone number per hour and 50 enrolment starts
  per minute per IP. Message pricing applies after the first 10 messages per day
  per project; check the Firebase pricing page before launch.
- Authentication → Phone numbers for testing registers fake numbers for QA
  without sending real SMS or spending quota.
- `POST /api/admin/users/[uid]/mfa/reset` clears Firebase factors as well as the
  Firestore ones, so a locked-out admin can re-enrol.

Local development can exercise the UI and the server-side 401/403 paths, but a
real end-to-end SMS sign-in has to be verified on a deployed origin.

### CSP: how each page gets a strict script policy without slowing down

No page runs inline scripts. Two mechanisms get there, and neither costs a
per-request render.

**Prerendered pages (32 with HTML).** Their bootstrap is written into the HTML at
build time, so a per-request nonce can never match it. `npm run build` instead runs
`scripts/inject-static-csp.mjs`, which hashes that page's own inline scripts and
writes a `<meta http-equiv="Content-Security-Policy">` containing the hashes and no
`'unsafe-inline'`. Browsers intersect header and meta policies, so the header stays
as a permissive floor and the page narrows itself.

The floor is left permissive on purpose: if the step ever fails to run, pages fall
back to the old policy rather than to a blank page. The step fails the build when it
instruments nothing, when a page has no `<head>`, or when a page's own inline script
is not covered by a hash — that last one is checked by re-reading the file, because a
gap there shows up as one blocked script on one page in one browser and nowhere else.

Both copies of the HTML are instrumented: `.next/server/app` (what the Node server
serves) and the traced standalone tree (what `npm start` serves). Measured: instrumenting
only the first left the standalone path on the permissive policy.

**Pages that load the PayPal SDK are the exception, and it is a real weakening.**
`/payment/[id]`, `/requests/[id]` and `/requests/[id]/invoice`
keep `'unsafe-inline'` for scripts. The SDK injects its own inline bootstrap at
runtime, after CSP is evaluated; its content depends on the SDK version, so it cannot
be hashed the way the theme bootstrap is, and a static page cannot carry a per-request
nonce. Measured: with the strict policy in place the browser refuses it with
"Executing inline script violates the following Content Security Policy directive".

What bounds it: `script-src-attr 'none'` still blocks event-handler attributes, and
those pages render no user-controlled HTML. What it means: on those three routes an
injected inline script would run. `src/config/paypalScriptRoutes.ts` is the single
list, and `injectStaticCsp.test.ts` fails if a page that imports the PayPal provider
is missing from it.

**Rendered-on-demand pages** (`/track/[trackingId]`, `/requests/[id]`,
`/payment/[id]`, `/shipment/[id]`, `/requests/[id]/invoice`,
`/admin/requests/[requestId]`). `proxy.ts` mints a nonce per request and Next stamps
its own scripts with it, so the header itself has no `'unsafe-inline'`.

Which page is which is not written by hand. The generator reads the build's own
`app-path-routes-manifest.json` and `prerender-manifest.json` and writes
`src/config/dynamicRoutes.generated.ts`. **The build fails when that file changes**,
because the proxy in that same build compiled against the previous list — a route
that just became prerendered would still get a nonce and lose the scripts baked into
its HTML. Commit the regenerated file and build again.

Verified in a browser against a production build: prerendered pages hydrate with the
strict meta in place (500+ React fibers on the landing page), the theme bootstrap
runs, and no script is refused.

### Log aggregation

The app writes one JSON line per entry to stdout, and `warn`/`error` to stderr
(`apps/web/src/lib/logger.ts`), with caller context nested under `context` so a field
can never overwrite `level`, `message` or `timestamp`. Nothing needs configuring for
the app to run; this is only about being able to query those lines afterwards.

**On Cloudflare Workers.** Workers Logs capture stdout; use Logpush for retention
or search (point it at whichever sink you prefer - Axiom, Better Stack, Grafana
Cloud Loki). All of them read newline-delimited JSON without a parser, which is
why the logger emits that rather than free text.

There is no self-hosted shipper in this repository: nothing here runs in
containers. Alerting does not depend on it either - `/api/health` plus the
mandatory alert webhook (`docs/OPERATIONS.md` §4) is the path that reaches a human.

**If you ever containerise.** Add a shipper back at that point, not before: point it at
the container log files, parse each line as JSON, and promote `context.service` to a
label. Unbounded values (message text, request ids) as Loki labels are what make that
install fall over.

### India Post tracking (carrier feed)
### India Post tracking (carrier feed)

Customer tracking has two states and both are honest about which one is running.

**Configured.** The feed is live when all three are set:

| Variable | Where it comes from |
| --- | --- |
| `INDIA_POST_TRACKING_URL` | The CEPT tracking endpoint issued with your contract (behind the Azure proxy, not the public post office page) |
| `INDIA_POST_CLIENT_ID` | CEPT API credential |
| `INDIA_POST_CLIENT_SECRET` | CEPT API credential |

**Not configured.** `getTrackingProvider()` falls back to a synthetic feed,
`/api/health` reports `degraded`, and the startup log names exactly which variable is
missing. The customer page discloses that the carrier feed is not connected and that
the scans below it are an illustrative sample.

What the fallback deliberately does **not** do:

- it does not write synthetic scans into `tracking.events`, because they would
  outlive the placeholder — once credentials arrive, the merge keeps stored history
  and adds real scans, so invented events would sit in the customer's timeline for
  the life of the parcel;
- it does not advance the request. Closing the last leg and moving the status
  machine is a real carrier's job, so a synthetic `delivered` status cannot mark a
  parcel delivered.

**Verifying the feed once credentials are set.** Open a real parcel's tracking page
and confirm the response says `source: "carrier"` (a placeholder response says
`placeholder` and carries the disclosure notice). If it still says placeholder, the
credentials are incomplete — `/api/health` names the missing one under
`trackingWarning`.

### Enabling Global Rate Limiting (Upstash Redis)

1. **Create an Upstash Redis database**:
   - Go to [console.upstash.com](https://console.upstash.com)
   - Click "Create Database" → Select region → "Global" or closest to your users
   - Copy `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`

2. **Add to Cloudflare Worker secrets** (from `apps/web`):
   ```bash
   wrangler secret put UPSTASH_REDIS_REST_URL --name shipin-web
   wrangler secret put UPSTASH_REDIS_REST_TOKEN --name shipin-web
   ```

3. **Verify it works**:
   - Deploy: `npm run cf:deploy`
   - The deploy should stay up: a production build with either variable missing exits at startup with `[ShipIN] FATAL: Missing required production environment variables: UPSTASH_REDIS_REST_URL, UPSTASH_REDIS_REST_TOKEN`, because a deployment that cannot enforce global limits must not serve traffic.
   - Rate limit headers (`X-RateLimit-Limit`, `X-RateLimit-Remaining`) should appear on responses
   - `/api/health` should report the store as configured, not `degraded`

   `RATE_LIMIT_STORE_OPTIONAL=1` bypasses that startup check. It exists only for the local/CI E2E suite, which builds production and runs against a throwaway database. Never set it on Production.

### Rate-limit keys: the trust boundary (`TRUST_PROXY`)

Limits are charged to a signed-in account (`u:<uid>`) and, because the token is
only decoded at the proxy, to a per-address ceiling of 10× the account limit so
that minting a token per request cannot buy unlimited budget. Anonymous traffic
is charged to the client address — but only an address this deployment can
trust: `x-forwarded-for` is read only when `VERCEL=1` (the platform overwrites
it) or `TRUST_PROXY=1` (your reverse proxy is the only path in and sanitises the
chain). See `apps/web/src/lib/clientIp.ts`.

What `TRUST_PROXY=1` reads, in order: `x-real-ip` (first address), then the
**last** hop of `x-forwarded-for`. The last hop is the correct choice for a
single proxy: the leftmost value is whatever the client claimed, and each proxy
appends the address it saw, so the rightmost entry is the one your own proxy
vouches for — a client cannot forge it short of compromising the proxy. With a
chain of two or more proxies (say Cloudflare in front of nginx) the last hop is
the nearest proxy's upstream instead: still unspoofable, but every client
arrives as one of a few edge addresses and shares its rate-limit bucket. If you
need per-client keys behind a chain, set `x-real-ip` on the outermost proxy (it
is read first) or have the inner proxy overwrite `x-forwarded-for` rather than
append to it.

**That has one failure mode worth knowing before it bites.** A self-hosted
deployment with neither variable set cannot identify callers, so every visitor
shares one bucket — 30 API requests a minute for the whole site. The app boots
with a `[clientIp] neither VERCEL=1 nor TRUST_PROXY=1 is set` warning in the log
for exactly this reason. Fix and redeploy:

| Deployment | Set |
| --- | --- |
| Cloudflare Workers | nothing (`cf-connecting-ip` is set by the platform) |
| VM behind nginx, Caddy, ALB, or Cloudflare Tunnel | `TRUST_PROXY=1` |
| Published directly, no proxy | leave both unset; keep the warning in mind and put a proxy in front before real traffic |

Never set `TRUST_PROXY=1` when the app is directly reachable: the header then
becomes client-supplied and a caller can mint a fresh rate-limit bucket per
request.

### App Check: quota, billing, and the emergency escape hatch

API routes verify a Firebase App Check token when enforcement is on. The client
mints that token with reCAPTCHA Enterprise, and reCAPTCHA Enterprise calls
`assessment.create()` roughly every half token-TTL (default TTL is one day, so
about two assessments per active user per day — **not** one per API request;
backend verification is free).

**Quota behaviour.** Projects without billing get 10,000 assessments per month
per *organization*. Past that, `CreateAssessment` fails closed and every client
stops being able to mint a token: sign-in still works (it talks to Firebase Auth
directly and never touches these routes), but each API call is rejected with
`APP_CHECK_FAILED`.

**Billing is the fix, not a cost risk.** Attaching a billing account to the
Google Cloud project moves the tier to Premium: assessments 10,001–100,000 in a
month are a flat $8, then $1 per 1,000. At ShipIN's volume the realistic bill is
$0–8/month, and the failure mode changes from "hard outage until the 1st" to
"keeps working". Do this before launch rather than after an outage.

**How the outage is detected.** `/api/health` reports `degraded` with
`appCheck.rejectionsLast10Min` and a warning once rejections cross the spike
threshold, and one Discord message is POSTed per five-minute window
(`lib/appCheckMetrics.ts`). Sign-in keeps working during the outage, so user
reports alone would be misleading — trust the probe.

**Alert channel.** Set `APP_CHECK_ALERT_WEBHOOK_URL` in Cloudflare Worker secrets (from `apps/web`):
```bash
wrangler secret put APP_CHECK_ALERT_WEBHOOK_URL --name shipin-web
```
Where the dedicated variable is unset, `BREACH_ALERT_WEBHOOK_URL` is used instead; with neither set the alert is a no-op and only the health probe reports the outage. The POST is bounded by a five-second timeout and its failures are logged, never propagated — a broken webhook cannot make `/api/health` fail. `.env.example` does not ship this variable; add it as a Worker secret directly.

**Emergency escape hatch.** To restore service immediately while the quota keeps failing:

1. Set `APP_CHECK_ENFORCEMENT=false` in Cloudflare Worker secrets:
   ```bash
   wrangler secret put APP_CHECK_ENFORCEMENT --name shipin-web
   # enter 'false' when prompted
   ```
2. Redeploy: `npm run cf:deploy` (env changes need a new deployment to take effect)

This turns the server-side gate off: API routes stop requiring a token, so the app works again at the cost of bot protection until the quota resets or billing is attached. It is a deliberate, documented trade — never leave it off as a permanent state. Set it back to `true` (or remove the variable, since a production build with a site key configured enforces by default) once reCAPTCHA is healthy again.

Do not enable App Check Replay Protection on high-traffic routes: it forces a
fresh assessment on every request and would multiply quota use by orders of
magnitude.

### Verifying Rate Limiting

```bash
# Test rate limiting locally (with UPSTASH vars set)
curl -I http://localhost:3000/api/tracking/test

# Check headers:
# X-RateLimit-Limit: 30
# X-RateLimit-Remaining: 29
# X-RateLimit-Reset: <timestamp>
```

### Bundle Analysis

Run locally to inspect bundle composition:

```bash
npm run analyze
```

This opens an interactive treemap. Look for:
- `three` / `react-globe.gl` → Consider `lazy` + `ssr: false` (already done)
- `framer-motion` → Consider if only used for simple animations
- Duplicate dependencies → Check for multiple versions of same package

### E2E Test Coverage

`apps/web/scripts/e2e-local.mjs` (`npm run test:e2e:local`) is the reference local spec set,
and the CI `e2e` job runs the same files, so a documented suite cannot rot unexecuted.

| Test File | Coverage | Runs |
|-----------|----------|------|
| `smoke.spec.ts` | Public pages, API health, security headers, auth redirects | local + CI |
| `hydration.spec.ts` | The production build actually hydrates | local + CI |
| `sitemap-check.spec.ts` | `robots.txt` and `sitemap.xml` | local + CI |
| `checkout-flow.spec.ts` | PayPal order routes: anonymous 401, validation 400 | local + CI |
| `admin-refund-local.spec.ts` | Refund authorization on the emulators: 401 / 403 / 404, no money moved | local + CI |
| `signed-in-smoke.spec.ts` | Signed-in admin area and dashboard reads | `test:e2e:signed-in` + CI staging |
| `admin-refund.spec.ts` | Full refund chain, real PayPal sandbox | CI staging only |
| `synthetic-checkout.spec.ts` | Create → sandbox buyer approval → capture, end to end | nightly cron (staging); skips until the buyer secrets exist |
| `auth-flow.spec.ts` | Public auth pages | Manual only — its 45s wait exceeds Playwright's 30s default timeout, so it is not wired into a runner yet |

### Integration Test Coverage

| Test File | Coverage |
|-----------|----------|
| `login-intent/route.test.ts` | Rate limiting, auth headers, 429 responses |
| `tracking/[trackingId]/route.test.ts` | Public access, 404 handling, Cache-Control |
| `support/[ticketId]/message/route.test.ts` | Auth checks, role enforcement, validation |
| `paypal/create-order/route.test.ts` | Auth, validation, 404 handling |

### Monitoring and Alerting

There is no third-party error-reporting SDK in this deployment. What exists:

| Signal | Where it comes from |
|--------|--------------------|
| Readiness / degraded state | `/api/health` — rate-limit store, tracking feed, App Check configuration and rejection count |
| App Check quota outage | One Discord message per five-minute window (`APP_CHECK_ALERT_WEBHOOK_URL`, falling back to `BREACH_ALERT_WEBHOOK_URL`) |
| CSP violations | Logged by `/api/csp-report` (no forwarding configured) |
| Rate-limiter store failures | `error`-level log line with the limiter name, plus the per-IP counters `/api/health` reads |

Point an uptime monitor at `/api/health` and alert on a non-`healthy` status; that probe is the only signal that does not depend on a webhook being configured.

**The alert channel itself is reported.** `/api/health` publishes
`alerting.webhook` (`dedicated`, `breach` or `none`), and a production boot with
neither variable set logs a warning. With no webhook, an App Check quota outage
shows up only as a `degraded` probe, so the monitor in that state is the whole
safety net — alert on it.

**Quick way to prove the channel works.** Set `APP_CHECK_SPIKE_THRESHOLD` to
`1` in a throwaway branch, request an App Check-protected route without a token
once, and call `/api/health`: the message should arrive within a second, with
the rejection count, the environment and the `APP_CHECK_ENFORCEMENT=false`
remediation. Then revert the threshold.

### Accessibility Audit

- Run locally: `npm test -- src/lib/axeScan.test.ts`
- CI runs it on every push: `src/lib/axeScan.test.ts` and `axeScan.test.tsx` match the suite's `src/**/*.test.{ts,tsx}` include, so the `Tests` job covers them
- Add `runAxeScan()` to any new page/component for runtime scans

### Updating Dependencies

Every direct dependency is pinned to an **exact** version — no `^` or `~`. A
range lets a registry publish change what CI builds without any commit doing
it, which is the same moving-target problem `trufflehog@main` had, just slower.
The versions worth watching (TypeScript, Next, React, Vitest, ESLint) are
already on current majors, so the pin costs nothing today and buys
reproducibility: `package-lock.json` and the manifests can no longer disagree
about what "the same install" means.

When an upgrade is wanted, it is a deliberate change, not a float:

```bash
# Discover what is behind
npm outdated

# Upgrade in a branch, one dependency at a time — never on main, never in bulk
git checkout -b deps/<name>-<version>
npm install <name>@<version>          # or npm install <name>@latest to preview
npm test && npm run lint && npm run build
npm run test:e2e:local                # for anything the runtime touches
```

`npm audit fix` may still be run when a security advisory lands, but it gets
the same branch-and-gate treatment: it edits the manifest, so it can change
what CI builds. The overrides at the root of `package.json` (`@grpc/grpc-js`,
`minimatch`, `jose`) exist to hold transitive dependencies at patched
versions — when bumping one, bump it to the version you actually installed,
and note the advisory in the commit message.

---

*Last updated: P0/P1/P2 hardening complete (audit gate, dead code, App Check and authorized-domain pre-deploy checks)*