# Email deliverability records

Transactional email ships through Resend (`lib/mailer.ts`). The code is only
half of deliverability — the other half is the DNS records on the sending
domain, which live in the domain's DNS provider, not in this repository. This
runbook is the record of what must exist and how to verify it, because a
missing record is silent: mail still *sends*, it just lands in spam or
vanishes.

## Required records (sending domain)

| Record | Type | Value shape | What it does |
| --- | --- | --- | --- |
| SPF | TXT (`@`) | `v=spf1 include:amazonses.com ~all` (Resend's sending domain shape — copy the exact value from the Resend dashboard, do not hand-write it) | Authorises Resend's servers to send as the domain |
| DKIM | TXT (2 selectors, e.g. `resend._domainkey`) | Long public-key strings from the Resend dashboard | Cryptographic signature receivers verify |
| DMARC | TXT (`_dmarc`) | `v=DMARC1; p=quarantine; rua=mailto:dmarc@<domain>; adkim=s; aspf=s` | Tells receivers what to do with unsigned mail, and where reports go |

The exact values come from the Resend dashboard → Domains → the sending
domain. Never copy them from this doc — Resend can change selectors when a key
is rotated, and a stale DKIM record is worse than none.

## Verification

1. Resend dashboard shows the domain **Verified** (all three records found).
2. `dig +short TXT <domain>` shows the SPF record; `dig +short TXT resend._domainkey.<domain>` shows DKIM.
3. Send a test transactional mail to a Gmail and an Outlook address; check
   "Show original" for `SPF: PASS`, `DKIM: PASS`, `DMARC: PASS`.
4. Watch DMARC aggregate reports at the `rua` address for the first weeks
   after adding the record — they name every server sending as the domain,
   which is how phishing spoofs get caught.

## Failure modes

- **Mail sends but lands in spam** — DKIM most likely: a rotated key with a
  stale DNS record. Re-verify in Resend, re-check `dig`.
- **Mail bounces with `5.7.1`** — SPF hard-fail: the sending infra changed
  (e.g. a new provider added) and the SPF include list is stale.
- **Resend shows the domain unverified after a DNS change** — DNS TTL: wait
  one TTL cycle before debugging further.

## Rotation

Rotating the Resend API key does **not** touch DNS. Rotating the DKIM key
(Resend-side re-generation) does: add the new records first, verify, then
remove the old selector only after the dashboard shows the new one active.
