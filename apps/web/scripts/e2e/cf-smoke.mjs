#!/usr/bin/env node
/**
 * Cloudflare Workers smoke test for the OpenNext build.
 *
 * Boots `wrangler dev --local` (workerd, no Cloudflare account needed) against
 * the `.open-next` build and asserts the three contract points the Windows
 * spike could not settle:
 *   1. a static asset serves through the assets binding (200),
 *   2. the prerendered login page serves (200 — the OpenNext routing path),
 *   3. a dynamic API route answers within the timeout at all (the current
 *      failure mode is a hang, so "any HTTP response" is the assertion; the
 *      status is recorded but not judged, because the dummy credentials in
 *      `.dev.vars.smoke` cannot satisfy a real backend).
 *
 * Run: `node scripts/e2e/cf-smoke.mjs` (after `npm run cf:build`).
 * Exit 0 = smoke passed; exit 1 = a contract point failed, with the wrangler
 * log excerpt printed so the failure is diagnosable from CI output alone.
 *
 * Operational note learned on Windows: orphaned workerd instances cause
 * request hangs that look like code failures. This script kills wrangler and
 * workerd by command line in its own cleanup, and CI must not run two
 * instances concurrently on one runner.
 */

import { spawn, execSync } from "node:child_process";
import {
  existsSync,
  readFileSync,
  readdirSync,
  writeFileSync,
  rmSync,
} from "node:fs";
import path from "node:path";

// Accept both invocation roots: repo root and apps/web. Everything after
// this block runs with apps/web as the working directory.
const WEB_DIR = path.resolve(process.cwd(), "apps/web");
if (existsSync(path.join(WEB_DIR, "wrangler.jsonc"))) {
  process.chdir(WEB_DIR);
} else if (!existsSync(path.join(process.cwd(), "wrangler.jsonc"))) {
  console.error("Run from the repository root or apps/web.");
  process.exit(1);
}

const PORT = 8787;
const BASE = `http://127.0.0.1:${PORT}`;
const LOG = path.join(process.cwd(), ".wrangler-smoke.log");
const DEV_VARS = path.join(process.cwd(), ".dev.vars");

/**
 * Dummy credentials that satisfy production env validation's shape checks so
 * boot completes. Nothing here is a real secret; no real backend is contacted
 * by the smoke assertions (static assets and the prerendered login page do
 * not touch Firestore; /api/health's backend calls fail fast over REST).
 */
const SMOKE_ENV = {
  APP_URL: "https://shipin-smoke.example.test",
  APP_ALLOWED_ORIGINS: "https://shipin-smoke.example.test",
  FIREBASE_ADMIN_PROJECT_ID: "smoke-project",
  FIREBASE_ADMIN_CLIENT_EMAIL: "smoke@smoke-project.iam.gserviceaccount.com",
  FIREBASE_ADMIN_PRIVATE_KEY:
    "-----BEGIN PRIVATE KEY-----\nMIIBVAIBADANBgkqhkiG9w0BAQEFAASCAT4wggE6AgEAAkEA0 smoke-placeholder-key-not-a-real-credential\n-----END PRIVATE KEY-----\n",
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
  UPSTASH_REDIS_REST_URL: "https://smoke.upstash.example.test",
  UPSTASH_REDIS_REST_TOKEN: "smoke-upstash-token",
  BREACH_ALERT_WEBHOOK_URL: "https://hooks.example.test/smoke-alert",
  CRON_SECRET: "smoke-cron-secret",
  // The E2E acknowledgement is not needed: these dummies are the honest
  // configuration for a smoke run, not a disabled control.
};

let wrangler = null;

function cleanup() {
  if (wrangler && !wrangler.killed) {
    try {
      wrangler.kill("SIGTERM", { forceKillAfterDelay: 5000 });
    } catch {
      /* already gone */
    }
  }
  // Kill by command line: orphaned workerd instances from earlier runs are
  // the documented cause of false request hangs.
  try {
    if (process.platform === "win32") {
      execSync(
        `powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'wrangler|workerd|miniflare' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"`,
        { stdio: "ignore", timeout: 30_000 }
      );
    }
  } catch {
    /* best effort */
  }
  try {
    rmSync(DEV_VARS, { force: true });
  } catch {
    /* nothing to clean */
  }
}

