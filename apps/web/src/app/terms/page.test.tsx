// @vitest-environment happy-dom

/**
 * Terms §6.3 pins the refund promise to the published Refund Policy. The
 * owner narrowed the contract on 2026-12-09: no returns to ShipIN (a
 * forwarding service), seller returns only inside the seller's own window,
 * seller deductions and PayPal's retained refund fee passed through, and
 * transit damage handled as a carrier claim. These assertions pin the new
 * promises, and keep the retired ones from coming back.
 */

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import TermsPage from "./page";

function renderTerms() {
  render(<TermsPage />);
}

describe("Terms refunds", () => {
  it("links the Refund Policy from the refunds clause", () => {
    renderTerms();

    // The footer links the same page, so look for any of them pointing at the
    // policy rather than assuming this clause owns the only one.
    const links = screen.getAllByRole("link", { name: /refund policy/i });
    expect(
      links.some((link) => link.getAttribute("href") === "/refund-policy")
    ).toBe(true);
  });

  it("states the pre-procurement refund with the PayPal fee carve-out", () => {
    renderTerms();

    expect(
      screen.getByText(/everything we\s+received is refunded/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/transaction fee PayPal itself retains/i)
    ).toBeInTheDocument();
  });

  it("scopes post-procurement recovery to the seller's own window", () => {
    renderTerms();

    expect(
      screen.getByText(
        /only where their own policy allows it and their return\s+window\s+is still open/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(/restocking charges, RTO fees or cancellation fees/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/there is nothing for us to recover/i)
    ).toBeInTheDocument();
  });

  it("routes transit damage to the carrier claim, not a ShipIN refund", () => {
    renderTerms();

    expect(
      screen.getByText(
        /the inspection photos and videos are the record of condition at\s+dispatch/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(/compensation comes from the carrier, not from ShipIN/i)
    ).toBeInTheDocument();
  });

  it("keeps the no-own-fees promise and does not defer to a dashboard policy", () => {
    renderTerms();

    expect(
      screen.getByText(/no restocking fee, cancellation penalty or claim fee/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/case-by-case/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/available in your account dashboard/i)
    ).not.toBeInTheDocument();
  });

  it("keeps a single h1", () => {
    renderTerms();

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  });
});
