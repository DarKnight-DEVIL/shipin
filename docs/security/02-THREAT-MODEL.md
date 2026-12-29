# 02 — Threat model

What this application is worth stealing, who would take it, and where the
defences stand. Written against the code, not against an idealised design —
each mitigation links to its enforcement point, and each residual risk is named
rather than hand-waved.

## Assets, in order of value

1. **Money state** — wallet balances, PayPal capture records, refund ledgers. A
   forged credit or a double-settled refund is direct loss.
2. **Customer PII** — names, addresses, emails, package contents, age-verification
   data. Regulatory exposure (DPDP) on top of trust.
3. **Admin capability** — the single admin account is the kingdom: refunds, wallet
   credit, user deletion, MFA resets.
4. **Credentials & secrets** — Firebase Admin key, PayPal secret, R2 keys, Resend
   key, `MFA_SESSION_SECRET`, `CRON_SECRET`.
5. **Availability** — the storefront and the tracking page.

## Trust boundaries

```
 Internet ──▶ Cloudflare edge ──▶ src/proxy.ts ──▶ Route handler ──▶ Firebase Admin / R2 / PayPal
                                 │                  │
                          rate limit, CORS,      requireCustomer (lib/auth.ts)
                          security headers,      or requireAdmin (lib/adminAuth.ts)
                          request-id             then Firestore rules (second gate)
```

Four boundaries matter:

- **Anonymous → app**: only `public`-classified routes accept unauthenticated
  traffic, and each one authenticates itself (cron HMAC, PayPal webhook
  signature, signed unsubscribe token) or is genuinely anonymous and bounded.
- **Customer → API**: bearer token verified per request, plus a live profile
  read so blocks bite immediately (`src/lib/auth.ts`).
- **Admin → API**: everything the customer gate does, plus role and the MFA
  elevation session (`src/lib/adminAuth.ts`).
- **Client SDK → Firestore**: even where the client SDK talks to Firestore
  directly, `firestore.rules` is the gate — assume the rules, not the UI, are
  the only thing between a user and another user's documents.

## Attack vectors and defences

| # | Vector | Defence | Residual risk |
|---|---|---|---|
| 1 | Forged PayPal webhook ("refund me", "mark paid") | Signature verification fail-closed; unverified requests never mutate state (`src/app/api/webhook/route.ts`) | PayPal-side compromise is out of scope; monitored via reconcile |
| 2 | Replayed or out-of-order webhook | Idempotency keys on money mutations (`src/lib/idempotency.ts`); duplicate transaction ids refused 409 | — |
| 3 | Stolen customer ID token | Revocation check + per-request account-block read; a block or ban bites on the next call (`src/lib/auth.ts`, `src/lib/accountStatus.ts`) | A token stolen and used within the same minute is indistinguishable from the user; session theft needs XSS first |
| 4 | XSS → session/token theft | The response header allowlists every script/frame/connect host and refuses `script-src-attr`; `scripts/inject-static-csp.mjs` additionally writes a per-page `<meta>` CSP that drops `'unsafe-inline'` and lists a sha256 hash for each of that page's own inline scripts, and browsers intersect the two. No tokens are kept in localStorage; sensitive sessions are HttpOnly SameSite=Strict cookies | Firebase Auth's own token stays in IndexedDB (SDK-managed); accepted because CSP allows no attacker-controlled script — see `PERFORMANCE.md` |
| 5 | Stolen admin bearer token | Useless without the MFA elevation: TOTP/backup proof or the short-lived HttpOnly session (`src/lib/adminAuth.ts`, `src/lib/mfaSession.ts`) | An attacker with both the token *and* a live TOTP code in the same 30 s window |
| 6 | Admin account takeover | Mandatory MFA, attempt lockout on TOTP verify, backup codes hashed, MFA secrets server-side only | Phishing the operator is the residual threat; no passkeys by decision |
| 7 | Insider/mistaken admin action | Every admin state change is audited with actor + reason (`src/lib/adminAudit.ts`); money writes are transactional and idempotent | Single admin means no four-eyes control — accepted, single-operator shop |
| 8 | Forged cron call (reconcile, sweep, purge) | HMAC over `timestamp + body` with `CRON_SECRET`; unset secret → 500, wrong → 401 (`src/lib/cronAuth.ts`) | Secret lives in GitHub secrets + Worker secrets; rotation is operator work |
| 9 | IDOR on requests, addresses, photos, notifications | Ownership nested under the caller; server-owned request state; per-request R2 authorisation (`src/lib/r2Access.ts`) | — |
| 10 | Malicious upload (polyglot image, oversized) | Magic-byte signature check, size bounds, server-generated keys, short-lived presigned reads (`r2/upload`, `src/lib/r2UrlPolicy.ts`) | Content is served from R2, not executed; SVG uploads are not accepted |
| 11 | SSRF via any "fetch this URL" feature | Egress guard: https-only, loopback/private/link-local and metadata refused (`src/lib/http.ts`) | Today every outbound URL is config-owned; the guard is for the day one becomes user-influenced |
| 12 | Spreadsheet formula injection via CSV export | `=`, `+`, `-`, `@` prefixed on export (`admin/reports/[type]`) | — |
| 13 | Credential stuffing / password spraying | Strict rate limiter on auth routes; HIBP breach check at signup/change (`password-leak-check`) | Credential rotation and Upstash limits are operator concerns |
| 14 | Notification/announcement spam (self-inflicted or compromised admin) | Broadcast capped at 400 recipients per call, honours opt-outs, audited (`admin/notifications/broadcast`) | — |
| 15 | Abuse of anonymous endpoints (`client-errors`, `csp-report`, `login-intent`) | Strict per-IP/subject limits; always-204 error collector bounded by zod | A determined DDoS is an edge problem, not an application one |
| 16 | Supply chain (compromised dependency) | Exact version pinning, `dependency-gate.yml`, TruffleHog secret scan, weekly audits workflow | A 0-day in a dependency until patched; `npm audit --omit=dev` clean at last check |
| 17 | Secret leakage from the deployment artifact | `.env*` excluded from the traced standalone output (`standalone-output-excludes.mjs`) | — |
| 18 | Data exfiltration via Firestore client SDK | Rules tested per collection (119 emulator tests); legacy direct reads shrinking toward server-owned routes | Any future client-side collection needs rules written *with* the feature |
| 19 | Regrettable deletion (ransom-like, accidental) | Daily R2 snapshot backups plus a **proven restore drill** into the emulator; retention purge is cursor-based, not blanket | Backup retention window (30 days) bounds how far back a mistake can be undone |
| 20 | Bot scraping of the tracking page | App Check on the client; rate limits; tracking ids are HMAC-signed tokens, unguessable | Lighthouse/automated browsers are themselves refused by reCAPTCHA scoring — expected, not a bug (`OPERATIONS.md` §4b) |

## What is explicitly out of scope

- **DDoS at the edge** — absorbed by Cloudflare; application rate limits are for
  abuse, not volumetric attack.
- **Compromise of the cloud providers themselves** — Firebase, PayPal, R2.
  The mitigation is blast-radius design (least-privilege service account,
  scoped R2 tokens), not defence of their internals.
- **Physical/device compromise of the operator** — the admin's laptop is the
  real attack surface for an account with this much power; MFA covers the
  remote case only.
- **Insider fraud by the operator** — a single-admin shop cannot defend its
  admin against itself; the audit log exists so actions are at least
  attributable after the fact.
