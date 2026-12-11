#!/usr/bin/env node
/**
 * Cloudflare Workers smoke test for the OpenNext build.
 *
 * Boots `wrangler dev --local` (workerd, no Cloudflare account needed) against
 * the `.open-next` build and asserts three contract points:
 *   1. a static asset serves through the assets binding (200),
 *   2. the prerendered login page serves (200 — the OpenNext routing path),
 *   3. a dynamic API route answers within the timeout at all (any status).
 *
 * SMOKE_RUNS (default 1) boots and checks that many times in sequence,
 * killing the runtime between runs, and prints a pass-rate summary:
 *   `smoke: 3/5 runs green (static: 5/5, login: 3/5, health: 5/5)`
 *
 * Exit behaviour:
 *   - single run (SMOKE_RUNS=1): exit non-zero unless everything passes —
 *     the blocking-gate semantics.
 *   - multi-run: measurement mode; exit non-zero only when ZERO runs pass
 *     (a completely broken build), because the point of N>1 is to measure
 *     the flake rate without failing CI on it.
 *
 * Operational notes learned the hard way (documented in
 * docs/CLOUDFLARE-MIGRATION.md): orphaned workerd instances cause request
 * hangs that look like code failures, so this script kills wrangler/workerd
 * by command line before every boot and waits for the port to actually free
 * between runs. Run one smoke at a time per machine.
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
const RUNS = Math.max(1, Number(process.env.SMOKE_RUNS ?? "1") || 1);
const LOG = path.join(process.cwd(), ".wrangler-smoke.log");
const DEV_VARS = path.join(process.cwd(), ".dev.vars");

/**
 * Dummy credentials that satisfy production env validation's shape checks so
 * boot completes. Nothing here is a real secret. The Upstash URL must match
 * the rate limiter's `*.upstash.io` shape check — an earlier dummy that
 * failed it made every dynamic route 500 and cost several experiment cycles.
 */
const SMOKE_ENV = {
  APP_URL: "https://shipin-smoke.example.test",
  APP_ALLOWED_ORIGINS: "https://shipin-smoke.example.test",
  FIREBASE_ADMIN_PROJECT_ID: "smoke-project",
  FIREBASE_ADMIN_CLIENT_EMAIL: "smoke@smoke-project.iam.gserviceaccount.com",
  FIREBASE_ADMIN_PRIVATE_KEY:
    "-----BEGIN PRIVATE KEY-----\nMIIBVAIBADANBgkqhkiG9w0BAQEFAASCAT4 smoke-placeholder-key-not-a-real-credential\n-----END PRIVATE KEY-----\n",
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

  /*
   * Client env, required at RUNTIME by any page that imports clientEnv:
   * validateClientEnv deliberately lets missing NEXT_PUBLIC_* values through
   * the build (prerendering runs bare) and throws when the app actually
   * serves a page. A CI runner has no .env.local, so without these every
   * HTML route 500s in milliseconds while static assets serve — the exact
   * signature that cost several experiment cycles. Placeholder values, same
   * honesty as the server block above.
   */
  NEXT_PUBLIC_APP_URL: "https://shipin-smoke.example.test",
  NEXT_PUBLIC_FIREBASE_API_KEY: "smoke-firebase-api-key",
  NEXT_PUBLIC_FIREBASE_APP_ID: "smoke-firebase-app-id",
  NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN: "smoke-project.firebaseapp.com",
  NEXT_PUBLIC_FIREBASE_PROJECT_ID: "smoke-project",
  NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID: "smoke-sender-id",
  NEXT_PUBLIC_PAYPAL_CLIENT_ID: "smoke-paypal-client-id",
};

let wrangler = null;

