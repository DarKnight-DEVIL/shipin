gho# Runbook: Oracle Cloud migration (staged plan)

> **Superseded**: production runs on Cloudflare Workers (ADR 0014). This
> runbook is historical.

The Vercel exit path decided in [ADR 0011](../adr/0011-vercel-exit-cloudflare-ruled-out-oracle-path.md),
refined 2026-12-03: Oracle Cloud free tier (ARM VM), **Cloudflare in front**
(free TLS/DDoS/WAF/edge cache), systemd + Caddy on Ubuntu 24.04. The app's
standalone output was built for exactly this — `next.config.ts` emits it
whenever `VERCEL` is unset.

## 0. Topology

```
international visitor
        │
   Cloudflare edge  ── free TLS, DDoS/WAF, caches static (s-maxage assets)
        │  (origin: Full strict, via Caddy's Let's Encrypt cert)
   OCI VM (Mumbai)  ── systemd → node server.js (Next standalone)
        │
   Firestore bom1   ── 2–5 ms round trips
```

**Why Mumbai, not a US/EU region:** Firestore lives in `bom1`. A Mumbai VM
pays 2–5 ms per DB call; a US/EU VM pays 150–300 ms on *every* DB call in
*every* dynamic request. Visitor-facing latency is Cloudflare's job (edge
cache + anycast). Oracle's Always Free resources live permanently in the
**home region chosen at signup** — choose **India West (Mumbai,
ap-mumbai-1)**. UK South is not an Always Free region, and Ashburn's free
ARM capacity is routinely exhausted.

## 1. Account and VM (operator, one-time)

1. Create the Oracle account with **home region = India West (Mumbai)**.
   This is permanent; a wrong choice means a new account.
2. Compute → Create instance: shape **VM.Standard.A1.Flex** (Always Free:
   up to 4 OCPU / 24 GB — take 2 OCPU / 12 GB to start), image **Ubuntu
   24.04 LTS**, boot volume 50 GB (200 GB free across the account).
