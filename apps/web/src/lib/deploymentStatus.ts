/**
 * The single degraded/healthy derivation for the deployment.
 *
 * `/api/health` and the public `/status` page used to compute this separately
 * and drifted: the status page checked three conditions while the health
 * endpoint checked nine, so a Redis outage or a misconfigured App Check could
 * show "operational" on `/status` while `/api/health` said degraded. Both
 * call `isDeploymentDegraded` now; add a signal here, in one place.
 */
export interface DeploymentDegradedInputs {
  /** Production has no shared rate-limit store (limits are per-instance). */
  missingSharedStore: boolean;
  /** At least one limiter recorded a Redis failure in the recent window. */
  hasRecentErrors: boolean;
  /** App Check is enforced without a site key: every browser request fails. */
  appCheckBroken: boolean;
  /** Production is running the placeholder carrier feed. */
  trackingPlaceholder: boolean;
  /** A spike of App Check token rejections in the current window. */
  appCheckSpike: boolean;
  /** A spike of outbound rate-limited refusals in the current window. */
  outboundSpike: boolean;
  /** Production is running with rate limiting switched off. */
  rateLimitingDisabled: boolean;
  /** At least one scheduled job is stale or its heartbeat is unreadable. */
  cronsDegraded: boolean;
  /** The MFA denylist is unreadable, so revoked sessions may still verify. */
  mfaDenylistDegraded: boolean;
}

/** True when any documented degraded condition holds. */
export function isDeploymentDegraded(input: DeploymentDegradedInputs): boolean {
  return (
    input.missingSharedStore ||
    input.hasRecentErrors ||
    input.appCheckBroken ||
    input.trackingPlaceholder ||
    input.appCheckSpike ||
    input.outboundSpike ||
    input.rateLimitingDisabled ||
    input.cronsDegraded ||
    input.mfaDenylistDegraded
  );
}
