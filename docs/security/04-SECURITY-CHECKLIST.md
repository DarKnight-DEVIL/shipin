# 04 — Security checklist

The pre-deployment and recurring checklist. Two kinds of item:

- **[code]** — verified in the source; re-verify after changes that touch the
  named files. These are the ones an audit or a refactor can silently break.
- **[operator]** — done in a console or a secret store; the code can only
  remind you. These are the ones that rot quietly.

## Before every deploy

- [ ] **[code]** Every new route is classified in `src/config/routeAuth.ts` and
  appears in `src/config/apiRoutes.generated.ts` — `npm run gen:api-routes`,
  then `npm test` (the manifest test fails on a stale list).
- [ ] **[code]** New route bodies are zod-validated via `src/lib/validation.ts`
  with bounded lengths; no raw `await request.json()` reaching business logic.
- [ ] **[code]** Admin routes call `requireAdmin` as their first act
  (`src/lib/adminAuth.ts`); customer routes use the gate in `src/lib/auth.ts`.
- [ ] **[code]** Money writes run inside a transaction and carry an idempotency
  key (`src/lib/idempotency.ts`); amounts go through `src/lib/money.ts`, never
  raw floats.
- [ ] **[code]** New Firestore access has rules written in the same change, with
  tests in `tests/rules/` — `npm run test:rules` (needs a JDK).
- [ ] **[code]** Any new client-side collection read has an owner-scoped rule;
  any new admin-only collection denies customer reads explicitly.
- [ ] **[code]** New outbound HTTP goes through `src/lib/http.ts`
  (`fetchWithTimeout`), never bare `fetch`.
- [ ] **[code]** New user-controlled strings rendered anywhere are React-escaped;
  if `dangerouslySetInnerHTML` is unavoidable, the producer escapes `<`
  (see `src/lib/seo/structuredData.ts`).
- [ ] **[code]** Logs never receive raw emails/tokens — the redactor covers
  known keys, so a new sensitive field needs a key match added
  (`src/lib/logger.ts`).
- [ ] **[code]** Admin state changes call `recordAdminAudit` with a reason where
  the action bypasses a control (`src/lib/adminAudit.ts`).
- [ ] **[code]** Gates green: `npm test`, `npm run typecheck`, `npm run lint`,
  `npm run test:coverage`, `npm run check:workflows`,
  `npm run check:orphan-modules`, `npm run check:bundle-budget`, `npm run build`.

## Before first production launch

- [ ] **[operator]** Firebase Auth → Authorized domains includes the production
  host (and stays updated on domain moves — `OPERATIONS.md` §4a).
- [ ] **[operator]** reCAPTCHA Enterprise key allows the production host; App
  Check shows *Protected* with both integrations green. Verify with a **human**
  browser session, never an automated one (`OPERATIONS.md` §4b).
- [ ] **[operator]** `APP_CHECK_ENFORCEMENT=true` only after the site key is
  confirmed working; enforcement without a key locks every client out.
- [ ] **[operator]** All secrets set in Worker secrets **and** GitHub secrets, none in
  the repo: Firebase Admin trio, PayPal id/secret/webhook id, R2 quartet,
  Resend key, Upstash pair, `MFA_SESSION_SECRET` (≥32 chars), `CRON_SECRET`
  (non-empty), `TRACKING_TOKEN_SECRET` (or documented fallback).
- [ ] **[operator]** `PRODUCTION_URL` set so the perf workflow and error
  tracking hit the right origin.
- [ ] **[operator]** Alert webhook (`ALERT_WEBHOOK_URL` / App Check webhook)
  points at a channel a human reads.
- [ ] **[operator]** Upstash Redis provisioned — without it production boots
  degraded and rate limits are per-instance.
- [ ] **[operator]** PayPal webhook registered on the production URL with the
  webhook id in env; a test payment flows through capture → email → reconcile.
- [ ] **[operator]** R2 bucket + token scoped to the bucket (write for uploads,
  read for backups), credentials in secrets.
- [ ] **[operator]** India Post credentials assigned when the carrier account is
  live — until then `/api/health` reports tracking `degraded`, which is correct.
- [ ] **[code]** First payment reconciled: run `paypal-reconcile-cron.yml` after
  a sandbox charge and confirm `checkedTotal > 0` and `driftCount: 0`.
- [ ] **[code]** Backup proven: `firestore-backup.yml` green, then the restore
  drill (`npm run restore:firestore`) restores the snapshot into the emulator
  with 0 failures.
- [ ] **[code]** Lighthouse budget run: `perf-budget.yml` green against
  production (byte ceiling 1.5 MB).

## Recurring

- [ ] **[operator]** Rotate credentials on the schedule
  (`credential-rotation-check.yml` flags drift). Rotate immediately if a device
  or token is ever exposed.
- [ ] **[operator]** Read `/api/health` weekly: `degraded` reasons,
  `appCheck.rejectionsMissingToken` (client attestation problems) vs
  `rejectionsInvalidToken` (key problems).
- [ ] **[operator]** Review `adminAuditLog` after any unusual action — every
  entry carries actor, action, target, reason.
- [ ] **[operator]** `npm audit --omit=dev` weekly (also run by
  `dependency-gate.yml`); patch-level bumps batched monthly, security bumps
  immediately.
- [ ] **[code]** Re-run the full audit prompt after any large feature — the
  prompt lives in the session history and the findings format in
  `docs/AUDIT.md`.
- [ ] **[code]** Keep the restore drill honest: after any backup-format change,
  re-run the drill and confirm the document count matches the source.

## The three questions before shipping anything new

1. **Who can call this, and how do I prove it?** (classification → gate → rules)
2. **What does it do to money or identity state, and can it happen twice?**
   (transaction → idempotency → audit)
3. **If it fails, does it fail closed, or fail open *visibly*?**
   (alert → health → log)
