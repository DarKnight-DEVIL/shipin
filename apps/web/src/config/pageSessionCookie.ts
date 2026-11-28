/**
 * Name of the signed page-session cookie.
 *
 * Deliberately its own module with no imports: `lib/pageSession.ts` is
 * server-only (it pulls in `node:crypto`), while the request proxy bundle must
 * stay free of Node built-ins. Both need the name, so it lives here.
 */
export const PAGE_SESSION_COOKIE = "shipin_page_session";
