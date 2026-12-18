#!/usr/bin/env node
/**
 * Measure the CPU each route actually spends, from `wrangler tail`.
 *
 * Why this exists: Workers Free allows 10 ms of CPU per invocation and the plan
 * gives each isolate a rollover bank that hides the overrun until it drains — so
 * a site can look healthy and then fail every request in a burst. Reading
 * `cpuTime` per route is the only way to know whether the app fits, whether a
 * limit increase was granted, or whether a change made it worse.
 *
 * Usage (from the repository root):
 *
 *   node scripts/measure-worker-cpu.mjs                       # shipin-web, production URL
 *   node scripts/measure-worker-cpu.mjs --worker shipin-web --url https://...
 *   node scripts/measure-worker-cpu.mjs --paths /,/pricing,/api/health
 *
 * Each path is requested twice: the first request on a fresh isolate includes
 * startup CPU, the second is the warm cost that decides whether a steady stream
 * of traffic stays inside the limit.
 *
 * Cold vs warm: `worker.ts` logs an `isolate_first_request` marker from module
 * scope on the first invocation of each isolate. An event whose logs carry that
 * marker is the cold one for its isolate; every other event is warm. So the
 * split is observed, not guessed from a bimodal cpuTime.
 */
import { spawn, spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WEB = path.join(ROOT, "apps", "web");

const args = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i !== -1 && args[i + 1] ? args[i + 1] : fallback;
};

const WORKER = flag("worker", "shipin-web");
const URL = flag(
  "url",
  "https://shipin-web.contact-shipin.workers.dev"
).replace(/\/$/, "");
const PATHS = flag("paths", "/,/pricing,/login,/status,/api/health").split(",");

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Split concatenated pretty-printed JSON objects out of the tail stream. */
function parseEvents(text) {
  const out = [];
  let depth = 0;
  let start = -1;
  let inStr = false;
  let esc = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (start === -1) {
      if (c === "{") {
        start = i;
        depth = 1;
      }
      continue;
    }
    if (inStr) {
      if (esc) esc = false;
      else if (c === "\\") esc = true;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') {
      inStr = true;
      continue;
    }
    if (c === "{") depth++;
    else if (c === "}") {
      depth--;
      if (depth === 0) {
        try {
          out.push(JSON.parse(text.slice(start, i + 1)));
        } catch {
          // A fragment, not an event.
        }
        start = -1;
      }
    }
  }
  return out;
}

function startTail() {
  // On Windows `npx` is a .cmd shim, so spawn it through cmd.exe explicitly
  // rather than with `shell: true` (which warns about unescaped arguments).
  const child =
    process.platform === "win32"
      ? spawn(
          "cmd.exe",
          ["/c", "npx", "wrangler", "tail", WORKER, "--format", "json"],
          { cwd: WEB, stdio: ["ignore", "pipe", "pipe"] }
        )
      : spawn("npx", ["wrangler", "tail", WORKER, "--format", "json"], {
          cwd: WEB,
          stdio: ["ignore", "pipe", "pipe"],
        });
  let buffer = "";
  child.stdout.on("data", (chunk) => (buffer += chunk.toString()));
  child.stderr.on("data", () => {});
  return {
    child,
    text: () => buffer,
    stop() {
      if (process.platform === "win32") {
        // Killing the cmd.exe wrapper alone leaves the wrangler child running.
        spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], {
          stdio: "ignore",
        });
      } else {
        child.kill("SIGTERM");
      }
    },
  };
}

async function probe(urlPath) {
  try {
    const response = await fetch(`${URL}${urlPath}`, {
      signal: AbortSignal.timeout(30_000),
    });
    await response.arrayBuffer();
    return response.status;
  } catch (error) {
    return `ERR ${error.message}`;
  }
}

const tail = startTail();
console.log(`tailing ${WORKER}; waiting for the stream…`);
await sleep(8_000);

const statuses = new Map();
for (const urlPath of PATHS) {
  for (let pass = 1; pass <= 2; pass++) {
    const status = await probe(urlPath);
    statuses.set(`${urlPath}#${pass}`, status);
    process.stdout.write(`${urlPath} #${pass} -> ${status}\n`);
    await sleep(2_000);
  }
}

await sleep(6_000);
tail.stop();

const events = parseEvents(tail.text()).filter((e) => e.outcome !== undefined);

/** The marker worker.ts logs once per isolate, on its first invocation. */
function coldMarker(logs) {
  for (const entry of logs ?? []) {
    const message = (entry.message ?? []).join("");
    if (!message.includes("isolate_first_request")) continue;
    try {
      return JSON.parse(message);
    } catch {
      return { event: "isolate_first_request" };
    }
  }
  return null;
}

const rows = events.map((e) => {
  const url = (e.event?.request?.url ?? "").replace(URL, "") || "/";
  const marker = coldMarker(e.logs);
  return {
    route: url.split("?")[0],
    method: e.event?.request?.method ?? "?",
    outcome: e.outcome,
    cpu: e.cpuTime,
    wall: e.wallTime,
    cold: marker !== null,
    bootWallMs: marker?.bootWallMs,
  };
});

console.log(
  "\nroute                     method  outcome        cpu(ms)  wall(ms)  temp"
);
for (const row of rows) {
  console.log(
    `${row.route.padEnd(25)} ${row.method.padEnd(7)} ${row.outcome.padEnd(14)} ${String(row.cpu).padStart(7)} ${String(row.wall).padStart(9)}  ${row.cold ? "cold" : "warm"}`
  );
}

const median = (values) => {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2
    ? sorted[mid]
    : Math.round((sorted[mid - 1] + sorted[mid]) / 2);
};

if (rows.length > 0) {
  const cold = rows.filter((r) => r.cold);
  const warm = rows.filter((r) => !r.cold);
  const bootWalls = cold
    .map((r) => r.bootWallMs)
    .filter((v) => typeof v === "number");
  console.log(
    `\ncold: ${cold.length} invocation(s), cpu median ${median(cold.map((r) => r.cpu)) ?? "-"} ms` +
      (bootWalls.length
        ? `, module-eval wall median ${median(bootWalls)} ms`
        : "") +
      ` | warm: ${warm.length} invocation(s), cpu median ${median(warm.map((r) => r.cpu)) ?? "-"} ms`
  );
}

const failed = rows.filter((r) => r.outcome !== "ok");
if (failed.length) {
  console.log(
    `\n${failed.length} of ${rows.length} invocation(s) did not finish: a Worker CPU limit is being hit.`
  );
  process.exitCode = 1;
} else if (rows.length === 0) {
  console.log("\nNo invocations captured — is the tail stream connecting?");
  process.exitCode = 2;
}
