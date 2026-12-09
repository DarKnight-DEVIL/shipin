// @vitest-environment happy-dom

/**
 * The Refund & Cancellation Policy is the money-path contract customers read
 * before approving a quote. The owner set its shape on 2026-12-09: ShipIN is
 * a forwarding middleman, accepts no returns, passes seller deductions and
 * PayPal's retained refund fee through, works seller returns only inside the
 * seller's own window, and routes transit damage to carrier claims. This test
 * keeps those commitments present and the retired promises out, so a copy
 * edit cannot silently widen the contract again.
 */

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import RefundPolicyPage from "./page";

function renderPolicy() {
  render(<RefundPolicyPage />);
}

describe("Refund & Cancellation Policy", () => {
  it("keeps exactly one h1 and the required sections", () => {
    renderPolicy();

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole("heading", {
        name: /What ShipIN is, and what we are not/i,
      })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Cancelling a request/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Problems with items/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /What is not refundable/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Your statutory rights/i })
    ).toBeInTheDocument();
  });

  it("states the forwarding middleman position and the no-returns rule", () => {
    renderPolicy();

    expect(
      screen.getAllByText(/we do not accept returns/i).length
    ).toBeGreaterThan(0);
    expect(
      screen.getByText(/check the seller's own website for their return/i)
    ).toBeInTheDocument();
  });

  it("scopes post-procurement recovery to the seller's policy and window", () => {
    renderPolicy();

    expect(
      screen.getByText(
        /the seller's return window has closed, there is nothing/i
      )
    ).toBeInTheDocument();
    expect(screen.getByText(/RTO\s*\(return to origin\)/i)).toBeInTheDocument();
  });

  it("passes through PayPal's retained refund fee and seller deductions", () => {
    renderPolicy();

    expect(
      screen.getAllByText(
        /transaction fee PayPal itself retains when it processes a refund/i
      ).length
    ).toBeGreaterThan(0);
    expect(
      screen.getByText(/it is taken by PayPal, not by us/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/beyond what the seller actually returns to us/i)
    ).toBeInTheDocument();
  });

  it("makes the inspection record the dispatch evidence and routes transit damage to the carrier", () => {
    renderPolicy();

    expect(
      screen.getByText(
        /the inspection photos and videos are the record of its condition/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /compensation comes from the carrier's claim process, not from ShipIN/i
      )
    ).toBeInTheDocument();
    // The 7-day report window survives - as the carrier-claim deadline, not a
    // refund promise.
    expect(screen.getByText(/7 days/i)).toBeInTheDocument();
  });

  it("keeps the no-own-fees promise and the statutory-rights carve-out", () => {
    renderPolicy();

    expect(
      screen.getByText(/no restocking fee, no cancellation penalty and no fee/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Indian Consumer Protection Act, 2019/i)
    ).toBeInTheDocument();
  });

  it("keeps the retired promises retired", () => {
    renderPolicy();

    // The old contract promised a full refund regardless of third-party
    // deductions, and promised ShipIN would resolve transit damage itself.
    expect(
      screen.queryByText(/refunded in full, including the service fee/i)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/we file the carrier claim ourselves/i)
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/termly/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/support@shipin\.co/i)).not.toBeInTheDocument();
  });
});
