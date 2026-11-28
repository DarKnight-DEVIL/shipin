import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { getAccountBlock } from "@/lib/accountStatus";
import { adminDb } from "@/lib/firebaseAdmin";
import { PAGE_SESSION_COOKIE, verifyPageSessionToken } from "@/lib/pageSession";

import AdminShell from "./AdminShell";

/**
 * Server-side gate for every /admin page.
 *
 * This used to be a client component that rendered the whole admin shell and
 * let `AdminGuard` redirect afterwards. The admin API routes and
 * `firestore.rules` were never reachable by a visitor who failed that check,
 * but the page HTML itself was served to anyone who asked for it.
 *
 * Now the decision happens before any of that HTML exists:
 *
 *  1. Verify the signed page-session cookie (`POST /api/auth/session` mints it
 *     for a signed-in user after the standard App Check + token + verified
 *     email + account-state gate). No cookie -> no render.
 *  2. Re-read `users/{uid}` from Firestore and require `role === "admin"` with
 *     no disabled/suspended/banned/deleted flag. The role is deliberately not
 *     carried in the cookie, so a demotion or ban takes effect on the very next
 *     navigation rather than whenever a cookie expires.
 *
 * Reading cookies makes this segment dynamically rendered, which is the point:
 * a statically prerendered admin shell is exactly what could be served without
 * a check. `AdminGuard` stays in `AdminShell` as the client-side counterpart
 * (it owns the UX redirect and the post-hydration role read), not as the
 * security boundary.
 */
export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const cookieStore = await cookies();
  const session = verifyPageSessionToken(
    cookieStore.get(PAGE_SESSION_COOKIE)?.value
  );

  if (!session) {
    // The login page mints a page session for a user who is already signed in
    // and then returns them here, so a cold deep link costs one redirect.
    redirect(`/login?next=${encodeURIComponent("/admin/dashboard")}`);
  }

  const snapshot = await adminDb.collection("users").doc(session.uid).get();
  const profile = snapshot.exists
    ? ((snapshot.data() ?? {}) as Record<string, unknown>)
    : null;

  if (!profile || profile.role !== "admin" || getAccountBlock(profile)) {
    // Signed in but not an administrator: send them to the customer app. The
    // same answer for "no profile" and "wrong role" keeps this from reporting
    // which accounts exist.
    redirect("/dashboard");
  }

  return <AdminShell>{children}</AdminShell>;
}
