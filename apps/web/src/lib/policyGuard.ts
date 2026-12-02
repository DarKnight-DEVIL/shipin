import { can, policyFor, type ResourceRef } from "@/config/policy";

/**
 * The load-bearing bridge between route handlers and the central policy
 * table (`src/config/policy.ts`).
 *
 * Handlers keep what only they can do — authenticate the request
 * (`requireAuth*` / `requireAdmin`) and read the resource — and delegate the
 * **decision** to the policy table through this guard. A change to `POLICY`
 * therefore changes handler behaviour without touching handler code, and the
 * matrix suites (`policy.test.ts`, `permissions.test.ts`) catch any drift
 * between the table and the routes.
 *
 * The division of labour:
 *
 *   - audience (who may call at all) is enforced upstream: the proxy's edge
 *     check, then `requireAuthWithProfile` / `requireAdmin` in the handler;
 *   - ownership (whose resource) is decided here, from the document the
 *     handler already fetched. A foreign id must answer 404, never 403, so
 *     existence is not disclosed — the caller maps a `true` return to their
 *     route's not-found path.
 *
 * Callers pass the route template exactly as it appears in `POLICY` (e.g.
 * `/api/notifications/[notificationId]`); `permissions.test.ts` asserts a
 * handler never names a foreign template.
 */
export function deniedByPolicy(
  routePath: string,
  caller: { uid: string; role?: string },
  resource?: ResourceRef
): boolean {
  const entry = policyFor(routePath);
  // An unknown route has no policy: fail closed.
  if (!entry) return true;

  // The guard runs after authentication, so the caller is at least a
  // customer; the profile's role is the only signal left to map.
  const role = caller.role === "admin" ? "admin" : "customer";

  return !can({ role, uid: caller.uid }, routePath, resource);
}
