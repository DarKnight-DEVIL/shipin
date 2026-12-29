# 03 — Security architecture

How the pieces are arranged so that the dangerous paths are short, guarded in
depth, and impossible to reach by accident. This describes the system as built —
file names are the map.

## The shape

```
┌──────────────────────────────────────────────────────────────────────┐
│ Browser                                                              │
│  - Firebase Auth SDK (token in IndexedDB, SDK-managed)               │
│  - customerApi/adminApi: attach Bearer + X-Firebase-AppCheck         │
│  - sensitive sessions arrive as HttpOnly SameSite=Strict cookies     │
└────────────────────────────────┬─────────────────────────────────────┘
                                 │ HTTPS
┌────────────────────────────────▼─────────────────────────────────────┐
│ src/proxy.ts (every request)                                         │
│  - security headers + static CSP hash injection (src/lib/cspNonce)   │
│  - CORS: cross-origin API requests from unknown origins → 403        │
│  - rate limit subject extraction (uid → IP fallback)                 │
│  - request-id: generated here, caller values overwritten             │
└────────────────────────────────┬─────────────────────────────────────┘
                                 │
┌────────────────────────────────▼─────────────────────────────────────┐
│ Route handler (src/app/api/**)                                       │
│  - classification checked at boot against src/config/routeAuth.ts    │
│  - withErrorHandler: error mapping + request scope (AsyncLocalStorage)│
│  - gate: lib/auth.ts (customer) or lib/adminAuth.ts (admin)          │
│      token → revocation → profile read → block check → role → MFA    │
│  - body: zod via lib/validation.ts                                   │
│  - money writes: Firestore transaction + idempotency key             │
└────────────────────────────────┬─────────────────────────────────────┘
                                 │
│  Firebase Admin SDK ──▶ Firestore (rules as the second gate)         │
│  Cloudflare R2 ──▶ r2Access.ts authorises, r2UrlPolicy.ts TTLs       │
│  PayPal ──▶ server-side only, secret never in the client bundle      │
```

## The invariants that make it safe

**1. The gate is in one place, and it is on the server.**
`lib/auth.ts` and `lib/adminAuth.ts` are the only ways in. Client-side guards
(`AdminGuard.tsx`) are UX, never security. Every admin route's first act is
`requireAdmin`, which chains App Check → bearer token → revocation check →
profile read → account-block check → role check → MFA elevation. A route that
skips the chain is a build-time classification failure, not a runtime surprise.

**2. Blocks and bans bite immediately, because enforcement reads state per
request.**
A Firebase ID token stays verifiable for up to an hour after a ban. Instead of
trusting token lifetime, both gates read the user's profile document on every
call and refuse suspended/banned/disabled/deleted accounts
(`src/lib/accountStatus.ts`). Blocking a user is one Firestore field write
(`admin/users/[uid]/block`) and takes effect on their next request.

**3. Money moves only inside transactions, and only once.**
Every money path — capture settlement, wallet credit, refund settle — runs in a
Firestore transaction with an idempotency key, so a retry after a timeout
cannot pay twice. Refund settlement credits the wallet share and records the
PayPal share in the same transaction; the wallet-credit rail refuses a refund
that still owes PayPal (`PAYPAL_PORTION_OUTSTANDING`) because half-settled
money is the state this architecture exists to prevent.

**4. The server owns state the client used to own.**
Request status, quote approval, refund initiation and shipment state are
server-computed from verified events (webhook, capture, admin action). The
client sends intent; the server decides transitions. This is why an IDOR sweep
finds read paths, not write paths.

**5. Firestore rules are the second gate, not the only one.**
API routes authorise; rules authorise again at the document level — ownership
nesting, admin-role `get()`, wallet-hold denials. Any future client-side read
must land with its rules written in the same change; `tests/rules/` (119
emulator tests) is the contract.

**6. Fail-closed where money or identity is involved; fail-open where
availability is the greater risk.**

| Fail-closed | Fail-open (deliberate) |
|---|---|
| PayPal webhook signature | Rate limiter on store outage (alerts + `/api/health` degraded) |
| Cron HMAC (`CRON_SECRET` unset → 500) | Outbound carrier/email limiter |
| Admin role / MFA gate | Client error collector (always 204) |
| R2 object authorisation | Legacy secret migration reads |
| Boot with missing production stores (exit 1) | |

Each fail-open is documented, counted, and visible in `/api/health` — the
trade-off is "degraded and observable", never "silent".

**7. Third parties are scoped and short-lived.**
R2 uploads are magic-byte-checked, stored under server-generated keys, and read
back through presigned URLs whose TTL is derived from the key's purpose
(`r2UrlPolicy.ts`: inspection 60 min, shipping label 15 min). PayPal is
server-side only. The client bundle contains no secret — enforced by the
`clientEnv`/`serverEnv` split and checked by the standalone artifact excludes.

**8. Cron and webhook callers authenticate themselves; the app never trusts
the network position.**
Cron jobs present `x-cron-timestamp` + `x-cron-signature`
(`HMAC-SHA256(CRON_SECRET, "<method>|<path>|<ts>|<body>")` — the method and
path are bound so a captured signature cannot be replayed against a different
cron endpoint inside the replay window). PayPal webhooks present a
verifiable signature. An anonymous endpoint exists only where it must
(`login-intent`, `password-leak-check`, `csp-report`, `client-errors`) and each
is rate-limited and bounded.

**9. Observability is part of the security posture.**
Structured logs with PII redaction at one choke point (`logger.ts`), a
forge-proof request id on every log line (`requestContext.ts`), an append-only
admin audit log, client error reporting with spike alerting, and App Check
rejection metrics that page a human. The position taken: a control you cannot
see failing is a control you do not have.

**10. Recovery is a tested path, not a hope.**
Nightly R2 snapshot backups with a restore script that refuses to run outside
the emulator, proven against a real snapshot (121/121 documents). Retention
purge is cursor-based so a bad run cannot loop. Migrations refuse `--down`.

## What this architecture deliberately does not have

- **Role/scope matrix** — single-operator shop; one admin level, decided.
- **Server-side sessions for Firebase Auth** — the SDK's IndexedDB token stays;
  compensating controls are the strict CSP (no attacker-controlled script) and
  HttpOnly cookies for the sessions that matter.
- **WAF, service mesh, message queues, microservices** — one Next.js app on
  Cloudflare Workers has no fleet to protect and no queue workload; adding them would be
  architecture tourism (`PERFORMANCE.md` records the reasoning).
