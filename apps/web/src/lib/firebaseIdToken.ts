/**
 * Local verification of a Firebase ID token, for the rate-limit subject only.
 *
 * Why this exists: the proxy needs to know whether a request's Bearer token is a
 * real Firebase ID token so it can meter the account rather than the address.
 * The first version called `firebase-admin/auth.verifyIdToken`, and that single
 * call dragged firebase-admin, @google-cloud/firestore, google-gax, @grpc and
 * protobufjs into the middleware bundle — 9.03 MB of handler down to 0.71 MB
 * when the import was removed, 10 MB off the uploaded Worker script.
 *
 * This verifies the same thing the Firebase Admin SDK does by default
 * (`checkRevoked: false`): RS256 signature against Google's published keys, and
 * the claims Firebase documents — `iss`, `aud`, `exp`, `iat`, non-empty `sub`.
 * Anything that does not verify returns null, and the caller falls back to the
 * address bucket. That direction is deliberate: a forged token can never buy a
 * budget of its own, and the route handler still does its own full verification
 * with firebase-admin — this is only rate-limit bucketing.
 *
 * No `node:crypto`: WebCrypto only, because the proxy is compiled for the edge
 * runtime. Keys are cached in module scope until the JWKS Cache-Control expires,
 * which is per isolate — a cold isolate fetches them once on first use.
 */

export interface FirebaseIdTokenClaims {
  iss?: unknown;
  aud?: unknown;
  sub?: unknown;
  exp?: unknown;
  iat?: unknown;
  auth_time?: unknown;
}

interface Jwk {
  kty?: string;
  kid?: string;
  n?: string;
  e?: string;
  alg?: string;
  use?: string;
}

export interface VerifyFirebaseIdTokenOptions {
  /** Firebase project id the token must be for. */
  projectId: string;
  /** Injectable clock for tests. */
  nowMs?: number;
  /**
   * Injectable key loader for tests. Production leaves it undefined and uses
   * the cached Google JWKS loader below.
   */
  loadKeys?: () => Promise<Map<string, CryptoKey>>;
}

const JWKS_URL =
  "https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com";

/** Google's JWKS response when it gives no Cache-Control max-age. */
const DEFAULT_MAX_AGE_S = 300;

/** Tolerated clock skew for `iat` being slightly in the future. */
const MAX_IAT_SKEW_S = 60;

const RSA_ALGORITHM = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;

let jwksCache: { keys: Map<string, CryptoKey>; expiresAt: number } | null =
  null;
let jwksInflight: Promise<Map<string, CryptoKey>> | null = null;

/** Test hook: forget the cached signing keys. */
export function resetFirebaseJwksCacheForTests(): void {
  jwksCache = null;
  jwksInflight = null;
}

function parseMaxAge(cacheControl: string | null): number {
  const match = /max-age=(\d+)/i.exec(cacheControl ?? "");
  return match ? Number(match[1]) : DEFAULT_MAX_AGE_S;
}

async function fetchGoogleJwks(): Promise<Map<string, CryptoKey>> {
  if (jwksCache && jwksCache.expiresAt > Date.now()) return jwksCache.keys;
  if (jwksInflight) return jwksInflight;

  jwksInflight = (async () => {
    const response = await fetch(JWKS_URL);
    if (!response.ok)
      throw new Error(`JWKS request failed: ${response.status}`);

    const body = (await response.json()) as { keys?: Jwk[] };
    const keys = new Map<string, CryptoKey>();

    for (const jwk of body.keys ?? []) {
      if (jwk.kty !== "RSA" || !jwk.kid || !jwk.n || !jwk.e) continue;
      // Keys are only ever used for RS256 verification.
      if (jwk.alg && jwk.alg !== "RS256") continue;
      if (jwk.use && jwk.use !== "sig") continue;
      try {
        const key = await crypto.subtle.importKey(
          "jwk",
          { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
          RSA_ALGORITHM,
          false,
          ["verify"]
        );
        keys.set(jwk.kid, key);
      } catch {
        // A malformed key must not sink the others.
      }
    }

    jwksCache = {
      keys,
      expiresAt:
        Date.now() + parseMaxAge(response.headers.get("cache-control")) * 1000,
    };
    return keys;
  })().finally(() => {
    jwksInflight = null;
  });

  return jwksInflight;
}

function decodeBase64Url(part: string): Uint8Array<ArrayBuffer> | null {
  try {
    const normalized = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function decodeJsonPart(part: string): Record<string, unknown> | null {
  const bytes = decodeBase64Url(part);
  if (!bytes) return null;
  try {
    const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
    return value && typeof value === "object"
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/**
 * The uid (`sub`) when the token verifies, otherwise null.
 *
 * Never throws: any malformed part, fetch failure or signature mismatch is
 * simply "not verified".
 */
export async function verifyFirebaseIdToken(
  token: string,
  options: VerifyFirebaseIdTokenOptions
): Promise<string | null> {
  try {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [headerPart, payloadPart, signaturePart] = parts;

    const header = decodeJsonPart(headerPart);
    const claims = decodeJsonPart(payloadPart) as FirebaseIdTokenClaims | null;
    if (!header || !claims) return null;

    if (
      header.alg !== "RS256" ||
      typeof header.kid !== "string" ||
      !header.kid
    ) {
      return null;
    }

    const nowSeconds = Math.floor((options.nowMs ?? Date.now()) / 1000);
    if (typeof claims.exp !== "number" || claims.exp <= nowSeconds) return null;
    if (
      typeof claims.iat !== "number" ||
      claims.iat > nowSeconds + MAX_IAT_SKEW_S
    ) {
      return null;
    }
    if (claims.aud !== options.projectId) return null;
    if (claims.iss !== `https://securetoken.google.com/${options.projectId}`) {
      return null;
    }
    if (typeof claims.sub !== "string" || claims.sub.length === 0) return null;

    const keys = await (options.loadKeys ?? fetchGoogleJwks)();
    const key = keys.get(header.kid);
    if (!key) return null;

    const signature = decodeBase64Url(signaturePart);
    if (!signature) return null;

    const signed = new TextEncoder().encode(`${headerPart}.${payloadPart}`);
    const valid = await crypto.subtle.verify(
      RSA_ALGORITHM,
      key,
      signature,
      signed
    );
    if (!valid) return null;

    return claims.sub;
  } catch {
    return null;
  }
}
