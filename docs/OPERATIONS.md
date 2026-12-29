# Operations Runbook — ShipIN

How to change the data model, recover data, roll back a deploy, and know when
the platform is unhealthy. Pair this with `DEPLOYMENT.md` (setup) and
`SECURITY_AUDIT.md` (threat model).

**Current stack:** Next.js 16 on Cloudflare Workers, Firebase Auth + Firestore
(`firebase-admin`), Upstash Redis (rate limiting), Cloudflare R2 (files),
PayPal (payments), Resend/Nodemailer + WhatsApp (notifications), Discord
webhooks (alerting), Vercel Analytics/Speed Insights.

---

## 1. Data model versioning (Firestore)

Firestore is schema-less, so the schema is whatever the code and
`firestore.rules` agree on. The TypeScript types in `src/types` and the
`ADMIN`/customer API validators are the contract.

### Collections

| Collection | Owner | Notes |
|---|---|---|
| `users` | Firebase Auth + admin | profile, role, `walletBalance` mirror |
| `wallets` / `walletTransactions` | admin API | balance is authoritative here, not on `users` |
| `requests` | admin + customer | order lifecycle, quote, payment, shipment refs |
| `quotes` | admin | expiring price quotes |
| `paypalPaymentOrders` | server only | order → capture bookkeeping |
| `notifications` | server + client read | per-user fan-out |
| `users/{uid}/addresses` | customer | saved shipping addresses — a subcollection, not top-level |
| `shipments` | admin | carrier/tracking data |
| `supportTickets` / `supportMessages` | customer + admin | support thread |

There is no `refundRequests` collection. Refund state lives on `requests`
(`refund*` fields and `statusHistory`) and on `walletTransactions`; the rule
for the old collection was removed.

### Rules for every schema change

1. **Additive first.** Add fields; never rename or change the type of a field
   in one step. A rename is add-new → dual-read → backfill → drop-old.
2. **Readers tolerate the previous shape** for at least one deploy. Use
   defaults (`doc.shipmentId ?? null`) so old documents stay readable while a
   backfill runs — a rolling deploy always has both versions live.
3. **Version documents that change shape.** When a document's meaning changes,
   stamp `schemaVersion` on write and branch reads on it.
4. **Security rules ship with the code.** Update `firestore.rules` in the same
   PR as the code that needs the new field, and add a case to
   `src/lib/firestoreRules.test.ts`.
5. **Migrations are idempotent, resumable and dry-runnable.** Running one twice
   must not double-apply (e.g. `increment` guarded by a `migratedAt` marker).

### Status: runner exists, migrations 001–007 applied

The runner is `apps/web/scripts/migrations/migration-runner.ts`, wrapped by
`npm run migrate`. It loads `NNN-<name>.ts` from that directory, records each
applied migration in the `migrations` collection, and supports `--dry-run`.

Applied against the production project on 2026-11-28 (dry run first, then the
real run; the dry-run-all afterwards reports nothing left to write):

- `001` wrote `schemaVersion` to 47 documents
- `002`–`005` were already applied
- `006` registered the refund transactions (`Processed: 26, Failed: 0`)
- `007` backfilled `customerId` on 17 support messages
- `008-strip-operator-email-from-customer-readable-fields` stripped the
  operator's email from 8 `walletTransactions` rows and 1 request document
  (2026-12-02, dry run first, fresh backup
  `backups/2026-12-02T15-40-06Z.json.gz` taken before the run; an
  independent read-back confirmed 0 email copies remain)

```bash
npm run migrate:all                                        # everything pending, in order
npm run migrate -- 002-normalize-quote-expiry --dry-run    # report only
npm run migrate -- 002-normalize-quote-expiry              # apply
```

`migrate:all` skips applied migrations and prints a summary; it stops at the
first failure, because a later migration must not build on one that did not
finish. `--down` still needs a specific migration name (only `001` has one).

**Required once for quote expiry.** `/api/admin/requests/quotes/expire` can
only match rows that have `quote.expired == false` and a Timestamp
`quote.expiresAt`, and Firestore cannot filter on a missing field. Quotes
written before that invariant existed are invisible to the sweep, so they never
expire and the hourly cron keeps reporting `expired: 0`. Run migration 002 once
against the production project (dry run first); after that every writer
produces the shape the sweep needs.

```bash
npm run migrate -- 003-money-minor-units --dry-run   # report only
npm run migrate -- 003-money-minor-units             # apply
```

**Required before ADR-0008 phase 4.** Adds `balanceMinor` to every wallet and
`amountMinor` / `balanceAfterMinor` to every ledger row, converting from the
decimal fields. It is safe to run while the writers still write decimals: the
readers take whichever field is present. Three things the report counts, and
what to do about each:

| Counter | Meaning | Action |
| --- | --- | --- |
| `wrote N` | Converted | None |
| `already migrated` | Already carried a valid integer | None; reruns are inert |
| `mismatch(es)` | The stored integer disagrees with the stored decimal | Investigate before phase 4 — the integer is what readers will use, so a disagreement means either a partial earlier write or a manual edit |
| `unreadable` | The decimal is NaN or a malformed string | Left alone deliberately (writing 0 would erase money). Reconcile against the ledger by hand |

The run is idempotent; a partial failure is recovered by running it again. It
was verified against the emulator with seeded legacy, already-converted,
mismatched and unreadable documents, including a page size of 2 to exercise the
`__name__` cursor.

**While the writers are dual-writing, the dry run doubles as the divergence
check.** `--dry-run` reports as a mismatch every document whose `…Minor` field
disagrees with its decimal — which is exactly the corruption dual-writing can
introduce. Run it after each deploy that touches a money writer; a nonzero
mismatch count means stop and reconcile.

**Stop using it the moment `MONEY_MINOR_ONLY=1` is set.** The decimal fields are
then frozen at their last-written values by design, so every wallet that moves
money afterwards reports a mismatch. That is expected, not drift — reading those
counters as an alarm is the fastest way to waste a night. After the flip the
check is `POST /api/admin/wallet/invariants` (the daily cron), which compares
balances against the ledger in minor units on both sides.

`reserved` on a wallet is still decimal-only. It is an operational hold with a
30-minute TTL rather than a ledger amount, so it converts with phase 4 (or gets
dropped in favour of `walletHolds`) rather than in this backfill. `reservedMinor`
is written alongside it, and the sweep compares the integer side.

### `MONEY_MINOR_ONLY` — the phase 4 switch

Every wallet writer produces both representations. `MONEY_MINOR_ONLY=1` stops
them writing the decimals, leaving only `balanceMinor`, `amountMinor`,
`balanceAfterMinor`, `reservedMinor`. The decision lives in
`apps/web/src/lib/moneyMode.ts` and nowhere else.

**Do not set it until all four of these are true**, because each one is a way for
the switch to turn money into zero rather than into a smaller number:

1. `npm run migrate -- 003-money-minor-units --dry-run` against production
   reports `0 mismatch(es)` and `0 unreadable`.
2. The backfill has been *applied*, not just dry-run — a wallet created after a
dry run but before the apply has no minor field, and once the switch is on it
reads as empty.
3. Every reader is on `storedMinor`. The admin wallet invariant sweep was the
   last hold-out; it reads and compares integer minor units on both sides now.
4. Mobile or long-lived clients that query Firestore for `balance` directly are
   gone. The web app reads through `storedMinor`, but a client holding a Firestore
   listener is not something a deploy can fix.

Readers keep accepting both shapes in either mode. That is a deliberate
departure from ADR-0008, which called for dropping the fallback: the fallback is
what makes a document the backfill missed read as money instead of as zero, and
it costs a `typeof` check.

It is not retired after 004, which was the plan while writing this: `walletHolds.amount`
stays decimal (a hold lives 30 minutes and is deleted when consumed), and that is read
through the same helper. The fallback therefore keeps a real job, and the honest
statement is that it stays until holds are converted too.

### 004-strip-money-decimals — then the decimals are gone

```bash
npm run migrate -- 004-strip-money-decimals --dry-run   # report only
npm run migrate -- 004-strip-money-decimals             # apply
```

Deletes `balance` / `reserved` from wallets and `amount` / `balanceAfter` from
ledger rows. Run it only **after** `MONEY_MINOR_ONLY=1` has been live long enough
that no decimal-writing instance can still be running: the writers read a
schedule, not a document, so a deploy overlap is the only thing this migration
can break.

It deletes nothing it cannot replace. A field whose `…Minor` counterpart is
missing or is not an integer is kept and counted as `incomplete`; a field whose
integer disagrees with it is kept and counted as a `mismatch`. Run the dry run and
expect both counters to be **0** before applying. Anything else is a document to
look at, not a warning to ignore — after this migration the decimal is the only
evidence of what the value used to be.

`walletHolds.amount` is intentionally left decimal. A hold is deleted when it is
consumed and never outlives its 30-minute TTL, so there is no history to retire
and removing a live one only adds a way to lose a reservation.

### Migration procedure (four steps, two deploys minimum)

```
Deploy 1  — writer writes both shapes + `schemaVersion`; readers use defaults
Backfill  — run the script against production (dry-run first)
Deploy 2  — readers switch to the new field; old field still written
Deploy 3  — stop writing the old field (after observing 2 is clean)
Cleanup   — optional script to delete the old field
```

Backfill template (idempotent, batched, safe to re-run):

```ts
// scripts/migrations/NNN-<name>.ts
// Usage: npm run migrate -- NNN-<name> [--dry-run]
import { getApps, initializeApp, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";

const DRY_RUN = process.argv.includes("--dry-run");
const db = getFirestore(initializeApp({ credential: cert(/* service account */) }));

async function run() {
  let cursor: string | undefined;
  do {
    const page = await db
      .collection("requests")
      .where("schemaVersion", "==", 1)
      .orderBy("__name__")
      .limit(400)
      .startAfter(cursor ? db.doc(`requests/${cursor}`) : undefined)
      .get();

    const batch = db.batch();
    for (const doc of page.docs) {
      if (doc.get("migratedAt")) continue;          // idempotent
      batch.update(doc.ref, { schemaVersion: 2, migratedAt: new Date() });
    }
    if (!DRY_RUN && !page.empty) await batch.commit();
    cursor = page.docs.at(-1)?.id;
    console.log(`${DRY_RUN ? "[dry-run] " : ""}migrated ${page.size} docs up to ${cursor}`);
  } while (cursor);
}
```

Operational rules: take a backup immediately before any backfill
(see §2), run in off-peak hours, watch `/api/health` and the Discord alerts during it, and
record the run in the incident log with the exact script version and commit.

---

## 2. Backups and disaster recovery

### What must be backed up

