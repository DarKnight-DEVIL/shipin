#!/usr/bin/env node
/**
 * Verify the R2 bucket allows the browser PUT an inspection clip needs.
 *
 * Failure mode this exists for: the video panel renders, the admin gate passes,
 * `/api/r2/upload-url` returns a URL, and the PUT is then blocked by the
 * browser's CORS check — so nothing reaches storage and nothing on the server
 * reports a problem. `curl` cannot catch it (it ignores CORS), which is why this
 * script sends the actual preflight and reads the response headers.
 *
 * Usage:
 *   npm run check:r2-cors                        # origin from NEXT_PUBLIC_SITE_URL
 *   npm run check:r2-cors -- --origin http://localhost:3000
 *
 * Needs `R2_ACCOUNT_ID` and `R2_BUCKET_NAME` (the npm script loads `.env.local`).
 * The help text is for local use; in production run it with the deployment's
 * own origin, not a guess.
 *
 * This checks the *rule*, not the credentials: a pass means the browser will be
 * allowed to send the PUT, and a signed URL still has to be valid. The upload
 * itself is verified in the admin panel (DEPLOYMENT.md → Cloudflare R2 bucket
 * setup).
 */

import { pathToFileURL } from "node:url";

import {
  corsVerdict,
  isPlaceholderR2AccountId,
  preflightRequest,
  suggestedRule,
} from "./lib/r2Cors.mjs";

function argValue(name) {
  const prefix = `--${name}=`;
  const inline = process.argv.find((arg) => arg.startsWith(prefix));
  if (inline) return inline.slice(prefix.length);

  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

function describeError(error) {
  if (!(error instanceof Error)) return String(error);
  const code = error.cause?.code ?? error.cause?.message;
  return code ? `${error.message} (${code})` : error.message;
}

async function main() {
  const accountId = process.env.R2_ACCOUNT_ID;
  const bucket = process.env.R2_BUCKET_NAME;

  if (!accountId || !bucket) {
    console.error("❌ R2_ACCOUNT_ID and R2_BUCKET_NAME are required.");
    process.exit(1);
  }

  if (isPlaceholderR2AccountId(accountId)) {
    console.log(
      `⏭️  Skipped: R2_ACCOUNT_ID is a placeholder (not a 32-char hex Cloudflare account id), so there is no real bucket endpoint to preflight. Set the real R2 credentials to run this check.`
    );
    process.exit(0);
  }

  const origin = argValue("origin") ?? process.env.NEXT_PUBLIC_SITE_URL;

  if (!origin || !/^https?:\/\//.test(origin)) {
    console.error(
      "❌ Pass the site origin, e.g. --origin https://shipin.example.com (or set NEXT_PUBLIC_SITE_URL)."
    );
    process.exit(1);
  }

  const { url, init } = preflightRequest({ accountId, bucket, origin });

  let response;
  try {
    response = await fetch(url, init);
  } catch (error) {
    console.error(`❌ Could not reach the bucket: ${describeError(error)}`);
    process.exit(1);
  }

  const verdict = corsVerdict({
    status: response.status,
    headers: response.headers,
    origin,
  });

  if (!verdict.ok) {
    console.error(`❌ CORS preflight for ${origin} failed: ${verdict.reason}`);
    console.error("");
    console.error(
      "Add this rule to the bucket (Cloudflare → R2 → Settings → CORS):"
    );
    console.error("");
    console.error(suggestedRule(origin));
    process.exit(1);
  }

  console.log(`✅ ${origin} may PUT to ${bucket}: ${verdict.reason}`);
  console.log(
    "   Still verify one real upload in the admin warehouse panel — this only proves the rule."
  );
}

// Only run when executed, so the helpers stay importable.
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  await main();
}
