import crypto from "crypto";

/**
 * Shared authentication for cron-triggered endpoints.
 *
 * The caller proves it knows `CRON_SECRET` by signing the HTTP method, the
 * request path, a millisecond timestamp and the request body with HMAC-SHA256,
 * and sends the timestamp in `x-cron-timestamp`. The timestamp bounds replay:
 * a captured request stops working after the window. Binding the method and
 * path means a captured signature is only ever valid for the exact request it
 * was made for — a replay to a different cron endpoint (or a different method)
 * fails the comparison even inside the window. The secret itself never
 * travels, so a leaked log or proxy trace does not hand over the ability to
 * run the job.
 *
 * Extracted from the quote-expiry sweep when the retention purge needed the same
 * check — two copies of a signature comparison is how one of them ends up
 * subtly weaker than the other.
 */

/** Requests older than this are refused as replays. */
export const CRON_REPLAY_WINDOW_MS = 5 * 60 * 1000;

/** Tolerance for a caller whose clock runs slightly ahead of ours. */
export const CRON_CLOCK_SKEW_MS = 60 * 1000;

/**
 * The exact string a cron caller signs. One function, not a format comment:
 * the workflows, the tests and this module must move together, and a second
 * copy of the format is how they stop doing that.
 */
export function cronSignedPayload(
  method: string,
  path: string,
  timestamp: string,
  body: string
): string {
  return `${method}|${path}|${timestamp}|${body}`;
}

/** The caller-side counterpart of `verifyCronRequest` — tests and docs use it. */
export function signCronRequest(
  method: string,
  path: string,
  timestamp: string,
  body: string,
  secret: string
): string {
  return crypto
    .createHmac("sha256", secret)
    .update(cronSignedPayload(method, path, timestamp, body))
    .digest("hex");
}

export async function verifyCronRequest(
  request: Request,
  secret: string | undefined
): Promise<boolean> {
  if (!secret) return false;

  const timestampHeader = request.headers.get("x-cron-timestamp");
  const signatureHeader = request.headers.get("x-cron-signature");
  if (!timestampHeader || !signatureHeader) return false;

  // Digits only: parseInt("1730000000abc") used to pass as a timestamp.
  const trimmedTimestamp = timestampHeader.trim();
  if (!/^\d+$/.test(trimmedTimestamp)) return false;
  const requestTime = Number(trimmedTimestamp);
  if (!Number.isSafeInteger(requestTime)) return false;

  const now = Date.now();
  if (
    now - requestTime > CRON_REPLAY_WINDOW_MS ||
    requestTime > now + CRON_CLOCK_SKEW_MS
  ) {
    return false;
  }

  /*
   * The body is read from a clone so the original stream stays unread: a cron
   * route that also parses the JSON body would otherwise find it consumed —
   * an empty string, with no error — and the trap only fires when the second
   * reader is added. Cloning tees the stream, so both reads see the same bytes
   * the signature covered.
   */
  const body = await request.clone().text();

  // Path + query, so a signature captured for one endpoint (or one reconcile
  // window) cannot be spent on another. Method is bound for the same reason:
  // the scheme outlives the current all-POST caller set.
  const url = new URL(request.url);
  const expected = crypto
    .createHmac("sha256", secret)
    .update(
      cronSignedPayload(
        request.method,
        url.pathname + url.search,
        timestampHeader,
        body
      )
    )
    .digest("hex");

  const provided = Buffer.from(signatureHeader, "hex");
  const expectedBuffer = Buffer.from(expected, "hex");

  return (
    provided.length === expectedBuffer.length &&
    crypto.timingSafeEqual(provided, expectedBuffer)
  );
}
