import { describe, expect, it } from "vitest";
import { SITE_FAQ_FLAT, SITE_FAQ_GROUPED, SITE_FAQS } from "./faqs";

/**
 * The `/faq` hub renders `SITE_FAQ_GROUPED` and feeds `SITE_FAQ_FLAT` to its
 * `FAQPage` schema, so these invariants keep the page and the markup from
 * drifting: no empty category, no duplicate question in the flat set, and every
 * answer is short and answer-first.
 */
describe("SITE_FAQS (the /faq hub)", () => {
  it("has at least one category, each with at least one question", () => {
    expect(SITE_FAQS.length).toBeGreaterThan(0);
    for (const category of SITE_FAQ_GROUPED) {
      expect(category.category.length).toBeGreaterThan(0);
      expect(category.faqs.length).toBeGreaterThan(0);
    }
  });

  it("the flat hub set never repeats a question", () => {
    const questions = SITE_FAQ_FLAT.map((faq) => faq.question);

    expect(new Set(questions).size).toBe(questions.length);
    // At least one question is shared by two source arrays, so the dedup path
    // really removed something rather than being a no-op.
    expect(
      SITE_FAQ_FLAT.length <
        SITE_FAQS.reduce((total, category) => total + category.faqs.length, 0)
    ).toBe(true);
  });

  it("keeps every answer short and answer-first (2-4 sentences)", () => {
    for (const faq of SITE_FAQ_FLAT) {
      const sentences = faq.answer
        .split(/[.!?]+\s+/)
        .filter((sentence) => sentence.trim().length > 0);

      expect(
        sentences.length,
        `${faq.question}: expected 2-4 sentences, got ${sentences.length}`
      ).toBeGreaterThanOrEqual(2);
      expect(sentences.length, faq.question).toBeLessThanOrEqual(4);
    }
  });
});
