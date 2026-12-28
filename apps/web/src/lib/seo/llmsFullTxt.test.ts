import { describe, expect, it } from "vitest";

import { CORRIDORS } from "@/config/corridors";
import { canonicalUrl } from "@/config/seo";
import {
  CUSTOMS_FAQS,
  HOW_IT_WORKS_FAQS,
  LANDING_FAQS,
  PRICING_FAQS,
} from "@/config/faqs";
import { buildLlmsFullTxt } from "./llmsFullTxt";

describe("buildLlmsFullTxt", () => {
  const txt = buildLlmsFullTxt();

  it("is a self-contained plain-text guide with the entity and contact", () => {
    expect(txt.startsWith("# ShipIN")).toBe(true);
    expect(txt).toContain("Visakhapatnam");
    expect(txt).toContain("Mumbai");
    expect(txt).toContain("contact.shipin@gmail.com");
  });

  it("lists every published lane with transit and cut-off", () => {
    for (const corridor of CORRIDORS) {
      expect(txt).toContain(corridor.route);
      expect(txt).toContain(corridor.transit);
      expect(txt).toContain(corridor.cutoff);
    }
  });

  it("includes pricing facts from the same config the checkout uses", () => {
    expect(txt).toContain("free up to $10");
    expect(txt).toContain("$5 for $10 to $30");
    expect(txt).toContain("10% of product value");
    expect(txt).toContain("$3 per day");
  });

  it("includes the visible FAQ answers, so models quote what the page says", () => {
    for (const faq of [
      ...LANDING_FAQS,
      ...PRICING_FAQS,
      ...HOW_IT_WORKS_FAQS,
      ...CUSTOMS_FAQS,
    ]) {
      expect(txt).toContain(`### ${faq.question}`);
      expect(txt).toContain(faq.answer);
    }
  });

  it("points back at the index, sitemap and trust pages", () => {
    expect(txt).toContain(canonicalUrl("/llms.txt"));
    expect(txt).toContain(canonicalUrl("/sitemap.xml"));
    expect(txt).toContain(canonicalUrl("/about"));
    expect(txt).not.toContain("/admin");
    expect(txt).not.toContain("undefined");
  });
});
