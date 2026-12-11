#!/usr/bin/env node
/**
 * Wrapped-entry smoke test for the Cloudflare Worker.
 *
 * `cf-smoke.mjs` answers "does the build boot and serve". This one answers the
 * narrower question the Sentry wrapper raised: is `worker.ts` the entry that
 * runs, and does it install the Sentry client? Without the wrapper the app still
 * boots and `/api/health` still answers 200 — it just reports
 * `sentry.booted: false` forever, which no other check notices.
 *
 * It asserts, against `wrangler dev --local`:
 *   1. `wrangler.jsonc` points `main` at `./worker.ts` (not the generated file);
 *   2. `/api/health` answers 200 and its body is JSON;
 *   3. `sentry.booted` is `true` and `dsnFingerprint` is the 8-hex digest of the
 *      DSN this script sets, which only `worker.ts`'s boot stamp can produce.
 *
 * Run `npm run cf:build` first; this script never builds.
 */

import { spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import http from "node:http";
import path from "node:path";

const WEB_DIR = path.resolve(process.cwd(), "apps/web");
if (existsSync(path.join(WEB_DIR, "wrangler.jsonc"))) {
  process.chdir(WEB_DIR);
} else if (!existsSync(path.join(process.cwd(), "wrangler.jsonc"))) {
  console.error("Run from the repository root or apps/web.");
  process.exit(1);
}

const PORT = 8789;
const BASE = `http://127.0.0.1:${PORT}`;
const LOG = path.join(process.cwd(), ".wrangler-entry-smoke.log");
const DEV_VARS = path.join(process.cwd(), ".dev.vars");
const BACKUP = path.join(process.cwd(), ".dev.vars.entry-smoke-backup");

/**
 * DSN for a receiver this script starts on `SENTRY_PORT`.
 *
 * It cannot point at a dead port: with an unreachable DSN the Worker's first
 * request never answers (measured — `127.0.0.1:9` hung past 90 s, while a live
 * receiver on 8788 answered in 2 s), which would make this smoke test the
 * transport instead of the entry. The receiver accepts and discards events.
 */
const SENTRY_PORT = 8791;
const SMOKE_DSN = `http://public@127.0.0.1:${SENTRY_PORT}/1`;

/** First line of the file this script writes, so cleanup never deletes a user's. */
const DEV_VARS_MARKER = "# shipin-entry-smoke";

/**
 * The origin the deploy check will accept, read from the app's own constant.
 *
 * `APP_URL` and the build-inlined `NEXT_PUBLIC_APP_URL` must agree with
 * `SITE_URL_FALLBACK` at boot, so a placeholder host here fails the very
 * validation this smoke is meant to reach past. Reading the constant keeps the
 * script correct when the canonical domain changes; `SMOKE_APP_URL` overrides
 * it for a build made with another origin.
 */
function appOrigin() {
  if (process.env.SMOKE_APP_URL) return process.env.SMOKE_APP_URL;

  const source = readFileSync(
    path.resolve(process.cwd(), "../../packages/config/src/site.ts"),
    "utf8"
  );
  const fallback = /SITE_URL_FALLBACK\s*=\s*["']([^"']+)["']/.exec(source)?.[1];

  if (!fallback) {
    fail("could not read SITE_URL_FALLBACK from packages/config/src/site.ts");
  }

  return fallback;
}

/**
 * Placeholder environment, same contract as `cf-smoke.mjs`: enough for the
 * production env validation to pass its shape checks, nothing real.
 */
const APP_ORIGIN = appOrigin();

const SMOKE_ENV = {
  APP_URL: APP_ORIGIN,
  APP_ALLOWED_ORIGINS: APP_ORIGIN,
  FIREBASE_ADMIN_PROJECT_ID: "smoke-project",
  FIREBASE_ADMIN_CLIENT_EMAIL: "smoke@smoke-project.iam.gserviceaccount.com",
  FIREBASE_ADMIN_PRIVATE_KEY:
    "-----BEGIN PRIVATE KEY-----\\nMIIBVAIBADANBgkqhkiG9w0BAQEFAASCAT4 smoke-placeholder-key-not-a-real-credential\\n-----END PRIVATE KEY-----\\n",
  PAYPAL_CLIENT_ID: "smoke-paypal-client-id",
  PAYPAL_CLIENT_SECRET: "smoke-paypal-client-secret",
  PAYPAL_WEBHOOK_ID: "smoke-paypal-webhook-id",
  SMTP_EMAIL: "smoke@example.test",
  SMTP_PASSWORD: "smoke-smtp-password",
  RESEND_API_KEY: "re_smoke_placeholder",
  R2_ACCOUNT_ID: "smoke-account",
  R2_ACCESS_KEY_ID: "smoke-access-key",
  R2_SECRET_ACCESS_KEY: "smoke-secret-key",
  R2_BUCKET_NAME: "smoke-bucket",
  MFA_SESSION_SECRET: "smoke-mfa-session-secret-0123456789abcdef",
  UPSTASH_REDIS_REST_URL: "https://smoke-shipin.upstash.io",
  UPSTASH_REDIS_REST_TOKEN: "smoke-upstash-token",
  BREACH_ALERT_WEBHOOK_URL: "https://hooks.example.test/smoke-alert",
  CRON_SECRET: "smoke-cron-secret",
  NEXT_PUBLIC_APP_URL: APP_ORIGIN,
  NEXT_PUBLIC_FIREBASE_API_KEY: "smoke-firebase-api-key",
  NEXT_PUBLIC_FIREBASE_APP_ID: "smoke-firebase-app-id",
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: "smoke-project.firebaseapp.com",
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: "smoke-project",
  NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: "smoke-sender-id",
  NEXT_PUBLIC_PAYPAL_CLIENT_ID: "smoke-paypal-client-id",
  SENTRY_DSN: SMOKE_DSN,
  SENTRY_ENVIRONMENT: "smoke",
};

let wrangler = null;
let restoredVars = false;

function restoreDevVars() {
  if (restoredVars) return;
  restoredVars = true;

  // Debugging aid: leave the generated file in place to boot wrangler by hand
  // against exactly the environment the smoke used.
  if (process.env.KEEP_SMOKE_VARS === "1") return;

  try {
    // Only remove a file this script wrote. A developer's own `.dev.vars` holds
    // real credentials, and an unconditional delete here (which `cf-smoke.mjs`
    // does) destroys them.
    const ours =
      existsSync(DEV_VARS) &&
      readFileSync(DEV_VARS, "utf8").startsWith(DEV_VARS_MARKER);

    if (ours) rmSync(DEV_VARS, { force: true });

    if (existsSync(BACKUP)) {
      writeFileSync(DEV_VARS, readFileSync(BACKUP));
      rmSync(BACKUP, { force: true });
    }
  } catch {
    /* best effort */
  }
}

function stopWrangler() {
  if (wrangler && !wrangler.killed) {
    try {
      wrangler.kill("SIGTERM");
    } catch {
      /* already gone */
    }
    wrangler = null;
  }
}

process.on("exit", () => {
  stopWrangler();
  restoreDevVars();
});
process.on("SIGINT", () => process.exit(130));
process.on("SIGTERM", () => process.exit(143));

/** Runtime output, kept in memory so a failure prints it before the flush. */
let runtimeLog = [];

function fail(message) {
  console.error(`FAIL ${message}`);

  const text = runtimeLog.join("");
  const lines = text
    .split("\n")
    .filter((line) => !line.includes("(hidden)"))
    .slice(-40)
    .join("\n");

  console.error("--- wrangler log (tail) ---");
  console.error(lines || "(no wrangler log available)");
  process.exit(1);
}

async function waitForReady(timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (existsSync(LOG)) {
      const text = readFileSync(LOG, "utf8");
      if (text.includes("Ready on")) return true;
      if (text.includes("Address already in use")) {
        fail(`port ${PORT} is already in use`);
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  return false;
}

async function getHealth(timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch(`${BASE}/api/health`, {
      signal: controller.signal,
    });
    return { status: response.status, body: await response.text() };
  } finally {
    clearTimeout(timer);
  }
}

async function main() {
  const wranglerConfig = readFileSync(
    path.join(process.cwd(), "wrangler.jsonc"),
    "utf8"
  );

  // Checked here as well as in the unit guard: this script is what runs before
  // a deploy, and a reverted entry would otherwise only show up as a missing
  // Sentry client weeks later.
  if (!wranglerConfig.includes('"main": "./worker.ts"')) {
    fail('wrangler.jsonc does not point "main" at "./worker.ts"');
  }

  if (!existsSync(path.join(process.cwd(), ".open-next/worker.js"))) {
    fail("no .open-next/worker.js — run `npm run cf:build` first");
  }

  if (existsSync(DEV_VARS)) {
    writeFileSync(BACKUP, readFileSync(DEV_VARS));
  }

  writeFileSync(
    DEV_VARS,
    [
      DEV_VARS_MARKER,
      ...Object.entries(SMOKE_ENV).map(([key, value]) => `${key}=${value}`),
    ].join("\n") + "\n"
  );
  // The receiver the DSN points at; answers every envelope with 200.
  const sentryReceiver = http.createServer((request, response) => {
    request.resume();
    request.on("end", () => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end('{"id":"smoke"}');
    });
  });
  await new Promise((resolve) =>
    sentryReceiver.listen(SENTRY_PORT, "127.0.0.1", resolve)
  );

  rmSync(LOG, { force: true });

  wrangler = spawn(
    "npx",
    ["wrangler", "dev", "--port", String(PORT), "--local"],
    {
      cwd: process.cwd(),
      shell: process.platform === "win32",
      stdio: ["ignore", "pipe", "pipe"],
    }
  );

  const chunks = runtimeLog;
  wrangler.stdout.on("data", (data) => chunks.push(String(data)));
  wrangler.stderr.on("data", (data) => chunks.push(String(data)));
  const flusher = setInterval(() => {
    try {
      writeFileSync(LOG, chunks.join(""));
    } catch {
      /* retry next tick */
    }
  }, 1000);

  try {
    if (!(await waitForReady(90_000))) {
      fail("no Ready within 90s");
    }

    // The credential-less smoke path retries the rejected Firebase read with
    // its own backoff (~34s measured), so a slow but complete answer passes.
    // First call warms the route, second is the assertion.
    await getHealth(120_000).catch(() => null);
    const { status, body } = await getHealth(120_000);

    if (status !== 200) {
      fail(
        `/api/health answered ${status}, expected 200; body: ${body.slice(0, 500)}`
      );
    }

    let health;
    try {
      health = JSON.parse(body);
    } catch {
      fail(`/api/health did not return JSON: ${body.slice(0, 200)}`);
    }

    if (health?.sentry?.booted !== true) {
      fail(
        `/api/health reports sentry.booted=${JSON.stringify(
          health?.sentry?.booted
        )} — the wrapped entry (worker.ts) did not install the Sentry client`
      );
    }

    const fingerprint = String(health.sentry.dsnFingerprint ?? "");
    if (!/^[0-9a-f]{8}$/.test(fingerprint)) {
      fail(
        `dsnFingerprint is ${JSON.stringify(fingerprint)}, expected 8 hex characters`
      );
    }

    console.log(
      `PASS wrapped entry boots, /api/health 200, sentry.booted=true, dsnFingerprint=${fingerprint}, status=${health.status}`
    );
  } finally {
    clearInterval(flusher);
    writeFileSync(LOG, chunks.join(""));
    sentryReceiver.close();
  }
}

main()
  .then(() => {
    process.exit(0);
  })
  .catch((error) => {
    fail(error instanceof Error ? error.message : String(error));
  });
