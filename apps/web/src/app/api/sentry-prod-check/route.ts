import { NextResponse } from "next/server";

// TEMPORARY production verification route for the Sentry onboarding.
// Committed only so Vercel deploys it; removed in the very next commit once
// the error is confirmed in Sentry. Throws an identifiable error, nothing else.
export async function GET() {
  const stamp = Date.now();
  void stamp;
  throw new Error(`Sentry production check ${stamp}`);
  return NextResponse.json({ ok: false });
}
