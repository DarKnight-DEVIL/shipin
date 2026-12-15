import { LOCALES, LOCALE_NAMES, type Locale } from "@/i18n/locales";

/**
 * Language switch, as a plain HTML form.
 *
 * No JavaScript and no client component: the buttons submit `POST /api/locale`,
 * which sets a cookie and redirects back to the page the form was on (taken from
 * `Referer`, so this needs no prop from a server component that cannot know the
 * current path). That keeps the switcher out of the client bundle entirely and
 * working with a keyboard, with JavaScript off, and with a screen reader.
 *
 * It appears only on pages that are actually translated. Putting it in the site
 * footer would offer a Hindi switch on English-only pages, which is worse than
 * not offering it at all.
 */
export default function LocaleSwitcher({
  locale,
  label,
}: {
  locale: Locale;
  label: string;
}) {
  return (
    <form
      method="post"
      action="/api/locale"
      aria-label={label}
      className="flex flex-wrap items-center gap-2 text-sm"
    >
      <span className="text-gray-500 dark:text-gray-400">{label}</span>
      {LOCALES.map((option) => {
        const active = option === locale;
        return (
          <button
            key={option}
            type="submit"
            name="locale"
            value={option}
            lang={option}
            // The current language is marked so a screen reader announces it;
            // pressing it again simply re-renders the same page.
            aria-pressed={active}
            className={
              active
                ? "rounded-full border border-gray-900 px-3 py-1 font-medium text-gray-900 dark:border-gray-100 dark:text-gray-100"
                : "rounded-full border border-gray-300 px-3 py-1 text-gray-600 hover:border-gray-500 dark:border-gray-700 dark:text-gray-400 dark:hover:border-gray-400"
            }
          >
            {LOCALE_NAMES[option]}
          </button>
        );
      })}
    </form>
  );
}
