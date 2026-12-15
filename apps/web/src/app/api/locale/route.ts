import { NextResponse } from "next/server";

import {
  DEFAULT_LOCALE,
  isLocale,
  LOCALE_COOKIE,
  LOCALE_COOKIE_MAX_AGE,
  type Locale,
} from "@/i18n/locales";

/**
 * Remember the language choice.
 *
 * Public, because the switcher is on a public page and there is no session to
 * require — the only thing this endpoint can do is set one cookie to one of two
 * known values. The proxy already refuses a cross-site mutation (`Sec-Fetch-Site:
 * cross-site`) for every API route, so a third-party page cannot set this cookie
 * through a hidden form either.
 *
 * A form POST, answered with a 303 so a reload does not resubmit it. `next` is
 * validated to a same-origin path: without that check this route would be an open
 * redirect that an attacker could wrap in a link to our own domain.
 */

// The cookie must be written on this response; nothing about it may be cached.
export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/**
 * Accept only a path on this origin: one leading slash, nothing that could be
 * read as a host (`//evil.example`, `/\evil.example`) and no control characters
 * a header parser would choke on.
 */
function sameOriginPath(value: string | null | undefined): string | null {
  if (typeof value !== "string" || value.length === 0) return null;

  const trimmed = value.trim();
  if (!trimmed.startsWith("/")) return null;
  if (trimmed.startsWith("//") || trimmed.startsWith("/\\")) return null;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(trimmed)) return null;

  return trimmed;
}

/**
 * Where to send the customer back to.
 *
 * Prefers an explicit `next` field; otherwise takes the path from `Referer` when
 * the referrer is this same origin. That is what lets the switcher be a bare
 * server component: it never has to know the current path, because the browser
 * already sends it.
 */
function returnPath(request: Request, explicit: string | null): string {
  const fromField = sameOriginPath(explicit);
  if (fromField) return fromField;

  const referer = request.headers.get("referer");
  if (referer) {
    try {
      const referrer = new URL(referer);
      const self = new URL(request.url);
      if (referrer.origin === self.origin) {
        return `${referrer.pathname}${referrer.search}`;
      }
    } catch {
      // A malformed Referer is not worth an error page; go home.
    }
  }

  return "/";
}

export async function POST(request: Request): Promise<NextResponse> {
  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return NextResponse.json(
      { success: false, error: "Expected a form submission." },
      { status: 400, headers: NO_STORE }
    );
  }

  const raw = form.get("locale");
  const locale: Locale | null = isLocale(raw) ? raw : null;

  if (!locale) {
    return NextResponse.json(
      {
        success: false,
        error: "Unknown language.",
        supported: DEFAULT_LOCALE,
      },
      { status: 400, headers: NO_STORE }
    );
  }

  const explicit = form.get("next");
  const target = returnPath(
    request,
    typeof explicit === "string" ? explicit : null
  );

  const url = new URL(request.url);
  const response = NextResponse.redirect(new URL(target, url.origin), 303);

  response.cookies.set({
    name: LOCALE_COOKIE,
    value: locale,
    path: "/",
    maxAge: LOCALE_COOKIE_MAX_AGE,
    sameSite: "lax",
    // Not readable by page script: only the server needs it, and nothing in this
    // codebase reads it from the client.
    httpOnly: true,
    secure: url.protocol === "https:",
  });

  response.headers.set("Cache-Control", "no-store");
  return response;
}
