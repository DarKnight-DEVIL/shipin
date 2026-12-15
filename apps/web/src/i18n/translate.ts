import { DEFAULT_LOCALE, type Locale } from "./locales";
import { MESSAGES, type MessageKey } from "./messages";

/**
 * Look up one message and fill its `{name}` placeholders.
 *
 * Falls back to English when a locale has no entry, even though the types make
 * that unreachable — the fallback exists for the runtime case the compiler cannot
 * see (a catalogue loaded from a partial source). English is always present, so a
 * customer never reads a bare key.
 */
export function translate(
  locale: Locale,
  key: MessageKey,
  vars?: Record<string, string | number>
): string {
  const template = MESSAGES[locale]?.[key] ?? MESSAGES[DEFAULT_LOCALE][key];

  if (!vars) return template;

  return template.replace(/\{(\w+)\}/g, (whole, name: string) =>
    Object.prototype.hasOwnProperty.call(vars, name)
      ? String(vars[name])
      : whole
  );
}

/** A bound translator for one locale, so a page reads `t("status.title")`. */
export function translator(locale: Locale) {
  return (key: MessageKey, vars?: Record<string, string | number>): string =>
    translate(locale, key, vars);
}