| Asset | Backup mechanism | Owner |
|---|---|---|
| Firestore (all business data) | Nightly JSON snapshot to R2, 30 days (below) | infra |
| Firebase Auth users | included in Firestore exports of the Auth tenant; configure Auth export in console | infra |
| Cloudflare R2 objects | R2 versioning / lifecycle replication | infra |
| Code | GitHub (`main` is always deployable) | dev |
| Secrets | Vercel environment variables + password manager | infra |
| Upstash Redis | **not backed up by design** — ephemeral counters only | — |

PayPal remains the source of truth for captured payments; Firestore only
mirrors it. R2 object loss is recoverable from the source uploader, not from
Firestore.

### What runs today, and the Blaze upgrade

The nightly snapshot runs on the **Spark** plan: `firestore-backup.yml` reads
every collection through the Admin SDK and uploads one gzipped JSON snapshot a
to the R2 bucket the app already uses, keeping 30 days. Each successful upload
records `firestoreBackup` in `system/cronHeartbeats`, so `/api/health` notices a
night the job did not run.

```bash
# on demand, or after a deploy that changed the schema
npm run backup:firestore                    # snapshot now, prune beyond 30 days
npm run backup:firestore -- --dry-run       # read + serialise, upload nothing
```

Repository secrets it needs: `FIREBASE_ADMIN_PROJECT_ID`,
`FIREBASE_ADMIN_CLIENT_EMAIL`, `FIREBASE_ADMIN_PRIVATE_KEY`, `R2_ACCOUNT_ID`,
`R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET_NAME`. Without them the
job fails rather than skipping.

The snapshot is plain JSON with `__type` tags for Timestamp, DocumentReference,
GeoPoint and Bytes, so it can be restored field-for-field rather than
approximately. Verified on 2026-11-28: 16 collections, 121 documents, 15 KB
gzipped, downloaded and decompressed back from R2.

**Prove the restore, not just the upload.** The drill rebuilds a snapshot into
the Firestore emulator and refuses to run without one:

```bash
npx firebase-tools emulators:exec --only firestore --project shipin-e2e \n  "node --experimental-strip-types scripts/backup/firestore-restore.ts \n     --from backups/2026-11-28T17-18-36Z.json.gz"

# restored 121/121 document(s) into 127.0.0.1:8080, 0 failure(s)
```

**On Blaze** the native export is better and can be adopted without touching the
workflow's schedule:

```bash
# 1. Point-in-time recovery (7-day window) — protects against corruption/bad writes
gcloud firestore databases update --database="(default)" --enable-pitr

# 2. Daily scheduled export to a GCS bucket, lifecycle-retained 90 days
gcloud firestore export gs://shipin-backups/$(date +%F) \
  --database="(default)" --collection-ids='*'

# schedule it (Cloud Scheduler -> gcloud firestore export), not from a laptop
```

Point-in-time recovery is the part the R2 snapshot cannot replace — it is
continuous rather than nightly, so a bad write at 14:00 does not cost a day.

**Decision:** the snapshot that runs today is the GitHub Actions workflow
(`firestore-backup.yml`, 30 days in R2). If you adopt the Blaze export above, it
would be owned by Cloud Scheduler, not GitHub Actions: an export needs a GCP
service account with `datastore.importExportAdmin` and bucket write access, and
putting that key in repository secrets would make the backup job a second
production credential to rotate. Verify the export exists in the bucket and that
the Cloud Scheduler job is enabled; the restore drill below proves the R2 path
either way.

### Targets

| Scenario | RPO | RTO | Procedure |
|---|---|---|---|
| Bad deploy | 0 | < 5 min | Roll back the deployment (§3) |
| Bad migration / mass bad write | ≤ 24 h (snapshot) | 30–60 min | Restore the latest snapshot into a new database and repoint the app; Spark has no PITR, so writes after the snapshot are lost |
| Region/data loss | ≤ 24 h (snapshot) | 1–4 h | Import the latest snapshot into a new database, repoint the app |
| Single corrupted document | ≤ 24 h | 15 min | Read the document from the latest snapshot, rewrite it |

### Corruption playbook

1. **Stop the bleeding first.** Roll back the deploy that wrote the bad data,
   or disable the offending API route. A restore that runs while writes
   continue is wasted work.
2. **Bound the damage.** Identify affected collections and the timestamp
   window from the logs.
3. **Restore into a new database**, not over the live one:
   `gcloud firestore import gs://shipin-backups/<date> --database="restore-tmp"`,
   inspect it, then copy the affected documents back.
4. **Reconcile with PayPal** for anything payment-related — Firestore is not
   authoritative for money.
5. **Post-incident:** add the invariant that was violated to
   `firestore.rules` or to the API validator, and add a regression test.

Drill this quarterly: restore the latest export into a scratch project and
verify a known document count and a wallet balance match. An untested backup
is not a backup.

---

## 3. Rollback

**Code deploys are the cheap case.** Vercel keeps every immutable build, so a
rollback is a promotion, not a rebuild — typically under a minute and with no
DNS change.

### Application rollback (fastest)

```bash
vercel rollback                     # promote the previous production deployment
vercel ls shipin                    # or pick a specific deployment
vercel promote <deployment-url>     # promote an older one explicitly
```

Verify afterwards: `curl -s https://shipin-web.contact-shipin.workers.dev/api/health` returns
`status: "healthy"`, sign-in works, and a sandbox payment completes.

### Code rollback (when the bad change is also in `main`)

```bash
git revert <bad-commit> && git push   # reverts via the normal pipeline
```

Never force-push `main` to undo a deploy — the revert must be reviewable.

### Firestore rules rollback

Rules deploy separately from the app:

```bash
git checkout <last-good> -- firestore.rules storage.rules
firebase deploy --only firestore:rules,storage
```

Note the ordering: if a rollback touches both code and rules, deploy the
**code first**, because old code may rely on old rules but new code must not
run against rules that reject its writes.

### Firestore indexes deploy separately

`firestore.indexes.json` is the only place a composite index is declared.
`npm run check:firestore-indexes` fails CI when a query needs an index that is
not declared there, and rejects entries Firestore would refuse at deploy time
(a one-field "composite" index, an index nothing queries). The declarations are
not shipped by the app deploy: Vercel builds the Next.js app and never touches
the Firebase project.

A query whose index is missing does not degrade — Firestore rejects it with
`FAILED_PRECONDITION` and the route returns 500. So the index goes out
**before** the code that uses it:

```bash
npm run deploy:firestore          # firestore:indexes + firestore:rules
```

The CLI waits for index builds to finish, and a build over a large collection is
not instant, so run this ahead of the deployment window rather than during it.

### Environment variables

Changing a Vercel env var requires a redeploy to take effect. Record the
previous values before changing them (Vercel shows history per variable), and
prefer adding a new variable over mutating a live one.

### Data migrations are not rolled back

A code rollback does **not** undo a backfill. Therefore:

- keep each migration idempotent and write its inverse in the same PR;
- never delete the old field in the same deploy that stops writing it;
- if a migration was wrong, roll the code back and run the inverse script
  (or restore the latest snapshot if the data cannot be reconstructed).

### Decision matrix

| Symptom | Action |
|---|---|
| Errors after deploy, data intact | `vercel rollback`, then fix forward |
| New code wrote bad data | Rollback + restore the latest snapshot (Spark has no PITR) |
| Health `degraded` | Read the response body: recent limiter errors, a store-less production boot (`RATE_LIMIT_STORE_OPTIONAL=1`), or App Check enforced without a site key. Requests are still served — the limiter fails **open** — so check the Upstash status page and the Discord alerts, and fix the configuration |
| `/api/health` does not answer 200 | The deployment itself is unavailable (boot crash or platform outage): `vercel logs shipin --since 30m`, then `vercel rollback`. There is no `unhealthy` body state to look for — see §4 |
| Rules reject legitimate writes | Roll back `firestore.rules` alone |

---

## 4. Monitoring and alerting

SLOs, alert thresholds and the alert → procedure map are in
[`monitoring.md`](monitoring.md); the procedures themselves are in
[`runbooks/`](runbooks/) (deploy, rollback, backups, incident). This section is
what is wired and what is still missing.

### Already wired

| Signal | Where | Coverage |
|---|---|---|
| App Check rejection spikes | `src/lib/appCheckMetrics.ts` → Discord webhook | reCAPTCHA quota outages |
| Page views / traffic | none in-app; Cloudflare Web Analytics is the option once it is enabled in the dashboard | audience |
| Core Web Vitals (real users) | the perf-budget workflow; Cloudflare Web Analytics if enabled | front-end latency |
| Rate-limiter health | `GET /api/health` | Redis reachability + error counts |
| Present-state overview | `/admin/status` (admin only) | the labelled view of the same payload, with `pending` separated from `warn` |
| Customer-facing status | `/status` (public) | the same check, in customer language, with no uptime claim |
| Health history | `healthSnapshot` cron → `systemHealthHistory` | one sample per hour, 30-day retention, pruned by the writer; both status pages read it |

### `/admin/status` (operator view)

Renders `/api/health` as labelled rows with a severity each. It exists because the
health verdict deliberately folds things that are not outages into `degraded`:
the India Post tracking feed is unconfigured, so health says `degraded` while
nothing is actually failing. On that page the feed reads `pending` — configuration
owned by the operator — while a stale cron or a Redis outage reads `warn`.

It re-reads the endpoint on every load and shows no history. It is **not** a
customer status page and makes no uptime promise; Sentry and this document
remain the sources of truth for what happened.

### `/api/health` semantics

Public, unauthenticated, and safe for uptime monitors.

| `status` | HTTP | Meaning | Should page? |
|---|---|---|---|
| `healthy` | 200 | Shared store configured, no recent limiter errors, App Check as configured | no |
| `degraded` | 200 | No shared store in production, recent limiter errors, or App Check enforced without a site key | **yes** |

There is no `503` response. The route always answers 200 with the status in the
body: a 503 made load balancers pull a still-serving deployment out of rotation.
A production build without a store refuses to start (`validateProductionRequiredEnv`,
see §5), so a missing store cannot reach this endpoint in a healthy deployment.

`degraded` returns 200 because the site still serves traffic, but a monitor
must inspect the body — alert when `status !== "healthy"`.

### Scheduled job freshness

Every scheduled HTTP job records the time it last finished with a 2xx in
`system/cronHeartbeats`. `/api/health` reports `crons.jobs[]` with
`lastSuccessAt` and `ageMinutes`, lists overdue jobs in `crons.stale`, and
turns `status` to `degraded` when any job is past its interval in
`src/lib/cronHeartbeat.ts` (six missed hourly ticks - raised from three after
GitHub's scheduler proved to starve hourly crons by six to ten hours a day, an
owner call recorded in `src/lib/cronJobs.ts` - and 30 hours for the daily
jobs). This is the only signal for a run GitHub *skipped*: a failed run turns
its workflow red, but a schedule that never fired produces no alert at all.

