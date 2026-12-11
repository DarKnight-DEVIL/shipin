// Push the staging Firebase Admin credentials from a Vercel env-pull file to
// the Cloudflare worker. Values are piped to `wrangler secret put` via stdin
// and never printed.
//
// Usage: node scripts/cloudflare/push-staging-firebase.mjs <env-file>
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const file = process.argv[2];
if (!file) {
  console.error(
    "Usage: node scripts/cloudflare/push-staging-firebase.mjs <env-file>"
  );
  process.exit(1);
}

const text = readFileSync(file, "utf8");
const keys = [
  "FIREBASE_ADMIN_PROJECT_ID",
  "FIREBASE_ADMIN_CLIENT_EMAIL",
  "FIREBASE_ADMIN_PRIVATE_KEY",
];

let ok = 0;
const failures = [];

for (const key of keys) {
  const line = text.split(/\r?\n/).find((l) => l.startsWith(key + "="));
  if (!line) {
    failures.push(`${key} (not in file)`);
    continue;
  }
  const raw = line.slice(key.length + 1);
  // Vercel writes quoted values; private keys carry literal \n escapes.
  const value = raw.replace(/^"(.*)"$/, "$1").replace(/\\n/g, "\n");

  if (value === "[SENSITIVE]" || value.length === 0) {
    failures.push(
      `${key} (redacted or empty — the pull did not carry a real value)`
    );
    continue;
  }

  const result = spawnSync(
    "npx",
    ["wrangler", "secret", "put", key, "--name", "shipin-web"],
    {
      input: value,
      encoding: "utf8",
      shell: true,
      cwd: "C:/Users/darkn/shipin/apps/web",
      stdio: ["pipe", "pipe", "pipe"],
    }
  );

  if (result.status === 0) {
    ok++;
    console.log(`pushed: ${key} (valueLen ${value.length})`);
  } else {
    failures.push(`${key} (wrangler exit ${result.status})`);
  }
}

console.log(
  `done: ${ok}/${keys.length}${failures.length ? " | FAILED: " + failures.join(", ") : ""}`
);
process.exit(failures.length ? 1 : 0);
