/**
 * Which languages ShipIN can answer in.
 *
 * Deliberately a short list with an explicit type rather than a "supported
 * locales" constant that grows without a translator: a locale is added here only
 * when its catalogue in `messages.ts` is complete, and TypeScript enforces that
 * completeness at compile time (see `messages.ts`).
 *
 * English stays the default and the governing language for legal text: a
 * translation expresses the same thing, but where they differ the English
 * document is the one that binds. That is recorded in `docs/I18N.md`.
 */
export const LOCALES = ["en", "hi"] as const;

export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "en";

/**
 * Cookie that remembers the choice.
 *
 * One year, `SameSite=Lax`, set by `POST /api/locale`. A cookie rather than a
 * path segment (`/hi/status`) on purpose: `[locale]` routing would move every
 * page, change every canonical URL and sitemap entry, and put a second copy of
 * each page in the crawler's hands while only two pages are actually translated.
 */
export const LOCALE_COOKIE = "shipin_locale";

export const LOCALE_COOKIE_MAX_AGE = 365 * 24 * 60 * 60;

/** The name of each language, in that language — never "Hindi (India)". */
export const LOCALE_NAMES: Record<Locale, string> = {
  en: "English",
  hi: "हिंदी",
};

export function isLocale(value: unknown): value is Locale {
  return (
    typeof value === "string" && (LOCALES as readonly string[]).includes(value)
  );
}

/**
 * Match a BCP 47 tag ("hi", "hi-IN", "en-GB") to a supported locale.
 * Returns null for a language we do not ship, so the caller can fall through to
 * the next preference instead of being pinned to English.
 */
export function matchLocale(tag: string | null | undefined): Locale | null {
  if (!tag) return null;
  // "hi-IN" -> "hi". Also tolerates an underscore form from older clients.
  const primary = tag.trim().toLowerCase().split(/[-_]/)[0];
  return isLocale(primary) ? primary : null;
}

/**
 * Pick the best supported locale from an `Accept-Language` header.
 *
 * Honours the quality values, because the order in the header is only a
 * tiebreak: `en;q=0.4,hi;q=0.9` means Hindi. Entries with `q=0` are refusals, not
 * preferences.
 */
export function parseAcceptLanguage(
  header: string | null | undefined
): Locale | null {
  if (!header) return null;

  const ranked = header
    .split(",")
    .map((part, index) => {
      const [rawTag, ...params] = part.trim().split(";");
      let quality = 1;
      for (const param of params) {
        const match = /^q=([0-9.]+)$/.exec(param.trim());
        if (match) quality = Number(match[1]);
      }
      return { tag: rawTag.trim(), quality, index };
    })
    .filter((entry) => entry.tag.length > 0)
    .sort((a, b) => b.quality - a.quality || a.index - b.index);

  for (const entry of ranked) {
    if (entry.quality <= 0) continue;
    const locale = matchLocale(entry.tag);
    if (locale) return locale;
  }

  // A wildcard (`*`) is not a preference for any language we ship, so there is
  // nothing to learn from it and the caller's default applies.
  return null;
}
