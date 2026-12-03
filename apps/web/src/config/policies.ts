/**
 * The versions of the customer-facing policies, and what acceptance means.
 *
 * A checkbox at signup is only evidence if something durable records WHICH
 * text was accepted and WHEN. These constants are the single source of truth:
 * the login form links the current documents, the profile-creation route
 * stamps these values into `users/{uid}.policies` and `consentLogs` when the
 * customer asserts the checkbox, and bumping a version here is what makes the
 * next change to a policy document a re-acceptance event rather than a silent
 * one.
 *
 * Client-safe on purpose: the login form imports this to know the current
 * versions, so it must not pull in anything server-only.
 */

export const POLICY_VERSIONS = {
  terms: "2026-12-03",
  privacy: "2026-12-03",
  refund: "2026-12-03",
} as const;

export type PolicyKey = keyof typeof POLICY_VERSIONS;
