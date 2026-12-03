#!/usr/bin/env node
/**
 * Shared cron-alert sender: posts a Discord embed for scheduled-job outcomes.
 *
 * Every workflow that pages the operator goes through this script so the
 * alerts look the same and carry the same context, instead of eight copies of
 * a one-line curl.
 *
 * Usage:
 *   node scripts/cron-alert.mjs --title "Sweep failed" \
 *     [--detail "Why it failed and what to do"] \
 *     [--detail-file <path>]   extra description text (e.g. a job summary)
 *     [--color red|amber|green]
 *     [--link <url>]           makes the embed title clickable
 *     [--strict]               retry delivery and exit 1 on failure (the
 *                              reconcile drill requires proof of delivery;
 *                              default is best-effort, never failing the job)
 *
 * The webhook comes from ALERT_WEBHOOK_URL. Unset means the channel is not
 * configured: the script notes it and (in --strict mode) fails, so the gap
 * stays visible instead of silently swallowing the alert.
 *
 * GitHub Actions context (repository, run number, run URL) is added
 * automatically when present, so the embed links straight to the failing run.
 */

const COLORS = { red: 0xed4245, amber: 0xfee75c, green: 0x57f287 };

function arg(name) {
  const index = process.argv.indexOf(`--${name}`);
  return index === -1 ? undefined : process.argv[index + 1];
}

const title = arg("title");
const colorName = arg("color") ?? "red";
const strict = process.argv.includes("--strict");
const link = arg("link");

if (!title) {
  console.error("cron-alert: --title is required");
  process.exit(2);
}

const webhook = process.env.ALERT_WEBHOOK_URL?.trim();
if (!webhook) {
  console.error(
    "cron-alert: ALERT_WEBHOOK_URL is not set, so this alert reached nobody."
  );
  process.exit(strict ? 1 : 0);
}

let detail = arg("detail") ?? "";
const detailFile = arg("detail-file");
if (detailFile) {
  const { readFileSync } = await import("node:fs");
  detail = `${detail}\n${readFileSync(detailFile, "utf8")}`.trim();
}

// Discord caps an embed description at 4096 characters; job summaries can be
// longer, so keep the head (the summary leads with the verdict) and say so.
const truncated = detail.length > 3900;
const description = truncated
  ? `${detail.slice(0, 3900)}\n…(truncated - full detail in the job summary)`
  : detail;

const runUrl =
  process.env.GITHUB_SERVER_URL && process.env.GITHUB_RUN_ID
    ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`
    : undefined;

const fields = [];
if (process.env.GITHUB_REPOSITORY) {
  fields.push({
    name: "Repository",
    value: process.env.GITHUB_REPOSITORY,
    inline: true,
  });
}
if (process.env.GITHUB_RUN_NUMBER && runUrl) {
  fields.push({
    name: "Run",
    value: `[#${process.env.GITHUB_RUN_NUMBER}](${runUrl})`,
    inline: true,
  });
}

const embed = {
  title: title.slice(0, 256),
  color: COLORS[colorName] ?? COLORS.red,
  fields,
  timestamp: new Date().toISOString(),
  footer: { text: "ShipIN scheduled-job alerts" },
};
if (description) embed.description = description;
if (link) embed.url = link;

const payload = {
  username: "ShipIN Ops",
  embeds: [embed],
};

const attempts = strict ? 3 : 1;
let delivered = false;
for (let attempt = 1; attempt <= attempts && !delivered; attempt++) {
  try {
    const response = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    if (response.ok) {
      console.log("cron-alert: delivered.");
      delivered = true;
    } else {
      console.error(
        `cron-alert: attempt ${attempt} answered HTTP ${response.status}.`
      );
    }
  } catch (error) {
    console.error(`cron-alert: attempt ${attempt} failed: ${error.message}`);
  }
  if (attempt < attempts) {
    await new Promise((resolve) => setTimeout(resolve, attempt * 5000));
  }
}

if (!delivered) {
  console.error("cron-alert: delivery failed after all attempts.");
  process.exitCode = strict ? 1 : 0;
}
