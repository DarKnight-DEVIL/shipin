#!/usr/bin/env node
/**
 * Weekly upstream watch: is the Cloudflare Workers Firestore blocker fixed?
 *
 * The Workers migration (docs/CLOUDFLARE-MIGRATION.md) is blocked by one
 * dependency shape, not by our code:
 *
 *   @google-cloud/firestore → google-gax → (eager, top-level)
 *     require("@grpc/proto-loader") → protobufjs/ext/descriptor →
 *     @protobufjs/codegen → Function.apply  ← workerd forbids at request time
 *
 * This script checks the three places a fix could land, against the LATEST
 * published versions (not our installed ones):
 *
 *   1. google-gax — the eager top-level `require("@grpc/proto-loader")` is
 *      gone from build/src/grpc.js (lazy or removed).
 *   2. @protobufjs/codegen — the dynamic `Function.apply(null, …)` codegen is
 *      gone or changed shape.
 *   3. @google-cloud/firestore — a version beyond the 9.x line that carries a
 *      different dependency shape.
 *
 * Exit codes and behaviour:
 *   - blocked (today's normal state): exit 0, prints the checked versions —
 *     the weekly job stays green while nothing changed.
 *   - UNBLOCKED: sends an alert through ALERT_WEBHOOK_URL (the same Discord
 *     channel the other crons use) and exits 1, so the scheduled run shows
 *     red in Actions history and the alert reaches the operator. A red job
 *     here is GOOD news: it means the migration can resume.
 *   - infrastructure error (npm/pack failure): exit 2 with the reason, no
 *     alert — a broken check must not page anyone.
 *
 * Run: `node scripts/check-cloudflare-upstream.mjs` (needs network).
 */

import { execFileSync } from "node:child_process";
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  existsSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import https from "node:https";

const EAGER_REQUIRE =
  /(^|\n)const\s+\w+\s*=\s*__importStar\(require\("@grpc\/proto-loader"\)\)/;
const CODEGEN_EVAL =
  /Function\.apply\(null,\s*scopeParams\)\.apply\(null,\s*scopeValues\)/;

const NPM = process.platform === "win32" ? "npm.cmd" : "npm";
const SPAWN_OPTS = { shell: process.platform === "win32" };

function npmView(pkg, field) {
  return execFileSync(NPM, ["view", pkg, field], {
    encoding: "utf8",
    timeout: 60_000,
    ...SPAWN_OPTS,
  }).trim();
}

/** Download a package tarball and return the content of one file in it. */
function packFile(pkg, fileInPackage) {
  const dir = mkdtempSync(path.join(tmpdir(), "upstream-watch-"));
  try {
    execFileSync(NPM, ["pack", pkg, "--pack-destination", dir], {
      cwd: tmpdir(),
      timeout: 120_000,
      stdio: ["ignore", "ignore", "ignore"],
      ...SPAWN_OPTS,
    });
    const tgz = readdirOne(dir);
    // Relative filenames only: GNU tar misreads a drive-letter `-f C:\…`
    // as a remote host, and the Windows-shipped tar does not support
    // --force-local. Running with cwd=dir avoids both.
    execFileSync(
      "tar",
      [
        "-xzf",
        path.basename(tgz),
        "package/" + fileInPackage.split("/").join("/"),
      ],
      {
        cwd: dir,
        timeout: 60_000,
        stdio: ["ignore", "ignore", "ignore"],
      }
    );
    const file = path.join(dir, "package", fileInPackage);
    if (!existsSync(file)) return null;
    return readFileSync(file, "utf8");
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true });
    } catch {
      /* temp cleanup best effort */
    }
  }
}

function readdirOne(dir) {
  const files = readdirSync(dir).filter((f) => f.endsWith(".tgz"));
  if (files.length !== 1)
    throw new Error(`expected one tarball, got ${files.length}`);
  return path.join(dir, files[0]);
}

function postAlert(message) {
  const url = process.env.ALERT_WEBHOOK_URL;
  if (!url) {
    console.error("ALERT_WEBHOOK_URL not set; alert not sent. Message:");
    console.error(message);
    return;
  }
  const body = JSON.stringify({
    content: `**Cloudflare migration unblocked** — the Firestore-on-Workers dependency blocker may be fixed upstream. ${message}\nResume per docs/CLOUDFLARE-MIGRATION.md (secrets → staging → Playwright → DNS).`,
  });
  const req = https.request(
    url,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "content-length": Buffer.byteLength(body),
      },
      timeout: 15_000,
    },
    (res) => {
      res.resume();
      console.log(`alert sent (HTTP ${res.statusCode}).`);
    }
  );
  req.on("error", (error) => {
    console.error(
      `alert delivery failed (${error.name}); the red job is still the signal.`
    );
  });
  req.end(body);
}

function main() {
  const checks = [];

  // 1. google-gax: eager proto-loader require gone?
  const gaxVersion = npmView("google-gax", "version");
  const grpcJs = packFile("google-gax", "build/src/grpc.js");
  if (grpcJs === null) {
    console.error(
      "google-gax build/src/grpc.js not found in the published package — shape changed; re-inspect this script."
    );
    process.exit(2);
  }
  const gaxEager = EAGER_REQUIRE.test(grpcJs);
  checks.push({
    name: "google-gax eager proto-loader require",
    version: gaxVersion,
    blocked: gaxEager,
  });

  // 2. protobufjs codegen: dynamic Function.apply still there? The file
  //    moved (protobufjs 8: src/util/codegen.js; older: src/codegen.js or
  //    the @protobufjs/codegen package).
  const pbVersion = npmView("protobufjs", "version");
  const codegenCandidates = ["src/util/codegen.js", "src/codegen.js"];
  let codegenAlt = null;
  for (const candidate of codegenCandidates) {
    codegenAlt = packFile("protobufjs", candidate);
    if (codegenAlt !== null) break;
  }
  if (codegenAlt === null) {
    codegenAlt = packFile("@protobufjs/codegen", "index.js");
  }
  if (codegenAlt === null) {
    console.error(
      "protobufjs codegen source not found in the published package — shape changed; re-inspect this script."
    );
    process.exit(2);
  }
  const pbEval = CODEGEN_EVAL.test(codegenAlt);
  checks.push({
    name: "protobufjs dynamic codegen",
    version: pbVersion,
    blocked: pbEval,
  });

  // 3. @google-cloud/firestore: still on the 9.x line?
  const gcfVersion = npmView("@google-cloud/firestore", "version");
  const gcfStill9 = gcfVersion.startsWith("9.");
  checks.push({
    name: "@google-cloud/firestore major line",
    version: gcfVersion,
    blocked: gcfStill9,
  });

  let blocked = false;
  for (const check of checks) {
    console.log(
      `${check.blocked ? "BLOCKED" : "CHANGED"} — ${check.name} @ ${check.version}`
    );
    if (check.blocked) blocked = true;
  }

  if (!blocked) {
    const message = checks.map((c) => `${c.name} @ ${c.version}`).join("; ");
    console.error(
      "ALL CHECKS CHANGED — the Firestore-on-Workers blocker may be resolved upstream."
    );
    postAlert(message);
    process.exit(1);
  }

  console.log("Still blocked. Weekly check green.");
  process.exit(0);
}

try {
  main();
} catch (error) {
  console.error(
    "Upstream check infrastructure failure (do not page):",
    error instanceof Error ? error.message : error
  );
  process.exit(2);
}
