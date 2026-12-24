import { generateKeyPairSync, sign } from "node:crypto";

// A sign-in that is really signed, for suites that let the real verifier judge
// it. The server takes the public key from CLERK_JWT_KEY and then verifies
// without a network; it also needs a CLERK_SECRET_KEY, whose value is not used.
//
// @clerk/backend keeps that public key in memory under the header's `kid`, so
// a test file makes one pair for the server and uses it throughout. A forged
// token carries the same `kid`, as a forger's would.

export interface SessionKeys {
  readonly publicPem: string;
  readonly privatePem: string;
}

/** The claims of a sign-in. One set to undefined is left out of the token. */
export type SessionClaims = Readonly<Record<string, unknown>>;

const SIGNED_HEADER: SessionClaims = { alg: "RS256", typ: "JWT", kid: "ins_test" };

export function sessionKeys(): SessionKeys {
  const { publicKey, privateKey } = generateKeyPairSync("rsa", {
    modulusLength: 2048,
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return { publicPem: publicKey, privatePem: privateKey };
}

/** One part of a token: its JSON as base64url. */
export function tokenPart(value: SessionClaims): string {
  return Buffer.from(JSON.stringify(value)).toString("base64url");
}

export function sessionToken(privatePem: string, claims: SessionClaims, header: SessionClaims = SIGNED_HEADER): string {
  const signed = `${tokenPart(header)}.${tokenPart(claims)}`;
  return `${signed}.${sign("RSA-SHA256", Buffer.from(signed), privatePem).toString("base64url")}`;
}

/** What a current sign-in claims, timed from the moment of the call: call it
 *  inside the case, never while the file loads. */
export function currentClaims(overrides: SessionClaims = {}): SessionClaims {
  const now = Math.floor(Date.now() / 1000);
  return {
    sub: "user_session_fixture",
    email: "person@example.test",
    email_verified: true,
    iat: now - 10,
    nbf: now - 10,
    exp: now + 60,
    ...overrides,
  };
}
