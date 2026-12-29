/**
 * The authorized-domains check must verify, not just skip.
 *
 * The script exits 0 both when the host is authorized AND when it could not
 * run at all (no credentials). A CI runner without a token therefore looks
 * green while verifying nothing - the skip path is the gap that once made this
 * gate vacuous. These tests pin both behaviors through the script's documented
 * `IDENTITY_TOOLKIT_BASE_URL` override, against a local mock of the Identity
 * Toolkit Admin API, so no real Firebase project is ever touched.
 *
 * The spawned child gets a PATH that contains only node's own directory: the
 * gcloud fallbacks (`config get-value project`, `auth print-access-token`)
 * must not be able to resolve on a developer's machine, or the "skipped" case
 * would silently become a real API call against whatever project is signed in.
 */

import { spawn } from "node:child_process";
import http from "node:http";
import path from "node:path";
import type { AddressInfo } from "node:net";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

const SCRIPT = path.resolve(
  import.meta.dirname,
  "check-authorized-domains.mjs"
);
const NODE_DIR = path.dirname(process.execPath);
const HOST = "https://canonical.example.com";

/**
 * Keep the ambient env (Node and Windows need it), point PATH at Node's
 * directory only so no `gcloud` can resolve, and clear the credential env vars.
 * Without this, the skipped case would use a signed-in developer's gcloud and
 * call the real API.
 */
function hermeticEnv(extraEnv: Record<string, string>) {
  const env: NodeJS.ProcessEnv = { ...process.env };

  // PATH is spelled `Path` on Windows; strip whichever spelling exists.
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === "PATH") delete env[key];
  }
  delete env.FIREBASE_PROJECT_ID;
  delete env.GCLOUD_PROJECT;
  delete env.NEXT_PUBLIC_FIREBASE_PROJECT_ID;
  delete env.FIREBASE_ACCESS_TOKEN;

  return { ...env, PATH: NODE_DIR, ...extraEnv };
}

/**
 * Spawn the script with the hermetic env and await its exit.
 *
 * Async `spawn` rather than `spawnSync`: the mock server lives in this process,
 * and a sync spawn would block the event loop so the server could never answer
 * the child's request - the child's `fetch` would wait on its own parent and
 * time out. That deadlock is the whole reason the API cases must be async.
 */
function runCheck(extraEnv: Record<string, string>): Promise<{
  status: number;
  stdout: string;
  stderr: string;
}> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT], {
      env: hermeticEnv(extraEnv),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`check did not exit within 30s (stdout: ${stdout})`));
    }, 30_000);

    child.stdout.on("data", (d: Buffer) => {
      stdout += d.toString("utf8");
    });
    child.stderr.on("data", (d: Buffer) => {
      stderr += d.toString("utf8");
    });
    child.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ status: code ?? -1, stdout, stderr });
    });
  });
}

/** Listen on an ephemeral localhost port and return the base URL. */
function listen(server: http.Server): Promise<string> {
  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      resolve(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
    });
  });
}

describe("check-authorized-domains", () => {
  let server: http.Server;
  let baseUrl = "";
  let domains: string[] = [];

  beforeAll(async () => {
    // The single endpoint the script ever calls: GET /admin/v2/projects/{p}/config
    server = http.createServer((req, res) => {
      if (
        req.method === "GET" &&
        /^\/admin\/v2\/projects\/[^/]+\/config$/.test(req.url ?? "")
      ) {
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ authorizedDomains: domains }));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    baseUrl = await listen(server);
  });

  afterAll(() => {
    server.closeAllConnections();
    server.close();
  });

  it("passes when the canonical host is on the list", async () => {
    domains = ["firebaseapp.com", "canonical.example.com"];
    const result = await runCheck({
      FIREBASE_PROJECT_ID: "test-project",
      FIREBASE_ACCESS_TOKEN: "test-token",
      NEXT_PUBLIC_APP_URL: HOST,
      IDENTITY_TOOLKIT_BASE_URL: baseUrl,
    });

    expect(result.status).toBe(0);
    expect(result.stdout).toContain("canonical.example.com is authorized");
  });

  it("fails when the canonical host is missing from the list", async () => {
    domains = ["firebaseapp.com", "other.example.com"];
    const result = await runCheck({
      FIREBASE_PROJECT_ID: "test-project",
      FIREBASE_ACCESS_TOKEN: "test-token",
      NEXT_PUBLIC_APP_URL: HOST,
      IDENTITY_TOOLKIT_BASE_URL: baseUrl,
    });

    expect(result.status).toBe(1);
    expect(result.stderr).toContain("NOT in the authorized domains");
    expect(result.stderr).toContain("auth/unauthorized-domain");
  });

  it("skips with exit 0 when no credentials are configured", async () => {
    domains = ["canonical.example.com"];
    const result = await runCheck({
      NEXT_PUBLIC_APP_URL: HOST,
      IDENTITY_TOOLKIT_BASE_URL: baseUrl,
    });

    // Skipped is a pass by design (a missing token must not fail a local run),
    // but the message must say so explicitly.
    expect(result.status).toBe(0);
    expect(result.stdout).toContain("Skipped:");
    expect(result.stdout).toContain("was not checked");
  });

  it("fails when the API rejects the token", async () => {
    const denied = http.createServer((req, res) => {
      res.writeHead(401, { "content-type": "application/json" });
      res.end(JSON.stringify({ error: { message: "Unauthorized" } }));
    });
    const deniedUrl = await listen(denied);
    const result = await runCheck({
      FIREBASE_PROJECT_ID: "test-project",
      FIREBASE_ACCESS_TOKEN: "bad-token",
      NEXT_PUBLIC_APP_URL: HOST,
      IDENTITY_TOOLKIT_BASE_URL: deniedUrl,
    });

    denied.closeAllConnections();
    denied.close();
    expect(result.status).toBe(1);
    expect(result.stderr).toContain("HTTP 401");
  });
});
