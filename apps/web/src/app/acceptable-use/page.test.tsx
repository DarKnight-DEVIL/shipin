// @vitest-environment happy-dom

/**
 * The Acceptable Use Policy was adopted from a generated document that
 * duplicated section 8 of the Terms almost line for line. The published page
 * references the Terms instead of forking the list - one source of truth -
 * and carries only the prohibitions the Terms did not already have, plus the
 * two forwarding-specific rules worth repeating. This test pins that shape:
 * the reference must stay, the additions must stay, the generator's blanks
 * and dated technology list must not come back, and the liability line must
 * match the Terms' own limitation clause.
 */

import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import AcceptableUsePage from "./page";

function renderPolicy() {
  render(<AcceptableUsePage />);
}

describe("Acceptable Use Policy", () => {
  it("keeps exactly one h1 and the required sections", () => {
    renderPolicy();

    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(
      screen.getByRole("heading", { name: /About this policy/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", { name: /Prohibited uses/i })
    ).toBeInTheDocument();
    expect(
      screen.getByRole("heading", {
        name: /Consequences of breaching this policy/i,
      })
    ).toBeInTheDocument();
  });

  it("references Terms section 8 instead of forking the prohibited list", () => {
    renderPolicy();

    expect(
      screen.getByText(
        /Section 8\s+\(.Prohibited Activities.\) of our Terms of\s+Service applies in full/i
      )
    ).toBeInTheDocument();
    const termsLinks = screen.getAllByRole("link", {
      name: /terms of service/i,
    });
    expect(termsLinks.some((l) => l.getAttribute("href") === "/terms")).toBe(
      true
    );
  });

  it("carries the prohibitions the Terms did not already have", () => {
    renderPolicy();

    expect(
      screen.getByText(/unauthorized framing of or linking to the Service/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /create accounts by automated means or under false pretenses/i
      )
    ).toBeInTheDocument();
    expect(
      screen.getByText(/reverse engineer any of the software/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        /delete the copyright or other proprietary rights notice/i
      )
    ).toBeInTheDocument();
  });

  it("repeats the two forwarding-specific prohibitions", () => {
    renderPolicy();

    expect(
      screen.getByText(/items you do not have the right to purchase/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/ship prohibited, illegal, or restricted items/i)
    ).toBeInTheDocument();
  });

  it("matches the Terms' liability framing instead of an absolute exclusion", () => {
    renderPolicy();

    expect(
      screen.getByText(/fullest extent permitted by law, we are not liable/i)
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/we exclude our liability for all action/i)
    ).not.toBeInTheDocument();
  });

  it("keeps the generator's blanks and dated boilerplate out", () => {
    renderPolicy();

    expect(screen.queryByText(/__________/)).not.toBeInTheDocument();
    expect(screen.queryByText(/Flash, PHP/i)).not.toBeInTheDocument();
    expect(
      screen.queryByText(/clear graphics interchange formats/i)
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/termly/i)).not.toBeInTheDocument();
  });
});