3. Networking: reserve a **public IPv4** (ephemeral → reserved once
   assigned), security list allows inbound **443 and 80** (from 0.0.0.0/0 —
   Cloudflare's edge IPs vary; lock to Cloudflare IP ranges after cutover)
   and **22 from your IP only**.
4. Add an SSH key at creation; keep the private key in the operator's
   password manager, never in the repo.

## 2. Cloudflare (operator, one-time)

1. Add the domain to Cloudflare (free plan), let Cloudflare import DNS.
2. A record `@` (or `app`) → VM public IP, **Proxy enabled** (orange cloud).
3. SSL/TLS mode: **Full (strict)** — Caddy serves a real Let's Encrypt
   cert, so strict is safe from day one.
4. Enable **Always Use HTTPS**; enable caching (the app's `Cache-Control`
   headers already say what is cacheable: `s-maxage` on static assets and
   prerendered pages, `no-store` on everything dynamic).
5. Optional but recommended: a WAF managed rule blocking non-browser
   traffic on `/api/admin/*`.

## 3. VM setup (run once over SSH)

```bash
# as ubuntu user
sudo apt update && sudo apt full-upgrade -y
sudo apt install -y caddy

# Node 22 via NodeSource
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt install -y nodejs

# app user + directories (no root for the server process)
sudo useradd --system --create-home --shell /usr/sbin/nologin shipin
sudo mkdir -p /opt/shipin && sudo chown shipin:shipin /opt/shipin
```

### Caddyfile — `/etc/caddy/Caddyfile`

```caddy
# Reverse proxy: automatic Let's Encrypt for the origin, HTTP -> HTTPS,
# pass through to the standalone Next server. Cloudflare -> Caddy is
# Full (strict); Caddy -> app is loopback HTTP.
shipin.example.com {
	reverse_proxy 127.0.0.1:3000
	encode gzip
}
```

(`sudo systemctl reload caddy` after editing. DNS must point at the VM
before the certificate can issue.)

### systemd unit — `/etc/systemd/system/shipin.service`

```ini
[Unit]
Description=ShipIN Next.js standalone server
After=network-online.target
Wants=network-online.target

[Service]
User=shipin
WorkingDirectory=/opt/shipin
ExecStart=/usr/bin/node server.js
Environment=NODE_ENV=production
Environment=PORT=3000
Environment=HOSTNAME=127.0.0.1
# Secrets live in this env file (mode 600, owner shipin) — never in the repo.
EnvironmentFile=/opt/shipin/.env.production
Restart=always
RestartSec=3
# The webhook route sets maxDuration 60; give the process headroom to drain.
KillSignal=SIGTERM
TimeoutStopSec=30

[Install]
WantedBy=multi-user.target
```

`sudo systemctl enable --now shipin`. The env file carries the same
variables `.env.local` does in development (FIREBASE_ADMIN_*, PAYPAL_*,
SENTRY_*, UPSTASH_*, CRON_SECRET, MFA_SESSION_SECRET, ...). Copy values
from Vercel's project settings before the cutover; **rotate the ones on
the OPERATIONS §11 list as part of the move** — a migration is the natural
rotation point.

## 4. Deploy pipeline (CI)

`deploy-oci.yml` (to be activated when the VM exists): on push to `main`,
after CI is green — build the standalone artifact in CI (the same build the
bundle-budget job runs, with `SENTRY_AUTH_TOKEN` present so the Sentry
source-map hook uploads as it does on Vercel today), `rsync` the artifact
plus `public/` to `/opt/shipin`, `systemctl restart shipin`, then gate on
`/api/health` returning `"healthy"` before reporting success. SSH key as a
GitHub secret (`OCI_DEPLOY_HOST`, `OCI_DEPLOY_USER`, `OCI_DEPLOY_SSH_KEY`).

Rollback = redeploy the previous git sha; the artifact is a pure function
of the commit, and the health gate catches a bad push before it serves.

## 5. What changes at cutover (checklist)

- [ ] `PRODUCTION_URL` secret → the new domain (cron workflows follow it)
- [ ] UptimeRobot monitor → the new domain
- [ ] Sentry: project stays; source maps upload from CI (token already in
      the deploy workflow env)
- [ ] `/subprocessors` + privacy policy sharing table: Vercel row → Oracle
      + Cloudflare rows; `docs/DPAS.md` gains Oracle and re-checks Cloudflare
      (Cloudflare's DPA becomes load-bearing — it fronts everything)
- [ ] `vercel.json` and `process.env.VERCEL` conditionals removed; the
      standalone path in `next.config.ts` becomes unconditional
- [ ] `.lighthouserc.json` perf-budget workflow target → new domain
- [ ] E2E staging URL secret, if set, → new domain
- [ ] Keep the Vercel project frozen (not deleted) for one week as an
      instant rollback; DNS is the switch

## 6. Ops duties the VM hands back to you (be honest about these)

- OS patching: `apt full-upgrade` monthly, reboot for kernel updates —
  schedule it; unattended-upgrades for security patches as the floor.
- Disk: 200 GB free tier; the app writes nothing to disk (Firestore and R2
  are external), so growth is logs only — journald caps handle it.
- Single instance: the health probe + UptimeRobot detect downtime; recovery
  is `systemctl restart shipin` over SSH, or a VM reboot from the OCI
  console from anywhere. There is no platform failover — that is the price
  of free, and ADR 0011 accepts it.
- Cloudflare free tier WAF/DDoS is basic; it is still strictly more than
  the Vercel Hobby plan provided.

## 7. Rehearsal before cutover

The restore drill proves the data path; the migration needs its own
rehearsal: deploy the current `main` to the VM, point a scratch hostname at
it, run the E2E smoke specs against it with `E2E_STAGING_URL`, and only
then move DNS. The Oracle VM is free — rehearse as many times as needed.
