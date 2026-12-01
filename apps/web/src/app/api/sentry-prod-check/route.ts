import { NextResponse } from "next/server";

// TEMPORARY production verification route for the Sentry onboarding.
// Committed only so Vercel deploys it; removed in the very next commit once
// the error is confirmed in Sentry. Throws an identifiable error, nothing else.
export async function GET() {
  // Signal A: explicit capture through the same init — tests transport + DSN
  // from inside the production runtime. Signal B: the unhandled throw below —
  // tests the onRequestError hook. Which of the two arrives in Sentry names
  // the broken layer.
  const Sentry = await import("@sentry/nextjs");
  Sentry.captureMessage(`Sentry prod explicit ${Date.now()}`);
  await Sentry.flush(3000).catch(() => {});

  const stamp = Date.now();
  void stamp;
  throw new Error(`Sentry production check ${stamp}`);
  return NextResponse.json({ ok: false });
}
