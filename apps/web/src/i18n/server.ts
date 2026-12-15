import "server-only";

import { cookies, headers } from "next/headers";

import {
  DEFAULT_LOCALE,
  LOCALE_COOKIE,
  matchLocale,
  parseAcceptLanguage,
  type Locale,
} from "./locales";

/**
 * The locale for this request: the customer's explicit choice first, then what
 * their browser asked for, then English.
 *
 * Reading a cookie makes the calling route dynamic, which is intentional and is
 * why only the translated page calls this — `/status` is already `force-dynamic`.
 * The root layout does **not** call it, because doing so would turn all 84
 * prerendered pages into per-request renders to learn a language most of them do
 * not speak yet (see `docs/I18N.md`).
 */
export async function resolveLocale(): Promise<Locale> {
  const cookieStore = await cookies();
  const chosen = matchLocale(cookieStore.get(LOCALE_COOKIE)?.value);
  if (chosen) return chosen;

  const headerStore = await headers();
  return (
    parseAcceptLanguage(headerStore.get("accept-language")) ?? DEFAULT_LOCALE
  );
}
