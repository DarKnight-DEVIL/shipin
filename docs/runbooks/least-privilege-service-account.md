# Least-Privilege Service Account for the App Runtime

**Status:** Procedure ready — execution is an operator task (needs GCP console
or `gcloud` with owner rights).
**Related:** `docs/adr/0012` no; see `docs/security/02-THREAT-MODEL.md`
(blast-radius design) and `docs/OPERATIONS.md` §11 (rotation).

## Why

The Firebase Admin SDK is authenticated with a service-account private key
(`FIREBASE_ADMIN_CLIENT_EMAIL` + `FIREBASE_ADMIN_PRIVATE_KEY`). Whatever
account that key belongs to holds every permission the SDK can reach — and the
default accounts GCP hands out (the App Engine default service account, or an
account created with the Editor role) hold **Editor on the whole project**:
Firestore, Cloud Storage, Cloud Run, Pub/Sub, service-account management.

The application needs exactly three things from that key:

| Capability | Where | Google IAM permission |
| --- | --- | --- |
| Firestore reads, writes, transactions | every API route, outbox, wallet, sweep | `datastore.*` (the `roles/datastore.user` set) |
| Auth user reads and writes: `getUser`, `updateUser` (disable, email-verify, password, MFA reset), `deleteUser` | admin user routes, password route | `firebaseauth.users.*` (the `roles/firebaseauth.admin` set) |
| ID-token verification | `verifyIdToken` in `lib/auth.ts`, `lib/adminAuth.ts` | none — JWT verification is local (project ID + Google's public keys) |
| App Check token verification | `lib/appCheck.ts` `verifyAppCheckRequest` | `firebaseappcheck.applications.verify` |

It needs **nothing else** — no Cloud Storage (files live in Cloudflare R2 with
a separate scoped token), no Pub/Sub, no Cloud Run, no secret-manager access,
no service-account management. The nightly backup workflow uses the same key
today; if you adopt the Blaze export path (OPERATIONS → Backups), that job
gets its **own** credential with `datastore.importExportAdmin`, never the app
runtime key.

## Target state

One dedicated service account, e.g. `shipin-app-runtime@<project>.iam.gserviceaccount.com`,
with exactly:

- `roles/datastore.user`
- `roles/firebaseauth.admin`
- the App Check verify permission (grant `roles/firebaseappcheck.admin` if the
  narrower verifier role is not available in your project, then verify the
  granted permissions with the command below and trim)

and **no** primitive roles (Owner/Editor/Viewer).

## Procedure

1. Create the account and grant the roles:

   ```bash
   gcloud iam service-accounts create shipin-app-runtime \
     --display-name="ShipIN app runtime (least privilege)"

   for ROLE in roles/datastore.user roles/firebaseauth.admin; do
     gcloud projects add-iam-policy-binding "$PROJECT_ID" \
       --member="serviceAccount:shipin-app-runtime@$PROJECT_ID.iam.gserviceaccount.com" \
       --role="$ROLE"
   done
   ```

2. Key it and download once:

   ```bash
   gcloud iam service-accounts keys create shipin-runtime-key.json \
     --iam-account="shipin-app-runtime@$PROJECT_ID.iam.gserviceaccount.com"
   ```

3. **Prove** the granted permissions before trusting the roles list:

   ```bash
   gcloud asset analyze-iam-policy \
     --identity="serviceAccount:shipin-app-runtime@$PROJECT_ID.iam.gserviceaccount.com"
   ```

   The App Check permission is the one to verify by test rather than by name:
   point a staging deploy at the new key and confirm `/api/health` still
   reports `appCheck: enforced` while a real request passes verification.

4. Swap the runtime over one variable at a time, staging first:

   - staging `FIREBASE_ADMIN_CLIENT_EMAIL` / `FIREBASE_ADMIN_PRIVATE_KEY` →
     new account; run the signed-in smoke + admin routes;
   - then production, during a quiet window, with the rollback being "restore
     the previous two env values" (no data migration involved).

5. **Revoke the old account's excess**: if the previous key belonged to the
   App Engine default service account or an Editor-role account, do not just
   stop using the key — remove the Editor binding (or delete the account if it
   has no other consumer). A leaked old key with Editor is the exact incident
   this change exists to shrink.

6. Record the rotation in `docs/OPERATIONS.md` §11 and add the new
   `FIREBASE_ADMIN_CLIENT_EMAIL` to the launch-day rotation list.

## Verify after cutover

- `npm run test:contract` against staging (Auth + Firestore paths).
- Admin routes: block, scopes, MFA reset, delete (each touches a different
  Auth permission — a missing one surfaces as a 500 with a permission error in
  the server log).
- The sweep and reconcile crons (Firestore-only paths) pass one full cycle.
- `/api/health` stays `enforced` on App Check.

## What this does not fix

- The Admin SDK always speaks with project-wide Firestore scope once it holds
  `datastore.user` — row-level security still lives in the Firestore rules,
  which is why the rules suite (121 tests) is a gate, not a suggestion.
- The operator's own account (a human with Owner) remains the highest-value
  target; MFA covers the remote case, the laptop the local one.
