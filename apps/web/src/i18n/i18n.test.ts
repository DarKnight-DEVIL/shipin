import { describe, it, expect } from "vitest";

import {
  DEFAULT_LOCALE,
  isLocale,
  LOCALES,
  matchLocale,
  parseAcceptLanguage,
} from "./locales";
import { en, hi, MESSAGES, type MessageKey } from "./messages";
import { translate, translator } from "./translate";

describe("locales", () => {
  it("defaults to English and knows only the languages it ships", () => {
    expect(DEFAULT_LOCALE).toBe("en");
    expect(LOCALES).toEqual(["en", "hi"]);
    expect(isLocale("hi")).toBe(true);
    expect(isLocale("fr")).toBe(false);
    expect(isLocale("HI")).toBe(false);
  });

  it("matches a regional tag to its base language", () => {
    expect(matchLocale("hi-IN")).toBe("hi");
    expect(matchLocale("en-GB")).toBe("en");
    expect(matchLocale("hin")).toBe(null);
    expect(matchLocale(null)).toBe(null);
  });

  it("honours quality values rather than header order", () => {
    // Order alone would say English; the q values say Hindi.
    expect(parseAcceptLanguage("en;q=0.4,hi;q=0.9")).toBe("hi");
  });

  it("skips languages it does not ship instead of giving up", () => {
    expect(parseAcceptLanguage("fr-FR,de;q=0.8,hi;q=0.5")).toBe("hi");
  });

  it("treats q=0 as a refusal, not a preference", () => {
    expect(parseAcceptLanguage("hi;q=0,en;q=0.5")).toBe("en");
  });

  it("returns nothing for an absent or wildcard header", () => {
    expect(parseAcceptLanguage(null)).toBe(null);
    expect(parseAcceptLanguage("*")).toBe(null);
  });
});

describe("message catalogue", () => {
  it("has a translation for every English key", () => {
    const englishKeys = Object.keys(en).sort();
    const hindiKeys = Object.keys(hi).sort();

    expect(hindiKeys).toEqual(englishKeys);
  });

  it("never ships an empty string", () => {
    for (const [locale, catalogue] of Object.entries(MESSAGES)) {
      for (const [key, value] of Object.entries(catalogue)) {
        expect(value.trim().length, `${locale}:${key}`).toBeGreaterThan(0);
      }
    }
  });

  it("keeps the same placeholders in both languages", () => {
    // A translation that drops `{degraded}` would silently print a sentence with
    // no number in it — the sort of bug a screenshot review never catches.
    const placeholders = (text: string) =>
      [...text.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

    for (const key of Object.keys(en) as MessageKey[]) {
      expect(placeholders(hi[key]), key).toEqual(placeholders(en[key]));
    }
  });
});

describe("translate", () => {
  it("fills placeholders", () => {
    expect(
      translate("en", "status.history", { degraded: 2, checks: 5 })
    ).toContain("2 of 5");
    expect(
      translate("hi", "status.history", { degraded: 2, checks: 5 })
    ).toContain("5");
  });

  it("leaves an unknown placeholder in place instead of printing undefined", () => {
    expect(translate("en", "status.back", {})).toContain("{name}");
  });

  it("answers in the requested language", () => {
    const t = translator("hi");
    expect(t("status.title")).toBe("सेवा स्थिति");
    expect(translator("en")("status.title")).toBe("Service status");
  });
});