async function waitForReady(logPath, timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (existsSync(logPath)) {
      const text = readFileSync(logPath, "utf8");
      if (text.includes("Ready on")) return true;
      if (text.includes("Address already in use")) {
        throw new Error(
          "Port 8787 is already in use — a previous wrangler instance survived. Kill it and re-run."
        );
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

async function fetchWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const started = Date.now();
    const res = await fetch(url, { signal: controller.signal });
    return { status: res.status, ms: Date.now() - started };
  } finally {
    clearTimeout(timer);
  }
}

function firstStaticAsset() {
  const chunksDir = path.join(
    process.cwd(),
    ".open-next/assets/_next/static/chunks"
  );
  if (!existsSync(chunksDir)) return null;
  return readdirSync(chunksDir).find((f) => f.endsWith(".js")) ?? null;
}

function printLogExcerpt() {
  try {
    const text = readFileSync(LOG, "utf8");
    const lines = text.split("\n").filter((l) => !l.includes("(hidden)"));
    const fatal = lines.filter(
      (l) => l.includes("FATAL") || l.includes("ERROR")
    );
    console.error("--- wrangler log excerpt (errors/FATAL) ---");
    console.error(
      (fatal.length ? fatal : lines.slice(-20)).join("\n").slice(0, 4000)
    );
  } catch {
    console.error("(no wrangler log available)");
  }
}

process.on("exit", cleanup);
process.on("SIGINT", () => process.exit(130));

async function main() {
  // Kill leftovers FIRST: an orphaned wrangler/workerd from a previous run
  // holds the port and every request then hangs against a dead runtime -
  // observed on Windows. Idempotent, safe when nothing is running.
  cleanup();
  await new Promise((r) => setTimeout(r, 2000));

  if (!existsSync(path.join(process.cwd(), ".open-next/worker.js"))) {
    console.error("No .open-next/worker.js — run `npm run cf:build` first.");
    process.exit(1);
  }

  writeFileSync(
    DEV_VARS,
    Object.entries(SMOKE_ENV)
      .map(([k, v]) => `${k}=${v}`)
      .join("\n") + "\n"
  );

  wrangler = spawn(
    "npx",
    ["wrangler", "dev", "--port", String(PORT), "--local"],
    {
      cwd: process.cwd(),
      shell: process.platform === "win32",
      stdio: ["ignore", "pipe", "pipe"],
      detached: false,
    }
  );
  const logStream = [];
  wrangler.stdout.on("data", (d) => logStream.push(String(d)));
  wrangler.stderr.on("data", (d) => logStream.push(String(d)));
  // Periodically flush to the log file so waitForReady can read it.
  const flusher = setInterval(() => {
    try {
      writeFileSync(LOG, logStream.join(""));
    } catch {
      /* retry on next tick */
    }
  }, 1000);

  let failures = 0;
  try {
    const ready = await waitForReady(LOG, 90_000);
    if (!ready) {
      console.error("wrangler dev did not report Ready within 90s.");
      printLogExcerpt();
      process.exit(1);
    }
    // Warm-up request: the first hit compiles routes in the worker.
    await fetchWithTimeout(`${BASE}/login`, 30_000).catch(() => null);

    const checks = [];
    const asset = firstStaticAsset();
    if (asset) {
      checks.push(["static asset", `/_next/static/chunks/${asset}`, 200]);
    } else {
      console.warn("WARN no static chunk found to assert the assets binding");
    }
    checks.push(["login page (prerendered)", "/login", 200]);
    checks.push(["landing page", "/", 200]);
    checks.push(["api/health answers at all", "/api/health", null]);

    for (const [label, urlPath, expected] of checks) {
      let result;
      try {
        result = await fetchWithTimeout(`${BASE}${urlPath}`, 30_000);
      } catch (error) {
        console.error(
          `FAIL ${label} ${urlPath}: no response within timeout (${error.name})`
        );
        failures += 1;
        continue;
      }
      const ok = expected === null ? true : result.status === expected;
      const mark = ok ? "PASS" : "FAIL";
      console.log(
        `${mark} ${label} ${urlPath} -> ${result.status} in ${result.ms}ms${expected === null ? " (any status accepted)" : ""}`
      );
      if (!ok) failures += 1;
    }
  } finally {
    clearInterval(flusher);
  }

  if (failures > 0) {
    printLogExcerpt();
    console.error(`\n${failures} check(s) failed.`);
    process.exit(1);
  }
  console.log("\nSmoke passed.");
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  printLogExcerpt();
  process.exit(1);
});