Since the move to Workers, the eight HTTP jobs are scheduled by **Cloudflare
Cron Triggers** (`apps/web/wrangler.jsonc` → `triggers.crons`), not by GitHub.
Cloudflare runs the Worker's `scheduled` handler, which signs and calls the same
route the workflow used to call (`apps/web/src/lib/cronTriggers.ts`), so the
heartbeat and the HMAC check are unchanged. The interval windows above were
sized around GitHub's starvation and are now generous rather than tight; a job
that reads stale means the Cron Trigger did not fire, which is a real fault
rather than CI scheduling noise.

A job missing from a live heartbeat document counts as stale — it has not run
since heartbeats began. Before any job has reported (a fresh deployment), the
missing fields are reported as `neverRun` without degrading the probe, so a new
environment does not page before its first tick. The Firestore backup is a
script rather than a route, but it writes the same heartbeat after its snapshot
has landed in R2, so a skipped nightly run is reported like a skipped sweep
while a run whose upload failed stays stale instead of claiming a backup.

### Scheduled jobs

The "Schedule" column names the workflow that carries the job's failure
alerting and its `workflow_dispatch` entry point. For the eight HTTP jobs the
trigger is Cloudflare Cron Triggers; the workflow's `schedule:` was removed so a
job does not run twice, and `cron-watchdog` still re-dispatches one whose
heartbeat went stale. `analyticsDrift` and `firestoreBackup` remain scheduled on
GitHub Actions because they are Node scripts, not routes.