/** Kill wrangler/workerd by command line; safe when nothing is running. */
function killLeftovers() {
  if (wrangler && !wrangler.killed) {
    try {
      wrangler.kill("SIGTERM");
    } catch {
      /* already gone */
    }
    wrangler = null;
  }
  try {
    if (process.platform === "win32") {
      execSync(
        `powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -match 'wrangler|workerd|miniflare' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"`,
        { stdio: "ignore", timeout: 30_000 }
      );
    } else {
      // wrangler.kill() does not take down the workerd child on Linux —
      // observed in CI as "port free: 0/4": one surviving runtime held the
      // port and every later run silently skipped booting.
      execSync("pkill -f 'wrangler dev' || true; pkill -f workerd || true", {
        stdio: "ignore",
        timeout: 30_000,
      });
    }
  } catch {
    /* best effort */
  }
}

async function waitPortFree(timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      // Any response (or a fast connection error that is NOT refusal) means
      // something is still listening.
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 1500);
      try {
        await fetch(`${BASE}/`, { signal: controller.signal });
        // Got a response: still occupied.
        clearTimeout(timer);
        await new Promise((r) => setTimeout(r, 1000));
        continue;
      } catch (error) {
        clearTimeout(timer);
        if (error.name === "AbortError") {
          // Timed out mid-request: something is listening but stuck.
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        // Connection refused: the port is free.
        return true;
      }
    } catch {
      await new Promise((r) => setTimeout(r, 500));
    }
  }
  return false;
}

function firstStaticAsset() {
  const chunksDir = path.join(
    process.cwd(),
    ".open-next/assets/_next/static/chunks"
  );
  if (!existsSync(chunksDir)) return null;
  return readdirSync(chunksDir).find((f) => f.endsWith(".js")) ?? null;
}

async function fetchWithTimeout(url, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const started = Date.now();
    const res = await fetch(url, { signal: controller.signal });
    const body = await res.text().catch(() => "");
    return { status: res.status, ms: Date.now() - started, body };
  } finally {
    clearTimeout(timer);
  }
}

function printLogExcerpt() {
  try {
    const text = readFileSync(LOG, "utf8");
    const lines = text.split("\n").filter((l) => !l.includes("(hidden)"));
    const interesting = lines.filter(
      (l) =>
        l.includes("FATAL") ||
        l.includes("ERROR") ||
        l.includes("onRequestError") ||
        l.includes("Error")
    );
    console.error("--- wrangler log excerpt (errors) ---");
    console.error(
      (interesting.length ? interesting : lines.slice(-20))
        .join("\n")
        .slice(0, 4000)
    );
  } catch {
    console.error("(no wrangler log available)");
  }
}

process.on("exit", () => {
  killLeftovers();
  try {
    rmSync(DEV_VARS, { force: true });
  } catch {
    /* nothing to clean */
  }
});
process.on("SIGINT", () => process.exit(130));

async function waitForReady(timeoutMs) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (existsSync(LOG)) {
      const text = readFileSync(LOG, "utf8");
      if (text.includes("Ready on")) return true;
      if (text.includes("Address already in use")) {
        throw new Error(
          `Port ${PORT} is already in use — a previous wrangler instance survived. Kill it and re-run.`
        );
      }
    }
    await new Promise((r) => setTimeout(r, 1000));
  }
  return false;
}

/**
 * One boot + checks cycle. Returns { green, results } where results carries
 * per-check outcome so the summary can say WHICH contract is flaky.
 */
