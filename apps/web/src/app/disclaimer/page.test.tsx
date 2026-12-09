// @vitest-environment happy-dom

/**
 * The Disclaimer page was adopted from a generated document with one fix: the
 * generated website disclaimer claimed "UNDER NO CIRCUMSTANCE" absolute
 * no-liability, which contradicted the Terms of Service - whose Limitation of
 * Liability section is capped at 12 months and carries the carve-out for laws
 * that do not allow such exclusions. These tests pin the reconciled language,
 * the testimonial commitments from the owner's questionnaire answers, and keep
 * generator attribution out.
 */

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import DisclaimerPage from "./page";

function renderDisclaimer() {
  render(<DisclaimerPage />);
}

describe("Disclaimer page", () => {
  it("keeps exactly one h1 and both sections", () => {
    renderDisclaimer();

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole("heading", { name: /Website disclaimer/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Testimonials disclaimer/i })
    ).toBeInTheDocument();
  });

  it("links the disclaimer to the Terms instead of overriding them", () => {
    renderDisclaimer();

    expect(
      screen.getByText(/fullest extent permitted by law/i)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/under no circumstance/i)
    ).not.toBeInTheDocument();
    const termsLinks = screen.getAllByRole("link", {
      name: /terms of service/i,
    });
    expect(termsLinks.some((l) => l.getAttribute("href") === "/terms")).toBe(
      true
    );
  });

  it("pins the testimonial commitments from the questionnaire", () => {
    renderDisclaimer();

    expect(
      screen.getByText(/verbatim as given by the users/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/not paid or otherwise compensated/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/consent of the customer who gave them/i)
    ).toBeInTheDocument();
    // Hedged, so the page stays truthful before the feature ships.
    expect(screen.getByText(/may contain testimonials/i)).toBeInTheDocument();
  });

  it("carries no generator attribution", () => {
    renderDisclaimer();

    expect(screen.queryByText(/termly/i)).not.toBeInTheDocument();
  });
});
