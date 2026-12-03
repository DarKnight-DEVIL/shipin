# 0011 — Leaving Vercel: Cloudflare Workers ruled out by spike; Oracle Cloud free tier is the exit path

**Status:** Accepted
**Date:** 2026-12-03

## Context

ShipIN runs on Vercel's free (Hobby) plan. Two pressures motivated an exit:
Vercel's Data Processing Addendum only attaches on Pro/Enterprise plans, and
the operator wants off the platform. The audience is international (not
India-local), which makes Cloudflare's anycast edge attractive. The
alternatives evaluated: Cloudflare Pages/Workers (via `@opennextjs/cloudflare`)
and Oracle Cloud's free tier (ARM VMs).

The repository was built portable: `next.config.ts` emits standalone output
whenever `VERCEL` is unset, and the cron workflows call `PRODUCTION_URL` —
host-agnostic by design.

## Spike evidence (run 2026-12-03, wrangler 4.171.0, firebase-admin 14.5.1, workerd local)

A minimal Worker with `nodejs_compat` and the production service account was
run under local `wrangler dev`:

1. **`firebase-admin/firestore` fails at import time.** The bundle crashes on
   load — `google-gax/build/src/grpc.js: Uncaught ReferenceError: __dirname is
   not defined` — before any request is served. Firestore's gRPC transport is
   structurally incompatible with workerd; `preferRest: true` cannot help
   because the crash happens while the module graph loads.
2. **`firebase-admin/auth` hangs.** With Firestore removed from the bundle,
   the Worker starts and loads credentials, but `listUsers` never returns —
   google-auth-library's transport does not complete under workerd.

The community workaround (used by a published Next.js 16 + Firebase case
study) is to abandon the Admin SDK: verify ID tokens with `jose` against
Google's JWKS and speak to Firestore's REST API directly. For an app whose
entire money path is Admin-SDK Firestore **transactions** — settlement,
refunds, wallet credits, webhook claims — that is a rewrite of the server
data layer on a live payments system, not a port.

A secondary finding: Next 16's Node middleware (ShipIN's `proxy.ts` — the
security gateway doing rate limiting, CORS, request-id, CSP nonce and body
caps) is only **experimentally** supported by the adapter (since 1.20.3).
A published migration story reports Node middleware "simply never executes"
on Workers.

## Decision

1. **Do not migrate to Cloudflare Workers/Pages.** It requires rewriting the
   server data layer off the Admin SDK and re-architecting the security
   gateway — weeks of risk on the money path, for a free tier that also caps
   at 100k requests/day.
2. **Oracle Cloud free tier is the exit path** when the move happens:
   the standalone build runs unchanged on an ARM VM behind a TLS terminator.
   The **home region chosen at Oracle account creation is where free-tier
   resources live** — pick it deliberately. Firestore lives in `bom1`
   (Mumbai), so an Asia-Pacific home region (Singapore or Mumbai) keeps the
   server next to its database; international page loads are static-heavy
   and tolerate the distance far better than DB round trips would.
3. **Until the migration is executed, Vercel Hobby remains the running
   host.** It works, costs nothing, and every gate is green. The Vercel DPA
   gap is recorded in `docs/DPAS.md` rather than resolved by an upgrade the
   operator does not want to pay for.
4. The migration itself is a planned project (deploy scripts, `PRODUCTION_URL`,
   subprocessor list + privacy policy updates, runbooks, perf budgets) —
   executed after launch-critical work, with the backup/restore tooling
   proving the data path before cutover.

## Amendment (2026-12-03, same day)

The exit topology is refined: **Cloudflare (free) sits in front of the
Oracle VM** — free TLS termination, DDoS/WAF basics, and worldwide edge
caching of the static and prerendered pages, which is what serves the
international audience while the VM stays next to its `bom1` database in
Mumbai. Home region guidance is therefore **India West (Mumbai)**: UK South
is not an Always Free region and Ashburn's free ARM capacity is routinely
exhausted. The "no WAF" trade-off recorded in OPERATIONS/PERFORMANCE is
revised — Cloudflare's free tier provides WAF/DDoS that Vercel Hobby did
not. Full plan: `docs/runbooks/oracle-migration.md`.

## Consequences

- The Vercel DPA remains unpublished for this deployment; the risk is
  documented and bounded (Vercel is GDPR-compliant as a platform; the gap is
  the formal Article 28 instrument).
- Oracle's free tier carries the ops duties Vercel absorbed: OS patching,
  single-instance recovery, TLS certificate management. The existing
  health probe, cron watchdog and UptimeRobot monitor cover detection;
  recovery runbooks must be written as part of the migration.
- `docs/DPAS.md` records the per-vendor DPA state; the subprocessor list
  changes when the host changes, not before.