async function runOnce(runIndex) {
  killLeftovers();
  if (!(await waitPortFree(20_000))) {
    return {
      green: false,
      results: [
        { label: "port free", ok: false, note: "port stayed occupied" },
      ],
    };
  }

  try {
    rmSync(LOG, { force: true });
  } catch {
    /* nothing to clean */
  }

  wrangler = spawn(
    "npx",
    ["wrangler", "dev", "--port", String(PORT), "--local"],
    {
      cwd: process.cwd(),
      shell: process.platform === "win32",
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
  const logStream = [];
  wrangler.stdout.on("data", (d) => logStream.push(String(d)));
  wrangler.stderr.on("data", (d) => logStream.push(String(d)));
  const flusher = setInterval(() => {
    try {
      writeFileSync(LOG, logStream.join(""));
    } catch {
      /* retry next tick */
    }
  }, 1000);

  try {
    if (!(await waitForReady(90_000))) {
      printLogExcerpt();
      return {
        green: false,
        results: [{ label: "boot", ok: false, note: "no Ready within 90s" }],
      };
    }

    // Warm-up: the first hit compiles routes in the worker.
    await fetchWithTimeout(`${BASE}/login`, 30_000).catch(() => null);

    const checks = [];
    const asset = firstStaticAsset();
    if (asset) {
      checks.push(["static asset", `/_next/static/chunks/${asset}`, 200]);
    }
    checks.push(["login page (prerendered)", "/login", 200]);
    checks.push(["landing page", "/", 200]);
    checks.push(["api/health answers at all", "/api/health", null]);

    const results = [];
    for (const [label, urlPath, expected] of checks) {
      try {
        /*
         * /api/health gets 120s, not 30s: in the smoke env the placeholder
         * Firebase credentials are rejected by Google, and gax retries the
         * rejected REST read with its own backoff (~34s end to end, measured
         * 2026-12-11). The check's contract is "answers at all", so a slow
         * but complete degraded answer is a PASS. The live worker with real
         * credentials answers in ~2s; this only affects the credential-less
         * smoke path.
         */
        const timeoutMs = urlPath === "/api/health" ? 120_000 : 30_000;
        const result = await fetchWithTimeout(`${BASE}${urlPath}`, timeoutMs);
        const ok = expected === null ? true : result.status === expected;
        results.push({
          label,
          ok,
          note: `${result.status} in ${result.ms}ms${expected === null ? " (any status accepted)" : ""}`,
        });
        console.log(
          `run ${runIndex} ${ok ? "PASS" : "FAIL"} ${label} ${urlPath} -> ${result.status} in ${result.ms}ms`
        );
      } catch (error) {
        results.push({ label, ok: false, note: `no response (${error.name})` });
        console.log(
          `run ${runIndex} FAIL ${label} ${urlPath}: no response within timeout (${error.name})`
        );
      }
    }
    return { green: results.every((r) => r.ok), results };
  } finally {
    clearInterval(flusher);
  }
}

async function main() {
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

  const perCheckTally = new Map();
  let greenRuns = 0;
  let lastFailureExcerptPrinted = false;

  for (let i = 1; i <= RUNS; i++) {
    console.log(`--- smoke run ${i}/${RUNS} ---`);
    const { green, results } = await runOnce(i);
    if (green) greenRuns += 1;
    for (const r of results) {
      const tally = perCheckTally.get(r.label) ?? { pass: 0, total: 0 };
      tally.total += 1;
      if (r.ok) tally.pass += 1;
      perCheckTally.set(r.label, tally);
    }
    if (!green && i === RUNS && greenRuns === 0) {
      // Only the last run's excerpt matters for a diagnosis, and only when
      // nothing ever passed.
      printLogExcerpt();
      lastFailureExcerptPrinted = true;
    }
  }

  killLeftovers();

  const tallyLine = [...perCheckTally.entries()]
    .map(([label, t]) => `${label}: ${t.pass}/${t.total}`)
    .join(", ");
  console.log(`\nsmoke: ${greenRuns}/${RUNS} runs green (${tallyLine})`);

  if (greenRuns === 0) {
    if (!lastFailureExcerptPrinted) printLogExcerpt();
    console.error("No run passed.");
    process.exit(1);
  }
  if (RUNS === 1 && greenRuns < RUNS) {
    // Single-run mode keeps the blocking-gate semantics.
    process.exit(1);
  }
  if (greenRuns < RUNS) {
    console.log(
      `Measurement mode: ${RUNS - greenRuns} of ${RUNS} runs failed — see docs/CLOUDFLARE-MIGRATION.md.`
    );
  }
  console.log("Smoke passed.");
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  printLogExcerpt();
  process.exit(1);
});
