import { describe, it, expect, vi, afterEach } from "vitest";

import {
  resetFirebaseJwksCacheForTests,
  verifyFirebaseIdToken,
} from "./firebaseIdToken";

const RS256 = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" } as const;
const PROJECT = "shipin-test";

function b64url(input: string | Uint8Array): string {
  const bytes =
    typeof input === "string" ? new TextEncoder().encode(input) : input;
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary)
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

async function makeSigner() {
  const pair = (await crypto.subtle.generateKey(
    {
      ...RS256,
      modulusLength: 2048,
      publicExponent: new Uint8Array([1, 0, 1]),
    },
    true,
    ["sign", "verify"]
  )) as CryptoKeyPair;

  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey);
  const verifyKey = await crypto.subtle.importKey(
    "jwk",
    { kty: "RSA", n: jwk.n, e: jwk.e, alg: "RS256", ext: true },
    RS256,
    false,
    ["verify"]
  );

  return { privateKey: pair.privateKey, jwk, verifyKey };
}

async function signToken(
  header: Record<string, unknown>,
  claims: Record<string, unknown>,
  privateKey: CryptoKey
): Promise<string> {
  const head = b64url(JSON.stringify(header));
  const body = b64url(JSON.stringify(claims));
  const signature = await crypto.subtle.sign(
    RS256,
    privateKey,
    new TextEncoder().encode(`${head}.${body}`)
  );
  return `${head}.${body}.${b64url(new Uint8Array(signature))}`;
}

const NOW_S = 1_800_000_000;

function claims(overrides: Record<string, unknown> = {}) {
  return {
    iss: `https://securetoken.google.com/${PROJECT}`,
    aud: PROJECT,
    sub: "uid-123",
    iat: NOW_S - 60,
    exp: NOW_S + 3600,
    ...overrides,
  };
}

afterEach(() => {
  resetFirebaseJwksCacheForTests();
  vi.unstubAllGlobals();
});

describe("verifyFirebaseIdToken", () => {
  it("accepts a correctly signed token and returns its sub", async () => {
    const { privateKey, verifyKey } = await makeSigner();
    const token = await signToken(
      { alg: "RS256", kid: "k1", typ: "JWT" },
      claims(),
      privateKey
    );

    const uid = await verifyFirebaseIdToken(token, {
      projectId: PROJECT,
      nowMs: NOW_S * 1000,
      loadKeys: async () => new Map([["k1", verifyKey]]),
    });

    expect(uid).toBe("uid-123");
  });

  it("rejects a token whose payload was altered after signing", async () => {
    const { privateKey, verifyKey } = await makeSigner();
    const token = await signToken(
      { alg: "RS256", kid: "k1" },
      claims(),
      privateKey
    );
    const [head, , sig] = token.split(".");
    const tampered = `${head}.${b64url(JSON.stringify(claims({ sub: "someone-else" })))}.${sig}`;

    await expect(
      verifyFirebaseIdToken(tampered, {
        projectId: PROJECT,
        nowMs: NOW_S * 1000,
        loadKeys: async () => new Map([["k1", verifyKey]]),
      })
    ).resolves.toBeNull();
  });

  it.each([
    ["wrong audience", { aud: "another-project" }],
    ["wrong issuer", { iss: "https://securetoken.google.com/another" }],
    ["expired", { exp: NOW_S - 1 }],
    ["iat in the future", { iat: NOW_S + 3600 }],
    ["empty sub", { sub: "" }],
  ])("rejects a token with %s", async (_name, overrides) => {
    const { privateKey, verifyKey } = await makeSigner();
    const token = await signToken(
      { alg: "RS256", kid: "k1" },
      claims(overrides),
      privateKey
    );

    await expect(
      verifyFirebaseIdToken(token, {
        projectId: PROJECT,
        nowMs: NOW_S * 1000,
        loadKeys: async () => new Map([["k1", verifyKey]]),
      })
    ).resolves.toBeNull();
  });

  it("rejects an unknown key id", async () => {
    const { privateKey, verifyKey } = await makeSigner();
    const token = await signToken(
      { alg: "RS256", kid: "other" },
      claims(),
      privateKey
    );

    await expect(
      verifyFirebaseIdToken(token, {
        projectId: PROJECT,
        nowMs: NOW_S * 1000,
        loadKeys: async () => new Map([["k1", verifyKey]]),
      })
    ).resolves.toBeNull();
  });

  it("rejects alg=none and HS256 headers", async () => {
    for (const alg of ["none", "HS256"]) {
      const token = `${b64url(JSON.stringify({ alg, kid: "k1" }))}.${b64url(JSON.stringify(claims()))}.sig`;
      await expect(
        verifyFirebaseIdToken(token, {
          projectId: PROJECT,
          nowMs: NOW_S * 1000,
          loadKeys: async () => new Map(),
        })
      ).resolves.toBeNull();
    }
  });

  it("never throws on garbage input", async () => {
    for (const token of ["", "a.b", "a.b.c", "not a jwt"]) {
      await expect(
        verifyFirebaseIdToken(token, {
          projectId: PROJECT,
          nowMs: NOW_S * 1000,
          loadKeys: async () => new Map(),
        })
      ).resolves.toBeNull();
    }
  });

  it("caches the Google JWKS across verifications until max-age expires", async () => {
    const { privateKey, jwk } = await makeSigner();
    const fetchMock = vi.fn(
      async () =>
        new Response(
          JSON.stringify({
            keys: [
              {
                kty: "RSA",
                kid: "k1",
                n: jwk.n,
                e: jwk.e,
                alg: "RS256",
                use: "sig",
              },
            ],
          }),
          { headers: { "cache-control": "public, max-age=300" } }
        )
    );
    vi.stubGlobal("fetch", fetchMock);

    const token = await signToken(
      { alg: "RS256", kid: "k1" },
      claims(),
      privateKey
    );

    const first = await verifyFirebaseIdToken(token, {
      projectId: PROJECT,
      nowMs: NOW_S * 1000,
    });
    const second = await verifyFirebaseIdToken(token, {
      projectId: PROJECT,
      nowMs: NOW_S * 1000,
    });

    expect(first).toBe("uid-123");
    expect(second).toBe("uid-123");
    // One JWKS request, not one per verification.
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
