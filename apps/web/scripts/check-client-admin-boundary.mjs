#!/usr/bin/env node
/**
 * Client/admin boundary check.
 *
 * The 2026-12-03 split moved every admin operation out of customer client
 * modules (warehouse writes, shipment consolidation, the all-tickets
 * subscription) and gave the customer approval flow its own customer route.
 * This check holds that line: it fails when a customer-side file imports an
 * admin module, or when admin code reaches into a customer-only module.
 *
 * Two relationship kinds exist, and both are legitimate when declared:
 *
 *  - SHARED client modules serve both audiences (the signed-in user's own
 *    profile, the support client whose reads and writes the Firestore rules
 *    scope per caller). They are listed in SHARED_CLIENT_MODULES with a
 *    reason. Anything not listed is customer-only.
 *  - ADMIN client modules (`features/admin/**`) may import shared modules,
 *    never customer-only ones.
 *
 * A violation means an operation crossed the audience line: either a
 * customer path reached an admin capability (a privilege hole the rules
 * may or may not catch), or an admin path reached a customer module and
 * will silently break when that module's semantics change for customers.
 * Fix the import, or move the function to the side that owns it.
 */

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const src = path.join(here, "..", "src");

/** Modules both audiences may use, with the reason they are safe to share. */
const SHARED_CLIENT_MODULES = [
  {
    match: /^@\/features\/users\/client\/userProfile$/,
    reason:
      "reads the signed-in user's own profile through the safe projection",
  },
  {
    match: /^@\/features\/support\/client(\/.*)?$/,
    reason:
      "support reads and the one customer write are scoped per caller by the Firestore rules; admin-only views and admin writes live in features/admin/client",
  },
  {
    match: /^@\/features\/shipments\/client\/shipments$/,
    reason:
      "read-only since the 2026-12-04 purification moved the admin writes behind /api/admin routes",
  },
];

/**
 * Individual files that serve both audiences despite living in a customer
 * territory, with the reason. Anything not listed here or in the shared
 * module list above is customer-only.
 */
const SHARED_FILES = [
  {
    match: /^hooks\/useSupport\.tsx?$/,
    reason:
      "dual-role support hook; its admin branch goes through /api/admin/support routes, which enforce requireAdmin server-side",
  },
];

const ADMIN_ONLY_IMPORTS = [
  /^@\/features\/admin\//,
  /^@\/components\/admin\//,
  /^@\/lib\/adminAuth/,
  /^@\/lib\/adminAudit/,
];

/** Customer-only client modules admin code must not import. */
const CUSTOMER_ONLY_CLIENT_MODULES = [
  /^@\/features\/requests\/client\/warehouse$/,
];

const IMPORT_RE = /(?:import|export)\s+(?:[\s\S]*?from\s+)?["']([^"']+)["']/g;

function listFiles(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) listFiles(full, out);
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(full);
  }
  return out;
}

function rel(file) {
  return path.relative(src, file).replace(/\\/g, "/");
}

function isShared(importPath) {
  return SHARED_CLIENT_MODULES.some((s) => s.match.test(importPath));
}

function violationsIn(file, territory) {
  const source = fs.readFileSync(file, "utf8");
  const problems = [];

  for (const match of source.matchAll(IMPORT_RE)) {
    const importPath = match[1];
    if (!importPath.startsWith("@/")) continue;

    if (territory === "customer") {
      if (ADMIN_ONLY_IMPORTS.some((re) => re.test(importPath))) {
        problems.push({ importPath, kind: "customer-imports-admin" });
      }
    }

    if (territory === "admin") {
      if (
        CUSTOMER_ONLY_CLIENT_MODULES.some((re) => re.test(importPath)) &&
        !isShared(importPath)
      ) {
        problems.push({ importPath, kind: "admin-imports-customer-only" });
      }
    }
  }

  return problems;
}

const CUSTOMER_TERRITORIES = [
  "app/(platform)",
  "app/login",
  "components",
  "features/addresses/client",
  "features/notifications/client",
  "features/requests/client",
  "features/shipments/client",
  "features/support/client",
  "features/wallet/client",
  "hooks",
];

const ADMIN_TERRITORIES = ["app/admin", "components/admin", "features/admin"];

const violations = [];

for (const territory of CUSTOMER_TERRITORIES) {
  for (const file of listFiles(path.join(src, territory))) {
    if (rel(file).startsWith("components/admin/")) continue;
    if (SHARED_FILES.some((s) => s.match.test(rel(file)))) continue;
    for (const v of violationsIn(file, "customer")) {
      violations.push({ file: rel(file), ...v });
    }
  }
}

for (const territory of ADMIN_TERRITORIES) {
  for (const file of listFiles(path.join(src, territory))) {
    for (const v of violationsIn(file, "admin")) {
      violations.push({ file: rel(file), ...v });
    }
  }
}

if (violations.length > 0) {
  console.error(`client/admin boundary: ${violations.length} violation(s)\n`);
  for (const v of violations) {
    console.error(`  ${v.file}`);
    console.error(`    imports ${v.importPath} (${v.kind})\n`);
  }
  console.error(
    "Customer code must not import admin modules; admin code must not\nimport customer-only modules. Fix the import, or move the function\nto the side that owns it. Shared modules are declared in this script."
  );
  process.exit(1);
}

process.stdout.write(
  `client/admin boundary: clean (${CUSTOMER_TERRITORIES.length + ADMIN_TERRITORIES.length} territories checked)\n`
);