| Job | Schedule | Failure signal |
|---|---|---|
| Quote expiry (`expire-quotes-cron.yml` → `POST /api/admin/requests/quotes/expire`) | hourly, GitHub Actions | the run goes red; it posts to the optional `ALERT_WEBHOOK_URL` secret and writes a job summary |
| Notification outbox (`notification-outbox-cron.yml` → `POST /api/admin/notifications/outbox/drain`) | hourly, GitHub Actions | 503 `OUTBOX_DRAIN_INCOMPLETE` when an entry could not be delivered; the row stays queued for the next run, so the red run marks a backlog rather than lost mail. Posts to `ALERT_WEBHOOK_URL` and writes a job summary |
| Wallet ledger invariants (`wallet-invariants-cron.yml` → `POST /api/admin/wallet/invariants`) | daily, GitHub Actions | 409 on any balance/ledger/hold mismatch, any refund that does not add up, or a truncated scan; posts to `ALERT_WEBHOOK_URL` and writes the drift report to the job summary. The sweep reads every collection to the end, so truncation means the wall-clock budget ran out: the response names the collection and the reason, and `WALLET_SWEEP_BUDGET_MS` (with the route's `maxDuration`) is the knob |
| Firestore backup (`firestore-backup.yml` → `npm run backup:firestore`) | nightly 02:40 UTC, GitHub Actions | the run goes red and posts to `ALERT_WEBHOOK_URL`; a *skipped* run leaves `firestoreBackup` in `system/cronHeartbeats` older than 30 hours, which `/api/health` reports as stale |
| Analytics counters (`analytics-drift-cron.yml` → `npm run check:analytics-counters -- --heartbeat=analyticsDrift`) | daily 04:05 UTC, GitHub Actions | migration 009 recomputes `analytics/current`, every month and every customer counter from `requests` and compares field by field, writing nothing; any difference exits non-zero, so the run goes red and posts the drift list to `ALERT_WEBHOOK_URL` and the job summary. A missing summary reports `analytics/current is missing`. A successful check records `analyticsDrift` in `system/cronHeartbeats`, so a *skipped* run goes stale in `/api/health` and the watchdog re-dispatches it; the run also fails if it scanned 0 requests, because a wrong project reads exactly like a clean one. The repair is manual: `npm run migrate -- 009-analytics-counters` rewrites the counters from `requests` |
| Error watch (`error-watch-cron.yml` → `POST /api/admin/errors/watch`) | every 15 min at 9/24/39/54 past, GitHub Actions | 409 `THRESHOLD_BREACH` when `PAYPAL_CAPTURE_ORDER_5XX` or `PAYPAL_WEBHOOK_INVALID_SIGNATURE` reached its threshold in the ten-minute counter window (`ERROR_WATCH_CAPTURE_5XX_THRESHOLD` / `ERROR_WATCH_WEBHOOK_SIGNATURE_THRESHOLD`, default 2; `ERROR_WATCH_EMAIL_THRESHOLD` / `ERROR_WATCH_WHATSAPP_THRESHOLD`, default 1 for the delivery providers; `ERROR_WATCH_STORE_MISSING_THRESHOLD`, default 1, when production is running without a shared rate-limit store); 500 `COUNTS_UNREADABLE` when the shared Redis counters could not be read, because "no breaches" on an unreadable store is how the outage hides. Individual failures also page once per class through `captureServerError`; this page means the *count* crossed its threshold. Thresholds are absolute counts, not a percentage — see the route docblock for why. A clean run records `errorWatch` in `system/cronHeartbeats` || Error watch (`error-watch-cron.yml` → `POST /api/admin/errors/watch`) | every 15 min at 9/24/39/54 past, GitHub Actions | 409 `THRESHOLD_BREACH` when `PAYPAL_CAPTURE_ORDER_5XX` or `PAYPAL_WEBHOOK_INVALID_SIGNATURE` reached its threshold in the ten-minute counter window (`ERROR_WATCH_CAPTURE_5XX_THRESHOLD` / `ERROR_WATCH_WEBHOOK_SIGNATURE_THRESHOLD`, default 2; `ERROR_WATCH_EMAIL_THRESHOLD` / `ERROR_WATCH_WHATSAPP_THRESHOLD`, default 1 for the delivery providers; `ERROR_WATCH_STORE_MISSING_THRESHOLD`, default 1, when production is running without a shared rate-limit store); 500 `COUNTS_UNREADABLE` when the shared Redis counters could not be read, because "no breaches" on an unreadable store is how the outage hides. Individual failures also page once per class through `captureServerError`; this page means the *count* crossed its threshold. Thresholds are absolute counts, not a percentage — see the route docblock for why. A clean run records `errorWatch` in `system/cronHeartbeats` |
| Inspection object sweep (`inspection-object-sweep.yml` → `POST /api/admin/compliance/inspection-objects/sweep?dryRun=false`) | daily 03:10 UTC, GitHub Actions | deletes R2 objects under `inspection/` that no request document references and that are older than the 24-hour grace window; the run goes red on a delete failure and posts to `ALERT_WEBHOOK_URL` as `content` (see below). The R2 token must carry the bucket **List** permission, or the run fails `SWEEP_STAGE_FAILED` / `list_objects` / `Access Denied` and `/api/health` reads degraded — on purpose, because an unreachable sweep lets uploaded evidence outlive the published retention. A *skipped* run leaves `inspectionObjectSweep` stale in `/api/health`, because unreferenced uploads have no document to expire them and this is the only thing that removes them |
| Synthetic checkout (`synthetic-checkout-cron.yml`) | nightly 02:17 UTC, GitHub Actions, against staging | the run goes red and posts to `ALERT_WEBHOOK_URL`; the Playwright report is uploaded as an artifact (`synthetic-checkout-report`, 7-day retention) and the failure logs print the buyer's page state, so an approval failure is diagnosable from the log alone. It **skips with a `::warning::` and a job summary** while its secrets are unset, and the watchdog re-dispatches it from run history when a schedule starves — it records no heartbeat, because it writes staging, not production |

**What proves the wallet rail.** `apps/web/tests/rules/wallet-path.test.ts`
(`npm run test:rules`) seeds a funded wallet with the same helpers the
create-order route writes, drives real `settleMainPayment` and `settleRefund`,
and then runs this sweep through its real handler with a signed cron request. So
the invariant is checked after a settlement, after a replayed capture, after a
refund and after a refused wallet debit — a settlement that debits twice or
consumes a hold without releasing the reservation fails there rather than as a
page a day later.

**Counter write shape.** `analytics/current` is written two ways — migration 009
from a full scan, and settlements/status routes by delta. The two must agree
field for field, or the daily check reports drift on numbers that are correct:

- Nested maps, never dotted keys. `set({ "financials.grossRevenue": x }, { merge: true })`
  stores a field *named* `financials.grossRevenue`, because only `update()` reads
  a dot as a path; the backfill writes a nested `financials` map.
- Month and customer documents are keyed by their document id. An increment does
  not repeat `month`/`userId` inside the document, so the parity check reads the
  id as authoritative.
- `financials.averageOrderValue` is derived (gross revenue over paid orders) and
  is not compared: an increment can move the two numbers it is a ratio of, never
  the ratio itself. Comparing it would fire after every settlement.

`apps/web/tests/rules/money-path.test.ts` drives capture → settlement → refund
against the Firestore emulator and asserts these, so the invariant is checked by
a run rather than by memory. A real PayPal capture needs a payer to approve in a
browser, so the capture *response* stays a fixture; everything after it is real.

`ALERT_WEBHOOK_URL` is configured (Discord, 2026-12-03; delivery verified
with a test post) — failed runs reach the operator instead of only reddening
here.

Not every scheduled workflow belongs in `CRON_JOBS`. A heartbeat answers "is the
production system still being swept?", so it is only worth writing by a job that
reads production data: giving one to a job that does not would report "production
is healthy" on the strength of a test suite passing, and would mean handing
Firestore write credentials to a workflow that deliberately has none.
`nightly-shuffle.yml` runs the local suite with literal `test` credentials and
`provider-contract-daily.yml` talks only to the PayPal sandbox and one `contract/`
object in R2; both redden their run on failure and neither describes production
state, so neither records a heartbeat. `restore-drill.yml` does hold production
credentials but restores into the emulator under a fail-closed guard — it is a
quarterly proof, not a sweep. Adding a heartbeat to any of them starts by
explaining why it should have production write access.

A skip still has to be visible, so `CI_ONLY_SCHEDULES` (in `src/lib/cronJobs.ts`)
lists those workflows with their cadence and the cron watchdog judges them from
the GitHub run history: a schedule with no run inside `staleAfterMs` — two days
for a daily job, nine for the weekly one, a hundred for the quarterly drill — is
re-dispatched exactly like a stale heartbeat job. That needs no credential beyond
the `actions: write` the watchdog already holds. A workflow that has never run
counts as stale; one whose history could not be read does not, because a `gh`
hiccup is not evidence that a schedule starved, and the run goes red only when
*every* lookup failed, so the check cannot be blind without saying so. Renaming or
deleting one of those workflow files fails
`scripts/watchdog/cron-watchdog.test.ts`, which asserts each mapped file exists.

GitHub schedules are best-effort: a run can be delayed or skipped under load, so
`expired: 0` from one run is not proof the sweep is broken — check the run
history. The sweep drains itself (each expired quote leaves the query), so a
missed hour is picked up by the next run without a cursor.

**Observed 2026-12-03:** the starvation is real, not theoretical — both hourly
workflows ran roughly once a day for days (minute-0 and minute-20 slots are
heavily contended), which `/api/health` correctly reported as degraded for
`quoteExpiry` (22 h stale) and `paypalSweep` (13 h stale). Two mitigations are
in place since then:

- The hourly schedules moved off the contended minutes (quote expiry `7 * * * *`,
  outbox drain `23 * * * *`, PayPal sweep `43 * * * *`).
- A **cron watchdog** (`cron-watchdog.yml`, every 15 minutes) reads the same
  heartbeat document `/api/health` reads, re-dispatches any job past its
  freshness window (skipping jobs whose workflow already has a live run), and
  alerts Discord only when it actually recovered something or could not read
  the heartbeats. Healthy checks are silent, so a 15-minute cadence does not
  flood the channel.

  **It called the wrong path for four days.** The step ran
  `node scripts/watchdog/cron-watchdog.mjs`, and the script lives at
  `apps/web/scripts/watchdog/cron-watchdog.mjs`. Every scheduled run died with
  `MODULE_NOT_FOUND` before it read a heartbeat, so the job whose purpose is to
  notice that other jobs stopped running had itself stopped running — and a run
  that fails to start reads exactly like a run that found nothing wrong, unless
  someone opens the log. `npm run check:workflows` now resolves every local
  script a workflow runs against the directory the runner actually uses (the
  step's `working-directory`, else the repo root) and fails on a missing file, so
  the next mis-pathed step is caught in review instead of in production.

### Uptime monitor — configured (UptimeRobot, 2026-12-03)

One check, every minute (UptimeRobot free tier allows 5-minute intervals; 1
minute needs a paid plan), alerting after two consecutive failures:

```
GET https://shipin-web.contact-shipin.workers.dev/api/health
expect: status 200            AND body.status == "healthy"
```

**The monitor must be a Keyword check, not a plain HTTP check.** The endpoint
always answers 200 — even when `status` is `"degraded"` (by design: a degraded
deployment is still serving). A status-code-only monitor therefore never fires
on degradation. Configure the UptimeRobot monitor as type **Keyword**,
keyword `healthy`, alert when the keyword does **not** exist: the healthy body
contains `"status":"healthy"`, and every degraded or failed response omits it.

Point it at the canonical Vercel host (§ `DEPLOYMENT.md` → Domains and
origins), not the Firebase aliases.

### Alerts still missing (backlog)

These are the gaps that the Discord alert alone will not catch. Add in this order:

1. **Payment degradation — done (2026-12-06).** The capture route and the
   webhook now track their failures under one machine code each
   (`PAYPAL_CAPTURE_ORDER_5XX`, `PAYPAL_WEBHOOK_INVALID_SIGNATURE`) through
   `captureServerError`, which pages the operator channel once per class, and
   `error-watch-cron.yml` applies the threshold every 15 minutes: a page when
   either code reaches 2 in the ten-minute counter window.

   **The documented "5xx rate exceeds 2% over 5 minutes" became an absolute
   count, on purpose.** A rate needs a denominator, and the only way to get one
   is a counter write on the hottest money path per request — not worth it for
   an alert, when capture volume is per payment and a 2% rate over five minutes
   reads as "0 or 1 events" almost every night. The absolute threshold is
   stricter at this volume. Revisit when platform request metrics land (item 4
   below); the thresholds are env-tunable without a deploy.

   Each event is **claimed** before it is processed: `paypalWebhookEvents/{eventId}`
   is written inside a transaction first, so two simultaneous deliveries cannot both
   decide they are the first. The claim is released when processing fails (PayPal's
   retry then gets a clean run), and a claim older than two minutes is treated as an
   attempt that died and may be taken over. A marker with no `status` field predates
   this and counts as processed, so a deploy mid-retry does not double-process.

   The webhook also refuses — with `400 MISSING_EVENT_ID` and a `critical` alert
   (`PAYPAL_WEBHOOK_MISSING_EVENT_ID`) — any signed payload that arrives without an
   event id. Such a body cannot be deduplicated, so the retry PayPal sends would be
   processed as a new event. PayPal always sends `id`, so this firing means something
   between PayPal and the route rewrote the payload: treat it as an incident, not as
   noise.
2. **Email/WhatsApp delivery — done (2026-12-06).** `src/lib/mailer.ts` tracks
   an email that did not go out as `EMAIL_PROVIDER_FAILURE` (SMTP send failure,
   or Resend failing with no SMTP fallback configured), and
   `src/lib/whatsapp.ts` tracks a provider 5xx or dropped connection as
   `WHATSAPP_PROVIDER_FAILURE`. Both page the operator channel once per class
   immediately, and the error watch thresholds on them at 1 in its ten-minute
   window (`ERROR_WATCH_EMAIL_THRESHOLD` / `ERROR_WATCH_WHATSAPP_THRESHOLD`),
   because the backlog is explicit: any provider 5xx is delivery a customer did
   not get.

   Two deliberate non-counts: a Resend failure that the SMTP fallback rescued is
   *not* counted — the mail was delivered, and the threshold means undelivered
   mail; and a WhatsApp 4xx (a rejected template or recipient) is not counted —
   that is a caller problem no retry fixes, not an outage.
3. **Redis fail-closed — done (2026-12-06), by four mechanisms that overlap
   on purpose.** Which one fires depends on how Redis is failing:

   - **Configured but failing** (the common outage): the runtime store-outage
     alert pages Discord once a limiter accumulates ten store errors in five
     minutes (`redisRateLimiter.ts`, deduped 30 minutes), and the error watch
     answers `500 COUNTS_UNREADABLE` while the store is unreadable, so the cron
     pages every fifteen minutes too.
   - **Missing in production** (a deploy-time misconfiguration): no store
     errors can accumulate, so the runtime alert cannot fire — the error watch
     checks `getRateLimitStoreStatus()` every fifteen minutes and pages
     `RATE_LIMIT_STORE_MISSING`, because an unmetered deployment is not a state
     to sit in.
   - **`/api/health` degraded for any cause** (missing store, tracking
     placeholder, stale crons, MFA denylist): the UptimeRobot Keyword monitor
     alerts within about two minutes, because a degraded body omits the keyword
     `healthy`.

   The Upstash dashboard remains the provider-side view; nothing here replaces
   it.
4. **Latency budget** — alert when p95 on `/api/paypal/*` exceeds 3 s in the
   platform request metrics.
5. **Synthetic checkout — parked (was live, first full pass 2026-12-07).**
   `synthetic-checkout-cron.yml` proves the money path end to end: it creates a
   real PayPal order through the sandbox API, a sandbox buyer approves it in a
   browser, and the app's own `capture-order` route settles the request — then a
   service-account script verifies the request is actually `paid` with a
   `captureId` on its payment order, because "the API answered 200" and "the
   money settled" are different claims. It cannot spend real money by
   construction: the approval only ever happens on the sandbox domain, which a
   live order cannot be approved on.

   It is **manual dispatch only** now. It used to run nightly against the Vercel
   staging deployment, which was retired with the move to Cloudflare: the product
   has no customers, so a second full stack protected no data while writing real
   sandbox orders and Firestore fixtures — and it silently went stale, so the
   check was validating a build older than production. Run it by hand against a
   staging environment whose PayPal app is in sandbox mode (see DEPLOYMENT.md →
   Staging environment for how to stand one up again); do not point it at
   production, where the fixtures it leaves behind are real documents.
---

## 4a. Moving to another domain

Security keys and passkeys are **not offered** (see the MFA note in §4), so a domain
move no longer invalidates a credential — an authenticator app is unaffected: a TOTP
code is `HMAC(secret, time)` and the `otpauth` entry is labelled `ShipIN Admin:<email>`,
neither of which contains a domain. SMS is not enabled yet either.

What still has to change by hand:

1. `APP_URL` and `NEXT_PUBLIC_APP_URL` point at the new host, then redeploy. They build
   verification and password-reset links.
2. Firebase console → Authentication → **Authorized domains**: add the new host, or
   Google sign-in fails with `auth/unauthorized-domain`.
3. Google Cloud console → the reCAPTCHA Enterprise key behind App Check: add the new
   host to its domain allowlist, or App Check rejects every request.
4. Keep the old host answering with a 301 for a release: in-flight PayPal orders and
   already-sent email links point at it.
5. `APP_ALLOWED_ORIGINS` if the old and new hosts must both be trusted during the
   switch (see `DEPLOYMENT.md`).

Nothing in MFA needs re-enrolling, and `/api/health` has no passkey field to watch.

---

## 4b. "App attestation failed" is usually the bot, not the config (2026-11-28)

**Resolved.** Production App Check is healthy: reCAPTCHA Enterprise reports the key
`6LcdOwku…dQXe9_` as *Protected* on project `shipin-9576a`, with both the front-end
and back-end integrations set up. Nothing in the Firebase or Cloud console needs to
change.

**Why this section exists.** A probe from an automated browser minted a reCAPTCHA
Enterprise token (2.2–2.3 KB, `enterprise.js` and `api.js` both fine) and the
exchange refused it:

```
POST content-firebaseappcheck.googleapis.com/v1/projects/shipin-9576a/apps/<appId>:exchangeRecaptchaEnterpriseToken
403 { "error": { "message": "App attestation failed.", "status": "PERMISSION_DENIED" } }
```

That looks exactly like a misconfigured key, and it is not. reCAPTCHA Enterprise's
scores chart for the same day shows **11 high-risk scores** — those were the probes.
High-risk tokens are refused, real browser sessions score low and pass.

**How to tell the two apart.** Never diagnose App Check with a headless browser: it
is the one client reCAPTCHA is built to refuse, and it will produce a convincing false
positive. In order:

1. **Scores chart**, Google Cloud → reCAPTCHA Enterprise → the key → *Scores*. High-risk
   scores that line up with your probe times mean the probe is the problem. Real users
   appear as low-risk.
2. **A human session.** Sign in on the deployed host and save the settings page — that
   `PATCH /api/profile` is one of only two App Check-verified routes (the other is
   `POST /api/auth/mfa/session`, admin MFA elevation). No banner, no `[app-check] Could
   not obtain a token:` line in DevTools → healthy.
3. **`/api/health`.** A failed mint sends no header, so `appCheck.rejectionsMissingToken`
   climbs while `rejectionsInvalidToken` stays flat. That pattern means the client could
   not attest; a climbing `rejectionsInvalidToken` is the one that points at the key.

**What was ruled out doing it, so nobody repeats the work.** The failure was not the
Vercel domain (it fails from `shipin-9576a.web.app` and `shipin-9576a.firebaseapp.com`
too), not the provider type (the v3 endpoint answers *App not registered*, so the app
is Enterprise and the client is right), and not one bad key (two different keys failed
identically). All of that is consistent with the actual cause: every client that failed
was automation.

**Two traps worth keeping.** A freshly created site key answers `Invalid site key` from
`enterprise.js` for a few minutes while Google propagates it — that is not a broken key,
so don't rotate again on seeing it. And a probe must mint with the site key the deployed
bundle ships, read from the chunks, not the one in `.env.local`: during a rotation those
diverge and the probe then tests the wrong key.

---

## 4c. Requests return 503 "error code: 1102" — Worker exceeded CPU (2026-12-15)

**Symptom.** Every route, including `/api/health`, answers `503` with a plain-text
body `error code: 1102`, while static assets (`/favicon.ico`) still return 200.
It can appear suddenly with no deploy, and the site can look fine again after an
idle period.

**What it means.** Cloudflare killed the invocation for using more CPU than the
account's plan allows. Workers Free allows **10 ms per HTTP request and per Cron
Trigger**; Workers Paid allows 30 s by default. `exceededCpu` in `wrangler tail`
is the confirmation, with `cpuTime` stopped at 10.

**Why it can hide.** Each isolate has a *rollover bank*: unused CPU is banked, and
a fresh isolate starts with a large initial allowance, so sparse traffic succeeds
even when every route is over budget. The bank drains once requests share an
isolate, and then everything fails at once. A single request logging
`cpuTime: 809, outcome: ok` proves nothing.

**Diagnose it.**

```bash
node scripts/measure-worker-cpu.mjs                 # per-route cpuTime + outcome
curl -s https://shipin-web.contact-shipin.workers.dev/api/health -o /dev/null -w "%{http_code}
"
```

Measured floor of this app: cheapest page ~15 ms, `/api/health` ~60 ms, `/status`
~240–450 ms, `/` ~280 ms, cold isolate ~600–800 ms. Read the table in
`docs/postmortems/2026-12-15-worker-cpu-ceiling.md` before assuming a code
change caused it — rolling back one version did not change the outcome.

**What to do.** On Workers Free the app cannot run reliably; request a CPU limit
increase from the dashboard (Manage account → Settings → Limits → Other, since
2026-12-08) and, if refused, move the Next app to a host with a seconds-level
function CPU budget. Do not raise `testTimeout`-style workarounds for this: the
limit is enforced outside the app.

**Status (2026-12-18):** the limit increase was granted — the account-level
override is in place and the incident is closed (subscriptions still show only
R2 Paid; it is not a plan change). Verified with 30 concurrent requests across
`/`, `/status`, `/api/health`, `/pricing`, `/login`: all 200, `wrangler tail`
reported `ok` for all 30 with a max `cpuTime` of **647 ms** (the old ceiling was
10 ms). Cold median 450 ms, warm median 28 ms; the worst observed invocation
leaves roughly 1.5× headroom under the requested 1000 ms. If `1102` ever returns,
start with `node scripts/measure-worker-cpu.mjs` — it means the ceiling moved or
a route grew past it. See
`docs/postmortems/2026-12-15-worker-cpu-ceiling.md` §Resolution.

---

## 5. Rate limiting in production


Two guards, and they behave differently on purpose:

- **Boot:** `validateProductionRequiredEnv()` (called from
  `src/instrumentation.ts`) exits 1 when the shared store is missing in
  production, so a deployment that would limit per instance never starts.
  `RATE_LIMIT_STORE_OPTIONAL=1` is the only opt-out; only the local/CI E2E
  runner sets it.
- **Runtime:** if the configured store becomes unreachable, requests are still
  served — the limiter falls open and counts the error — because an Upstash
  outage must not lock every user out of signing in. `/api/health` reports
  `degraded` (HTTP 200) so the gap stays visible. It never falls back to
  per-instance limits.
- **Development/test:** without Redis the in-memory limiter is used, so local
  work needs no Upstash account.

### 5a. The login risk gate is live and verified (2026-12-28)

Phase 1 (the delay gate, `a7754a6d`) and Phase 2 (the reCAPTCHA Enterprise
assessment waiver, `3dec84b6`) are deployed and verified against production —
not in staging, on the real host.

**Probe evidence (curl, 2026-12-28).** Six rapid `POST /api/auth/login-intent`
calls with one harmless test address produced the designed pattern: 200s while
under the free-attempt allowance, then `429 LOGIN_DELAYED` with `retryAfter`
first growing (2s → 6s) as velocity accumulated and then decaying (6 → 3 → 1)
as the 15-minute window aged. A 429 does not record an attempt, so spacing the
probes out genuinely lets the wait expire — the gate decays, it does not
accumulate toward a lockout. The same 429 bodies carried
`captchaRequired: true`, proving the deployment has
`RECAPTCHA_ENTERPRISE_API_KEY` plus the project id and site key, and the
assessment path is armed.

**Human evidence (real phone, same day).** Five wrong passwords on a real
account fired the delay message; the client auto-waited, minted the invisible
`login_intent` token, and the assessment passed — the operator then signed in
with the correct password without waiting out the window. This is the designed
outcome: the delay is a speed bump for bots, never a lockout for people. A bot
would score low on the assessment, get no waiver, and face the growing delay.
The password itself remains the identity proof and MFA still applies on top.

**If you must disable the waiver.** Unset `RECAPTCHA_ENTERPRISE_API_KEY` in
Vercel and redeploy: the 429 stops advertising `captchaRequired` and the pure
delay gate remains. Never disable it by breaking the assessment call — the
failure direction is no-waiver, so a broken call just means everyone waits.
---

## 6. On-call quick reference

```bash
curl -s https://shipin-web.contact-shipin.workers.dev/api/health | jq
vercel logs shipin --since 30m
vercel rollback                      # last resort, ~30s
npm run backup:firestore -- --dry-run                 # snapshot path reachable
```

Escalation path: payment failures → PayPal status page → Upstash status page

### Upstash outage vs the admin denylist

Admin requests verify the MFA session against a Redis denylist, and that check fails
**closed**: if Upstash is unreachable, the answer to "is this session revoked?" is
unknown, so the session is refused. During a full outage that means every admin is
locked out, including one who signed in a minute ago. `/api/health` names it:

```bash
curl -s https://shipin-web.contact-shipin.workers.dev/api/health | jq .mfaDenylist
# { "mode": "closed", "configured": true, "degraded": false, ... }
```

Two ways through, in order of preference:

1. **Wait it out.** Upstash outages are usually minutes. Elevated sessions are valid for
   12h absolute, so nothing is lost but time.
2. **Open the breaker, deliberately.** With
   `MFA_DENYLIST_DEGRADED_MODE=open` set on the deployment, three consecutive read
   failures open a bounded window (`MFA_DENYLIST_DEGRADED_SECONDS`, default 300s, clamp
   30..3600) in which verifications are allowed without a revocation check. One
   critical alert (`MFA_DENYLIST_DEGRADED_OPEN`) fires when the window opens, a warning
   is logged at most once a minute per accepted session, and `/api/health` reports
   `degraded: true` with `degradedAccepts`. A successful read closes it immediately, and
   when the window expires without one, enforcement resumes and the failure count
   restarts - a duty cycle rather than a switch that stays open.

   **What you are accepting while it is open:** a session revoked *during* the outage
   still works. Sessions revoked before it are unaffected - their entries are in Redis
   already, not in this breaker. Review `degradedAccepts` afterwards and revoke again
   anything that was terminated in the window.
→ Cloudflare status page (`www.cloudflarestatus.com`) for a platform incident.
Record every production incident in the incident log with the timeline, the
rollback decision, and the follow-up test that prevents recurrence; write the
postmortem in `docs/postmortems/`.

## 7. Admin lockout - break-glass MFA reset

Every admin route requires MFA: a TOTP or backup code header, or the short-lived
signed cookie issued by `POST /api/auth/mfa/session` (see `lib/adminAuth.ts`). Security
keys and passkeys are no longer offered, and SMS is not enabled yet, so an
authenticator app plus its backup codes are the only factors an admin can hold.

TOTP secrets and backup-code hashes are stored in `userSecrets/{uid}`, not on the
self-readable `users/{uid}` document. A deployment that predates that split still
has the fields on the profile; `loadTotpSecrets` copies them into `userSecrets` and
deletes the profile copies on the first authenticated API request (or break-glass run).
`firestore.rules` denies the owner's direct read of `users/{uid}` while those fields are
still present, and the browser fetches a safe projection from `/api/profile` instead.
The reset paths clear both stores. For existing deployments, run the one-off backfill so
accounts that never make an API request lose their profile copy too:

```bash
cd apps/web
node --env-file=.env.production scripts/migrations/migration-runner.ts 005-mfa-secrets --dry-run
node --env-file=.env.production scripts/migrations/migration-runner.ts 005-mfa-secrets
```

PayPal refund ids are deduplicated across full and partial refunds through
`paypalRefundTransactions/{stableHash(transactionId)}`. Backfill the ids recorded before
that registry existed (both routes write to it atomically for new refunds):

```bash
cd apps/web
node --env-file=.env.production scripts/migrations/migration-runner.ts 006-paypal-refund-transactions --dry-run
node --env-file=.env.production scripts/migrations/migration-runner.ts 006-paypal-refund-transactions
```

That leaves one gap. `POST /api/admin/users/{uid}/mfa/reset` also requires an
admin who already passed MFA, so **the last admin who loses their authenticator
cannot use it** - and with no backup admin there is no way back into `/admin`.

Prevent it. It takes a minute:

1. Enrol **both** an authenticator app and its backup codes on every admin. The
   gate accepts `X-MFA-TOTP` and `X-MFA-Backup` for exactly this case.
2. Keep a second admin account with its own factors, so the audited reset API
   stays available.

A wrong `X-MFA-TOTP` code counts against the same per-account budget as
enrollment verification: five failures lock TOTP for 15 minutes and the gate
answers `429 MFA_LOCKED` until the window passes. A window that runs out starts
a fresh five-attempt budget, so the account does not drop to one try per window
afterwards. Backup codes and a fresh sign-in with the second factor still work
while it is locked, so a fat-fingered code on a shared screen does not need a
break-glass reset.

Recover it, when prevention came too late. This runs with the service-account key
rather than a session, so it is the same trust level as deploying: anyone who can
run it can already read and rewrite every wallet in the project.

```bash
cd apps/web
node --env-file=.env.production scripts/break-glass/mfa-reset.ts \
  --email admin@example.com --reason "lost authenticator"             # dry run

node --env-file=.env.production scripts/break-glass/mfa-reset.ts \
  --email admin@example.com --reason "lost authenticator" \
  --confirm admin@example.com                                        # apply
```

It refuses a non-admin account (customers have the audited support path), refuses a
`--confirm` that does not match the address, and requires a `--reason`. It
clears the Auth factors and the `mfa.*` fields, revokes refresh tokens, and
writes an `adminAuditLog` entry with action `mfa.break_glass_reset`.

Afterwards the admin signs in, enrols a new factor at the next prompt, and the
address keeps its role. Existing ID tokens stay valid for up to an hour; refresh
tokens are revoked, which stops silent renewal. If nobody expects the reset, treat
it as a breach and follow section 8: rotate the service-account key.

## 8. A customer cannot verify their email

`requireAuth` rejects `email_verified !== true` on every authenticated API route, so
an unverified customer can reach nothing but `/verify-email`. Two exits exist, and
they cover different failures.

### The mail never arrived, or they cannot find it

The verify screen's resend button calls `POST /api/auth/resend-verification`. It
sends through the app's own mailer rather than Firebase's, and enforces a per-account
cooldown (`RESEND_COOLDOWN_SECONDS`, 60s) stored on `users/{uid}`.

A failed send does **not** start the cooldown, so a delivery failure cannot lock the
customer out of retrying the fix for it. A `429` carries `retryAfter` in seconds and
the UI renders the wait instead of inviting another attempt. `ALREADY_VERIFIED` means
the link was clicked elsewhere: the screen reloads the user record and moves on.

### The link does not expire

The mail carries `https://<APP_URL>/verify-email?token=<uid>.<signature>`, signed with
`EMAIL_VERIFICATION_SECRET` (falling back to `MFA_SESSION_SECRET`). Firebase's own
verification link is bounded by a project setting, and an expired link costs a resend,
a mail and the same support question again; this one works whenever the customer gets
to it.

The trade is contained, and the invariants are worth knowing when reading an incident:

- the signature covers the uid, the address and a per-account version, so a link
  cannot be forged, retargeted at another account, or used against a new address;
- redeeming bumps `users/{uid}.verificationTokenVersion`, which retires that link and
  every earlier one. That is what makes it single-use: an archived or forwarded email
  stops working once it has been used;
- nothing token-like is stored, so a Firestore read cannot be turned into a working
  link, and re-sending costs one mail and no writes beyond the cooldown stamp;
- the page redeems the token with a POST after load, not on the navigation, so a mail
  scanner or link preview cannot spend a single-use link before the customer clicks.

The response names which kind of link was sent: `link: "permanent"` normally, or
`"expiable"` when no signing secret is configured and the app fell back to Firebase's.
A customer reporting a dead link on a `"permanent"` deployment means the link was
already used or the address changed - ask them to request a new one rather than
looking for an expiry setting.

### They no longer have access to that mailbox

A resend cannot help, and asking them to create a new account loses their orders,
their wallet balance and their history. An admin can verify the address directly:

```bash
curl -X POST "$PRODUCTION_URL/api/admin/users/<uid>/verify-email" \
  -H "Authorization: Bearer <admin id token>" \
  -H "Content-Type: application/json" \
  -d '{"reason":"customer lost mailbox access, verified by phone 2026-03-04"}'
```

This bypasses a security control, so it is guarded rather than convenient:

- the caller must be an admin **and** have passed the MFA gate (`requireAdmin`);
- `reason` is required (3-200 characters) and is written to `adminAuditLog` with the
  actor uid under the action `user.email.verify_override`;
- an account that is already verified answers `409 ALREADY_VERIFIED` - a repeat is a
  mistake worth surfacing, not a silent no-op;
- the address itself is never changed. Verification says "we accept this address", it
  does not swap it for another.

The response sets `tokenRefreshRequired: true`, because the customer's cached ID token
keeps `email_verified: false` until it refreshes (up to an hour). Tell them to sign out
and back in if they do not want to wait.

### Afterwards

Check `adminAuditLog` for the override. If the same `uid` appears twice, the mailbox
really is gone and the address on the account should be changed deliberately rather
than bypassed again.

### Deleting a throwaway account

An account created to exercise a flow (a test signup, a scratch customer) can be
removed from `/admin/users` - the row's **Delete** action opens a confirmation panel
asking for a reason and for the account's address to be typed out.

```bash
curl -X POST "$PRODUCTION_URL/api/admin/users/<uid>/delete" \
  -H "Authorization: Bearer <admin-id-token>" \
  -H "X-MFA-TOTP: <code>" \
  -H "content-type: application/json" \
  -d '{"reason":"throwaway checkout test","confirmEmail":"test-buyer@example.com"}'
```

It is refused on purpose in four cases:

- `CANNOT_DELETE_SELF` - the account making the call;
- `TARGET_IS_ADMIN` - an administrator, so the console cannot delete its own owner;
- `EMAIL_CONFIRMATION_MISMATCH` - the typed address is not the account's address (the
  server compares it, so a request that skips the form still fails);
- `ACCOUNT_HAS_HISTORY` - any order, wallet entry, wallet hold or wallet document
  exists. Those accounts go through the customer's erasure flow, which anonymises and
  keeps the financial records required for accounting and tax.

The Auth user is deleted **last**, after Firestore is clean: a half-deleted account is
recoverable, a login with no profile and no trace is not. The action is recorded in
`adminAuditLog` as `user.account.delete` with the reason, the address, and the count of
documents removed.

## 9. Personal data breach response

The regulator clock starts when a ShipIN person becomes aware of an incident, not
when the post-mortem starts, and the clocks are not the same length: CERT-In wants
a cyber incident within six hours of noticing, DPDP wants the Board and each
affected Data Principal intimated without delay (with the detailed Board report
within 72 hours), and GDPR allows 72 hours to the supervisory authority.

1. **Contain first (0–1h).** Rotate the exposed credential, revoke the session,
   or disable the route. Never delete logs or Firestore documents while
   investigating — the register needs them.
2. **Record the incident.** `POST /api/compliance/breach` as an admin
   (`src/lib/compliance/breach.ts` keeps the register: severity, timeline, data
   categories, affected users). Set `cyberIncident: true` when the event is also
   a cyber incident (unauthorised access, malware, an exposed credential) — that
   is what starts the CERT-In clock. The register fixes both deadlines at
   creation: `boardReportDueAt` (72 hours) and `certInReportDueAt` (6 hours).
   An incident without a register entry is an incident that cannot be reported
   accurately.
3. **Scope it (1–24h).** Which collections and fields were reachable? Use the
   `logRightsRequest` trail and Firestore audit fields to bound the affected
   user ids. Do not sample: enumerate.
4. **Decide reportability (by 24h).** DPDP has no risk threshold: every personal
   data breach is intimated to the Board and to each affected Data Principal. The
   risk to rights and freedoms — credentials, payment identifiers, addresses,
   inspection photos — decides only the GDPR notices. Write the decision and its
   reasoning down either way.
5. **Notify (without delay, not at the deadline).** The wording lives in
   `src/lib/compliance/breachFiling.ts`; each builder returns a `missing` list,
   and a draft with anything missing is not ready to send.
   - **Affected Data Principals** — `buildDataPrincipalBreachNotice()`, sent
     through their account or the contact they registered, in plain language:
     what happened, what it means for them, what was done, what they can do, and
     the named contact below (r.7(1)).
   - **Data Protection Board of India** — `buildBoardInitialIntimation()` without
     delay (nature, extent, timing, location, likely impact), then
     `buildBoardDetailedReport()` within 72 hours, or the longer period the Board
     allows on a written request. File through the channel the Board prescribes
     and put the acknowledgement reference in `filing.notes`.
   - **CERT-In** — only when `cyberIncident` is true: report through the incident
     form at `cert-in.org.in` within six hours of noticing it. Separate duty,
     separate clock, separate authority from the DPDP notices.
   - **GDPR/UK GDPR** — where it applies: supervisory authority within 72 hours
     where there is a risk to rights, and affected individuals without delay
     where the risk is high.
6. **Rotate and fix.** The credential rotated in step 1 stays rotated. Add the
   regression test that would have caught it.
7. **Close the entry** with the filing timestamps and the fix reference. Record
   each one as it happens, not retrospectively:

   ```bash
   curl -X PATCH "$PRODUCTION_URL/api/compliance/breach" \
     -H "Authorization: Bearer <admin-id-token>" \
     -H "X-MFA-TOTP: <code>" \
     -H "content-type: application/json" \
     -d '{"breachId":"<id>","filing":{"boardIntimatedAt":"2026-03-01T06:30:00Z","principalsNotifiedAt":"2026-03-01T07:10:00Z","certInReportedAt":"2026-03-01T08:00:00Z"}}'
   ```

   `filing.boardDetailedReportAt` and `filing.boardExtensionGranted` complete the
   set. `GET /api/compliance/dashboard` reports `hoursUntilBoardReport`,
   `boardReportOverdue`, `certInOverdue` and `complete` from these fields; an
   overdue flag means the register has no record of the filing, not that it did
   not happen. The register is the evidence of compliance; a closed entry with
   timestamps is worth more than a perfect narrative.

**The Rule 7 contact.** r.7(1)(e) requires the notice to name a person able to
respond on ShipIN's behalf, not just a support address. The published route stays
`contact.shipin@gmail.com`, but the notice must also carry the name of the person on
call for that incident, and the same name goes in `filing.notes`. If no one is
named, the notice is not ready to send.

Never state in public copy that a breach did not happen, or that data "may have"
been accessed, before step 3 is complete.

## 10. Retention purge (Privacy Policy §8)

`POST /api/admin/compliance/retention/purge` enforces the retention table on the
privacy page. Before this existed the periods were published but nothing applied
them: every inspection photo and support transcript was kept forever.

- **Schedule:** `.github/workflows/retention-purge.yml`, daily at 02:40 UTC.
  Same `CRON_SECRET` timestamp + HMAC scheme as the quote sweep; the endpoint is
  `public` in `routeAuth.ts` because GitHub Actions has no Firebase session.
- **Deletes:** R2 objects referenced by `warehouse.inspectionPhotos`,
  `warehouse.inspectionVideos`, `warehouse.photos` and `warehouse.shippingLabel`
  for requests delivered more
  than 24 months ago (then clears those pointers and stamps
  `retention.photosPurgedAt`); `supportTickets` documents — with their
  `supportMessages` — resolved more than 24 months ago.
- **Never deletes:** orders, invoices or payment records (8-year legal period),
  a reopened ticket (`status` is not `resolved`), or anything whose timestamp
  cannot be parsed. A parse failure must not become a deletion.
- **Storage failures:** if R2 reports a per-key error, the pointers stay, so the
  next run retries instead of leaving unreferenced objects behind.
- **Audit:** every run writes one `adminAuditLog` row
  (`compliance.retention_purge`) naming the cutoffs, the published retention
  periods, the per-collection counts, each pass state and the failure if there
  was one — including a run that deleted nothing, so "nothing was eligible" is
  distinguishable from "the job never ran". It is written before the cursor
  advances, so a failed state write cannot hide deletions that already happened.
- **Paging:** each run handles 50 documents per collection and keeps its position
  in `system/retention`. When a page comes back short the cursor is removed, so
  the next run starts a fresh pass from the oldest record.

Manual check against production:

```bash
TS=$(date +%s%3N)
SIG=$(printf '%s|' "$TS" | openssl dgst -sha256 -hmac "$CRON_SECRET" | sed 's/^.* //')
curl -sS -X POST -H "x-cron-timestamp: $TS" -H "x-cron-signature: $SIG" \
  "$PRODUCTION_URL/api/admin/compliance/retention/purge"
```

The response reports `photos` and `support` counts plus `passComplete`. An empty
run with `scanned: 0` on both is the healthy steady state; a run where
`objectsFailed` keeps growing means R2 credentials or bucket policy are wrong.

## 10a. Inspection clip uploads fail in the browser, not the server (R2 CORS)

Clips are PUT from the browser to a presigned R2 URL (`/api/r2/upload-url`), so
the bucket needs a CORS rule allowing `PUT` from the site origin with
`Content-Type` in the allowed headers. The rule lives in Cloudflare and nowhere
in this repository; it is documented in `DEPLOYMENT.md` →
*Cloudflare R2 bucket setup*. A new environment can be fully provisioned —
credentials valid, routes deployed, panel rendered — and still have every clip
upload fail, because the browser refuses the request before it is sent.

**What the failure looks like**

| Signal | Meaning |
| --- | --- |
| Toast: "Unable to upload the inspection clip. The upload could not reach storage." | The presigned PUT was blocked. CORS, not credentials |
| Browser console: `blocked by CORS policy` on `…r2.cloudflarestorage.com/…` | The rule is missing or the origin is not listed |
| No new object under `inspection/<requestId>/` | Confirms nothing was written; the request document is unchanged, so there is no half-recorded clip |
| `/api/r2/upload-url` answers 200 with a `key` and `uploadUrl` | The server side is healthy — the failure is downstream of it |

**What it is not.** A 500 from `/api/r2/upload-url` ("Unable to prepare the video
upload.") is a credential or signing problem and affects presigned reads too; a
`400 VIDEO_NOT_UPLOADED` from the append route means the PUT reached a different
key than the one recorded. CORS never produces either.

**Verification is only meaningful from a browser.** `curl` bypasses CORS
entirely, so a scripted PUT plus a successful append HEAD will happily record a
clip that the admin panel cannot upload. Use the panel, or run the preflight
check against the bucket:

```bash
cd apps/web
npm run check:r2-cors -- --origin https://shipin.example.com
```

It exits non-zero with the rule to paste when the origin, `PUT` or `Content-Type`
is missing from the response, and passes silently otherwise. Add
`http://localhost:3000` to the rule for local work.

Photos are unaffected: `/api/r2/upload` proxies those bytes through the function,
so no preflight is involved. Reads are unaffected too — the presigned GET is
loaded by `<img>`/`<video>`, which do not require CORS.

## 10b. Unreferenced inspection objects (uploads with no document)

A clip or photo is written to R2 before it is recorded on a request, so there is
a window — and a failure mode — in which an object exists with nothing pointing
at it: the browser PUT succeeded and the append call never ran, or a rejected
upload's delete failed. The retention purge works from documents, so it can
never see these, and they would sit in the bucket forever. That is a breach of
the 24-month storage period and of the erasure promise, not merely a cost.

**What removes them:** `.github/workflows/inspection-object-sweep.yml`, daily at
03:10 UTC, calling `POST /api/admin/compliance/inspection-objects/sweep` with
`?dryRun=false` and the same `CRON_SECRET` timestamp + HMAC scheme as the purge.

**Rules that make the deletion safe, in order:**

- **24-hour grace** (`INSPECTION_ORPHAN_GRACE_MS`): a presigned PUT lives five
  minutes and an append follows immediately, so anything younger than a day is
  treated as an upload still in progress.
- **"Referenced" means the exact key is listed** in `warehouse.inspectionPhotos`,
  `warehouse.inspectionVideos`, `warehouse.photos`, `warehouse.packingPhotos` or
  `warehouse.shippingLabel` — read through the same `collectPhotoKeys()` the
  purge uses. A request document merely *existing* is not enough: an upload that
  was never appended belongs to a real request and is exactly what this finds.
- **Bounded walk**: at most four pages of 250 keys per run, resuming from a
  cursor in `system/inspectionObjectSweep`; the cursor is cleared when a pass
  completes, and is **not advanced when a delete fails**, so the same page is
  retried instead of walked past.
- **Dry run by default**: `?dryRun=false` is required to delete, so a manual call
  without it only reports. Each run writes one `adminAuditLog` row
  (`compliance.inspection_object_sweep`) with the counts, the page count, the
  cursor state and whether it was a dry run.

- **Lifecycle rule backstop**: An R2 bucket lifecycle rule on the `inspection/`
  prefix expires objects after 730 days (24 months), the published Privacy Policy
  retention period. This is a complementary backstop to the daily sweep — it
  does not delete live referenced objects, but guarantees that anything the sweep
  misses (a failed delete, a skipped cron run, a bucket restored from backup)
  cannot accumulate past the retention period. Configure it in the Cloudflare
  dashboard (R2 → bucket → Settings → Object lifecycle rules) or via the S3 API:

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

  Because the lifecycle rule is age-based and not reference-aware, it only
  kicks in at 24 months — well after the sweep has had many chances to reclaim
  the object. It never deletes live inspection photos or clips, which are always
  referenced by a request document and are also covered by the daily sweep once
  the request is purged.

Manual dry run against production:

```bash
TS=$(date +%s%3N)
PATHNAME=/api/admin/compliance/inspection-objects/sweep
SIG=$(printf '%s|' "POST|$PATHNAME|$TS|" | openssl dgst -sha256 -hmac "$CRON_SECRET" | sed 's/^.* //')
curl -sS -X POST -H "x-cron-timestamp: $TS" -H "x-cron-signature: $SIG" \
  "$PRODUCTION_URL$PATHNAME"
```

The response reports `scanned`, `tooYoung`, `candidates`, `referenced`,
`orphans`, `deleted`, `failed` and `orphanKeys` (first 50). A healthy steady
state is `orphans: 0`; a number that keeps growing means the append step is
failing in the browser — check the CORS rule in §10a before treating it as a
storage problem.

## 11. Credential rotation

The monthly `credential-rotation-check` workflow reads this table. A credential
with no date is reported as unrecorded and does not fail the job; only a listed
`Next due` date in the past fails it.

| Credential | Used by | Cadence | Last rotated / set | Next due |
| --- | --- | --- | --- | --- |
| PAYPAL_CLIENT_SECRET | PayPal REST OAuth and captures | 90 days | Not recorded | — |
| R2_ACCESS_KEY_ID | R2 uploads and presigned reads | 90 days | Not recorded | — |
| R2_SECRET_ACCESS_KEY | R2 uploads and presigned reads | 90 days | Not recorded | — |
| CRON_SECRET | Cron workflows (quote expiry, PayPal reconcile, sweeps, retention purge) | 90 days | 2026-11-14 | 2027-02-12 |
| FIREBASE_ADMIN_PRIVATE_KEY | Firebase Admin SDK and staging E2E | 90 days | Not recorded | — |

The Admin SDK key's *account* matters as much as its age: it must belong to
the least-privilege runtime account, not the App Engine default or an
Editor-role account — see docs/runbooks/least-privilege-service-account.md
for the target role set and the cutover procedure.

## Payment reconciliation — running it by hand

The nightly cron (`paypal-reconcile-cron.yml`, 03:10 UTC) is the normal path.
To run it on demand, from a machine with `gh` logged in:

```bash
gh workflow run paypal-reconcile-cron.yml
gh run list --workflow=paypal-reconcile-cron.yml --limit 1
gh run view <run-id>            # green = HTTP 200 = no drift
```

The workflow signs the request with `secrets.CRON_SECRET`; nothing needs to be
pasted anywhere. A red run is either **drift** (HTTP 409, body lists the
entries — the job also pages `ALERT_WEBHOOK_URL`) or the endpoint failing.

The verdict is persisted, so it can be read after the fact without the logs:

```
system/paymentReconciliation
  lastRunAt, windowDays, cutoff,
  checked:  { completedOrders, paypalPaidRequests, completedTopups, pendingTopups },
  checkedTotal, noActivity,          # noActivity: the window held no wallet activity
  driftCount, carriedForward, driftTruncated, drift: []
```

**Read `noActivity` and the `checked` counters, not just the status.** A run over a window with
no wallet activity reports `driftCount: 0` and checks 0 documents — the pipeline
works, but nothing was proven about money. That is a smoke test; the real check
is a green run whose window contains wallet payments.

**What the reconciler does not see.** This job compares PayPal charges against
request state. It never reads the wallet ledger, so wallet-side semantics are
invisible to it by design — the ledger sweep (`/api/admin/wallet/invariants`)
owns balance-vs-ledger, and the intent check below.

**Arithmetic and intent are two questions.** Balance-equals-ledger proves money
that moved is accounted for; it cannot say whether a request *should* have been
closed as refunded. So the sweep also reads every request marked `refunded`
(equality query on `status`, one page at a time) and compares what the request
says was returned — `partialRefunds[].amount` plus the completed
`refundRequest.amount` — against `payment.amountPaid`. Two outcomes:

- `refund_total_mismatch` — marked refunded, returned less than paid. The customer
  was closed out short and every other check is green.
- `refund_exceeds_payment` — returned more than paid.

Both name the request in `drift[].requestId`, so the response says which one to
open. A request with no payment, or one not marked `refunded`, is not judged: a
partial refund in progress has not closed the request, and a comped request took
no money to return.

**The one exception is a documented waiver.** When a closure without money is an
owner decision, the request carries `refundDecision: { kind: "waived", decidedBy,
decidedAt, reason }`, and the sweep counts it in `checked.waivedRefunds` and
names it in `waivedRequests` instead of flagging it. It stays visible — a waiver
is a fact about the business, not a silence the sweep should learn to keep — and
a `kind: "waived"` written without a `decidedAt` does not count: it is flagged
like any other mismatch.

`apps/web/tests/rules/refund-overlap.test.ts` leaves a request in exactly that
state and asserts the sweep reports it with the right `kind` and `requestId`.

The blind spot both jobs share, and how it is handled: an admin credit issued
while the customer had a refund pending (`force: true` on
`POST /api/admin/wallet/credit`). If that credit **covers the refund's wallet
share**, the route records the share as returned on the request
(`refundRequest.walletStatus: "completed"`, `walletCreditSource: "admin_credit"`)
in the same transaction as the money, and the audit row names the refund
(`detail.linkedRefundId`, `detail.refundWalletPortionCredited: true`). Settling
the refund then credits nothing for the wallet, so the customer is made whole
once: paid `walletAmount + paypalAmount`, back `walletAmount` by the credit and
`paypalAmount` through PayPal. `apps/web/tests/rules/refund-both-portions.test.ts`
drives exactly that, and fails if the link is removed.

A credit **smaller** than the wallet share stays unlinked on purpose: it is a
goodwill amount, and the refund still pays the share it fixed. That combination
is a deliberate gift, not a double refund — and it is the one case where the
balance can legitimately exceed what the customer paid. Both write an audit row
with `detail.pendingRefundAcknowledged: true`; when a balance looks doubled after
a refund, grep `adminAuditLog` for that flag and check whether `linkedRefundId`
was recorded before assuming a settlement bug.

**Partial refunds.** An accepted `partialRefundOffer` is the same hazard through
a different field, and an advisory that only queried `refundRequest.status` could
not see it — the admin got no warning at all, and `/partial-refund/complete` then
paid the wallet portion on top of the credit. The credit route now queries both
and needs `force: true` for either, naming the amount the completion would add
(`detail.duplicateWalletAmount`, plus `detail.partialRefundIds`).

It does not link a partial refund the way it links a full one: a partial's wallet
split depends on what earlier partials already returned, so there is no fixed
share to mark returned, and marking one would under-refund. The control is the
acknowledgement and the number — the gift stays a gift, the refund still pays its
own share, and the audit row records both.

**One request, two refund rails.** `remainingRefundable` nets prior partials out
of every *amount* decision, which makes "partial, then full" return exactly what
is left. What it cannot do is stop the rails crossing, because both leave the
request in a state the other accepts — a partial leaves it `purchased`, a full
refund leaves `refundRequest` open. Two refusals close that:

- `/partial-refund/complete` answers 409 `REQUEST_ALREADY_REFUNDED` when the
  request is already refunded, and 409 `FULL_REFUND_PENDING` while a full refund
  is open. The full refund claims everything remaining, so paying the partial too
  returns the same money twice.
- `settleRefund` recomputes what is left and answers 409 `REFUND_AMOUNT_CHANGED`
  when a partial refund was recorded after the refund was raised, because its
  amounts were fixed before that partial existed. The message says to raise the
  refund again, which recomputes from the same `remainingRefundable`.

Both are fail-closed: they refuse and move nothing, because the amount that
*should* be paid has changed and only a human knows which refund they meant.
`apps/web/tests/rules/refund-overlap.test.ts` drives all four orderings through
the real routes and asserts the total returned never exceeds what was paid.

Locally, the same call needs a real `CRON_SECRET` (the value in `.env.local`
is empty on purpose — the deployment's is a repository secret):

```
POST /api/admin/payments/reconcile?days=30
x-cron-timestamp: <epoch ms>
x-cron-signature: HMAC-SHA256(secret, "POST|/api/admin/payments/reconcile?days=30|<epoch ms>|")   # body is empty; the signature binds the method and path, so a captured signature only works for this exact request
```

An unset secret answers `500 CONFIG_ERROR`, a wrong one `401 UNAUTHORIZED` —
both fail closed.

---

## 12. Error tracking with Sentry (2026-12-28)

Sentry captures errors from the server, browser and edge runtimes into the
`shipin-web` project (org `shipin`). It joins the Discord alerting pipeline —
it does not replace it: Discord pages on explicitly captured server errors,
Sentry holds the full picture (grouping, releases, trends, browser errors).

**What is wired.**

- Init is gated per runtime: server via `instrumentation.register`
  (`NEXT_RUNTIME === "nodejs"`), edge the same way, browser via the
  `NEXT_PUBLIC_SENTRY_DSN` inlined build. A missing DSN is a silent no-op,
  never a crash.
- `instrumentation.ts` exports `onRequestError` — without it Next.js never
  forwards unhandled route errors, and the tracker only sees boot-time and
  explicitly captured errors. If thrown route errors stop appearing, check
  that export first.
- PII redaction runs in every `beforeSend`: emails and bearer tokens are
  stripped from messages and exception values, `Authorization`/`Cookie`
  headers are dropped, and secret-shaped breadcrumb and cookie keys are
  filtered server-side.
- Server events carry a `requestId` tag from the open request scope, so a
  Sentry issue and its structured log line are joinable. Raw unhandled throws
  at the framework boundary read `none` — the scope is not open there.

**What notifies.**

- The default Sentry alert rule notifies on **new high-priority issues**.
  Priority is earned: uncaught exceptions rank High and notify; synthetic
  `captureMessage` probes rank Low and do not. If real errors seem to stop
  notifying, check the issue's priority before suspecting the rule.
- Notifications go to the project members' email (currently
  `contact.shipin@gmail.com`).

**First response to a Sentry issue.**

1. Read the title, culprit and `environment` tag — production vs preview
   changes urgency.
2. Copy the `requestId` tag (when present) and grep the platform logs for it;
   the structured log line has the same id and more context.
3. Check the `release` tag against the deploy history: it is the commit SHA,
   so the introducing deploy is one `git log` away.
4. Exception events carry `handled = no` for crashes and `handled = yes` for
   caught-and-reported ones.

**Boot diagnostics in `/api/health`.**

The `sentry` block reports more than presence:

- `booted: false` means the init module never ran in that runtime — an import
  or instrumentation problem, not a configuration one.
- `dsnFingerprint` is the first 8 hex of a SHA-256 of the DSN. Compare it
  against the known-good value (`d5533633` while the current DSN is in use;
  recompute after any rotation) to catch a mistyped paste in a hosting
  dashboard, which otherwise passes every presence check while every event
  silently fails to send.

**Source maps.** Production frames stay minified until `SENTRY_AUTH_TOKEN`
(+ `SENTRY_ORG`, `SENTRY_PROJECT`) is set in the build environment; the build
then uploads maps automatically and `sourceMapsEnabled` flips to true. The
upload is skipped, never fatal, when the token is absent.

State (2026-12-02): **fully wired and deployed.** `SENTRY_ORG=shipin`,
`SENTRY_PROJECT=shipin-web` and `SENTRY_AUTH_TOKEN` are set in Vercel
(production + preview; deliberately not development — local builds don't
upload). The Sentry wizard ran once to mint the token (stored in the
gitignored `.sentryclirc`, never committed); its build-script changes were
reverted — the integrated path needs no separate CLI step:

- `withSentryConfig` injects Next's `compiler.runAfterProductionCompile`
  hook, which — after Turbopack compiles — creates the release, injects
  Debug IDs into `.next`, and uploads the source maps. Verified live: the
  release for the deploy SHA was created by the build with 20 commits
  linked by the GitHub app, and the deployed chunks carry
  `//# debugId=` markers.
- The wizard's `sentry:sourcemaps` script + root `@sentry/cli` dependency
  were removed as redundant (and its `.next` path was wrong at the repo
  root); `@sentry/cli` remains available transitively through
  `@sentry/nextjs`.
- `instrumentation-client.ts` exports `onRouterTransitionStart` (the SDK's
  build-time ACTION REQUIRED), so client-side navigations produce spans.

To verify end to end: open any production issue and check the stack frames
read as TypeScript filenames, or check the project's Settings → Source Maps
page for the artifact bundle of the latest release.

URLs in events are scrubbed too: `src/lib/sentryUrlScrub.ts` redacts
credential-shaped query parameters (oobCode, token, signatures, ...) in the
client, server and edge `beforeSend` hooks, so pages like /verify-email and
/api/notifications/unsubscribe -- which carry live credentials in their
query strings -- cannot leak them into an issue.

**Verified (2026-12-02, same day):** the Source Maps page shows 1,534
artifacts associated with the production release of `923f7210` — the upload
side is proven. The near-empty 51-byte maps next to the 1.5 KiB route
wrappers under `~/app/` are expected (stubs get stub maps); the entries that
matter are the `~/static/chunks/*.map` files next to the real client chunks.

**Re-verified (2026-12-03, release `55324324`):** again 1,534 artifacts,
uploaded at the same minute the Vercel build log shows
`runAfterProductionCompile` completing — the full set uploads identically on
every build, no partial uploads. The deployed chunks carry the matching
`//# debugId=` markers (checked in the live bytes of the 510 KB client
chunk). Vercel serves `.map` requests a 403 by design: original source stays
private, and browser errors resolve against Sentry's uploaded copies via
debug IDs, never the public URLs. Gotcha: the Source Maps page search
matches FILE NAMES only, and Turbopack names maps with opaque hashes (the
map for chunk `3cjwf1q_0aoq3.js` is `28gonnbw4mtin.js.map`) — searching
"chunks" finds nothing even with 1,534 maps present. Search the chunk hash,
or clear the filter and sort by size.

**Session Replay.** The browser records sessions into Sentry so an error can
be replayed. Sentry defaults mask all text and inputs and block all media, so
replays show structure and interaction, not typed customer content. Since
2026-12-03 the steady-state rate applies (`replaysSessionSampleRate: 0.1`) —
the validation window (every session at 1.0) confirmed replays work end to
end, including source-map resolution. Sessions that hit an error are always
recorded. The client init lives in `instrumentation-client.ts` —
the file Next.js loads natively; the old `sentry.client.config.ts` convention
is webpack-era and Turbopack never injected it, which is why the browser side
of Sentry was silently absent from early builds.

**Agent tracing (AI monitoring): N/A.** The application makes no model calls
— no AI SDK in the dependencies and no LLM code paths — so there are no AI
spans to instrument, and adding the integrations now would be dead code. When
an AI feature lands: SDK v11+ auto-instruments the popular AI SDKs (OpenAI,
Vercel AI SDK, Anthropic) out of the box with tracing enabled, and
Conversations group multi-turn chats via a stable conversation id. Revisit
alongside the playbook's AI rows — untrusted retrieved content, scoped
queries, and per-user spend caps all re-open with the first model call.

**Deliberately not done** (playbook Layer 14 gaps): SLO dashboards, alert
thresholds beyond the defaults, and a customer-facing status page — revisit
if uptime becomes a promise.
