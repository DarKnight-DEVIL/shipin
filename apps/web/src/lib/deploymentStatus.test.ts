import { describe, expect, it } from "vitest";

import {
  isDeploymentDegraded,
  type DeploymentDegradedInputs,
} from "./deploymentStatus";

const clean: DeploymentDegradedInputs = {
  missingSharedStore: false,
  hasRecentErrors: false,
  appCheckBroken: false,
  trackingPlaceholder: false,
  appCheckSpike: false,
  outboundSpike: false,
  rateLimitingDisabled: false,
  cronsDegraded: false,
  mfaDenylistDegraded: false,
};

describe("isDeploymentDegraded", () => {
  it("is healthy only when every input is clean", () => {
    expect(isDeploymentDegraded(clean)).toBe(false);
  });

  it.each([
    "missingSharedStore",
    "hasRecentErrors",
    "appCheckBroken",
    "trackingPlaceholder",
    "appCheckSpike",
    "outboundSpike",
    "rateLimitingDisabled",
    "cronsDegraded",
    "mfaDenylistDegraded",
  ] as const)("degrades when %s is true", (key) => {
    expect(isDeploymentDegraded({ ...clean, [key]: true })).toBe(true);
  });
});
