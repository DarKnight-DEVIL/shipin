import { NextRequest, NextResponse } from "next/server";
import { siteConfig } from "@/config/site";
import { adminDb } from "@/lib/firebaseAdmin";
import { verifyUnsubscribeToken } from "@/lib/privacy/unsubscribeToken";

/**
 * One-click email unsubscribe.
 *
 * Public by design: the signed token in the URL is the authorisation, because a
 * person clicking a link in their inbox is not signed in. It can only turn the
 * email channel off for the account whose id was signed, so the blast radius of
 * a leaked link is one inbox.
 *
 * GET only renders a confirmation page with a POST button: mail scanners and
 * link prefetchers open links automatically, and a GET that wrote would
 * unsubscribe a customer before they ever read the email. POST is the
 * RFC 8058 one-click action a mail client sends, which must not require a page.
 */

export const dynamic = "force-dynamic";

const NO_STORE = { "Cache-Control": "no-store" };

/** Firebase uid charset. Rejects malformed ids before any Firestore call. */
const UID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;

function confirmationPage(status: number, heading: string, body: string) {
  return new NextResponse(
    `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta name="robots" content="noindex, nofollow" />
<title>${heading} | ShipIN</title>
<style>
  body { font-family: system-ui, -apple-system, Segoe UI, sans-serif; background: #f9fafb; color: #111827; margin: 0; }
  main { max-width: 34rem; margin: 12vh auto; background: #fff; border: 1px solid #e5e7eb; border-radius: 16px; padding: 2rem; }
  h1 { font-size: 1.375rem; margin: 0 0 .75rem; }
  p { line-height: 1.6; color: #374151; margin: 0 0 1rem; }
  a { color: #c2410c; }
  button { background: #c2410c; color: #fff; border: 0; border-radius: .5rem; padding: .75rem 1.25rem; font-size: 1rem; cursor: pointer; }
</style>
</head>
<body>
<main>
<h1>${heading}</h1>
<p>${body}</p>
<p>You can still reach us at <a href="mailto:${siteConfig.contact.email}">${siteConfig.contact.email}</a>.</p>
</main>
</body>
</html>`,
    {
      status,
      headers: { ...NO_STORE, "Content-Type": "text/html; charset=utf-8" },
    }
  );
}

function readParams(request: NextRequest): { uid: string; token: string } {
  return {
    uid: request.nextUrl.searchParams.get("uid") ?? "",
    token: request.nextUrl.searchParams.get("token") ?? "",
  };
}

function isValidLink(uid: string, token: string): boolean {
  return (
    UID_PATTERN.test(uid) &&
    Boolean(token) &&
    verifyUnsubscribeToken(uid, token)
  );
}

async function applyUnsubscribe(uid: string, token: string): Promise<boolean> {
  if (!isValidLink(uid, token)) return false;

  // Dot paths so the rest of the notification preferences survive untouched.
  await adminDb.collection("users").doc(uid).update({
    "preferences.notifications.channels.email": false,
    "preferences.notifications.emailOptOutAt": new Date().toISOString(),
  });

  return true;
}

export async function GET(request: NextRequest) {
  const { uid, token } = readParams(request);

  if (!isValidLink(uid, token)) {
    return confirmationPage(
      400,
      "This unsubscribe link is not valid",
      "The link is incomplete or was altered. Sign in and turn off email notifications under Settings → Notifications, or reply to any ShipIN email and we will do it for you."
    );
  }

  const action = `/api/notifications/unsubscribe?uid=${encodeURIComponent(
    uid
  )}&token=${encodeURIComponent(token)}`;
  return confirmationPage(
    200,
    "Confirm your unsubscribe",
    `Only a click on the button below turns off email notifications for your account. Opening this page did not change any setting.<form method="post" action="${action}" style="margin-top:1rem"><button type="submit">Unsubscribe from ShipIN emails</button></form>`
  );
}

export async function POST(request: NextRequest) {
  const { uid, token } = readParams(request);

  const ok = await applyUnsubscribe(uid, token);
  if (!ok) {
    return NextResponse.json(
      {
        success: false,
        error: "Invalid unsubscribe link.",
        code: "INVALID_TOKEN",
      },
      { status: 400, headers: NO_STORE }
    );
  }

  return NextResponse.json({ success: true }, { headers: NO_STORE });
}
