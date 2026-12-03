# 0010 — Keep Firebase Auth; do not adopt a CIAM platform yet

**Status:** Accepted
**Date:** 2026-12-03

## Context

Descope (a customer identity platform: hosted auth flows, passwordless, MFA
orchestration, fraud detection, SSO) was evaluated for adoption. Its Free
Forever tier covers 7,500 MAU with all auth methods; Pro starts at $249/mo
billed annually; bot protection requires the Growth tier at $799/mo; SMS/voice
is capped at 100/month on every plan unless a self-supplied connector is used.

ShipIN's authentication is Firebase Auth plus custom server-side layers: TOTP
MFA with a shared failure budget, single-use backup codes, elevated MFA
session cookies, a login-risk gate backed by reCAPTCHA Enterprise, a
password-leak check, and admin account controls. All of it is tested (147 MFA
tests at the time of evaluation), documented, and passed the 2026-12-03 full
security audit with zero P0/P1 findings.

The decisive constraint is structural: the security model is load-bearing on
Firebase-issued tokens. Firestore rules authorize on `request.auth.uid`, which
only exists for Firebase tokens, and every API route verifies Firebase ID
tokens through the Admin SDK. Any CIAM adoption must therefore use the
federation pattern — the CIAM platform handles the login journey and mints a
Firebase custom token, so Firebase remains the session issuer — which means
operating and paying for two identity systems at once, plus a privacy-policy
and data-processing update for a new processor holding customer PII.

## Decision

Keep Firebase Auth and the existing custom layers. Do not adopt Descope — or
any CIAM platform — until one of the trigger conditions below is met.

## Reconsider when

1. **Passwordless/passkeys becomes a product requirement** — enter through the
   narrow pilot: Descope federated into Firebase custom tokens for that one
   login method, everything else untouched.
2. **A B2B customer needs SSO** — CIAM's home turf and Firebase's weak spot;
   the pilot expands deliberately at that point.
3. **reCAPTCHA Enterprise cost or accuracy becomes a problem** — re-evaluate
   bot-protection alternatives, including Descope's Growth tier.
4. **The product passes ~7,000 MAU** — the free-tier math flips and the whole
   identity stack deserves a fresh build-vs-buy decision at that scale anyway.

## Consequences

- The MFA, risk and session code remains ours to maintain — accepted, it is
  tested and audited.
- No new data processor; the privacy policy needs no change.
- No new monthly cost at the current stage.
- The evaluation above is the record; re-litigating requires one of the
  triggers, not a fresh discovery of the product.
