import { verifyToken } from "@clerk/backend";
import { decodeJwt, verifyJwt } from "@clerk/backend/jwt";
import { z } from "zod";
import { PROVIDER_ANSWER_HELD_MS, SignInProviderUnreachable, withinLimit } from "./sign-in-provider.js";

// ---------------------------------------------------------------------------
// The sign-in provider's signing keys, read before anybody needs them.
//
// @clerk/backend reads them inside whichever request comes first after five
// minutes, and each request that comes meanwhile reads them for itself. Here
// they are read again behind the scenes (sign-in-ready.ts), everybody who does
// have to wait shares one question, and each reading replaces the one before
// it whole, so a key the provider has withdrawn goes with the next reading.
// The token itself is judged by the library, as before.
// ---------------------------------------------------------------------------

/** The provider's documented address for them, which the library's own check asks too. */
const KEYS_ADDRESS = "https://api.clerk.com/v1/jwks";

const KeySetSchema = z.object({
  keys: z.array(z.looseObject({ kid: z.string().min(1), kty: z.string().min(1) })).min(1),
});
type SigningKey = z.infer<typeof KeySetSchema>["keys"][number];

interface HeldKeys {
  readonly byName: ReadonlyMap<string, SigningKey>;
  readonly askedAt: number;
}

let held: HeldKeys | null = null;
let reading: Promise<HeldKeys> | null = null;

async function readKeySet(secretKey: string): Promise<HeldKeys> {
  const askedAt = Date.now();
  const answer = await withinLimit(async (signal) => {
    const response = await fetch(KEYS_ADDRESS, { headers: { Authorization: `Bearer ${secretKey}` }, signal });
    if (!response.ok) throw Object.assign(new Error("The sign-in provider refused its keys"), { status: response.status });
    return response.json() as Promise<unknown>;
  });
  const { keys } = KeySetSchema.parse(answer);
  held = { byName: new Map(keys.map((key) => [key.kid, key])), askedAt };
  return held;
}

/** Reads the keys now, or waits for the reading that is already on its way.
 *  One that fails leaves what is held as it was, no longer good than before. */
export function readSigningKeys(secretKey: string): Promise<HeldKeys> {
  reading ??= readKeySet(secretKey).finally(() => { reading = null; });
  return reading;
}

/** The key of that name, or undefined when the provider knows none. */
async function signingKey(name: string, secretKey: string): Promise<SigningKey | undefined> {
  if (held !== null && Date.now() - held.askedAt < PROVIDER_ANSWER_HELD_MS) {
    const known = held.byName.get(name);
    if (known !== undefined) return known;
  }
  // None held, held too long, or a name not heard of yet: a key can be new.
  try {
    return (await readSigningKeys(secretKey)).byName.get(name);
  } catch (error) {
    throw new SignInProviderUnreachable(error);
  }
}

type SessionClaims = Awaited<ReturnType<typeof verifyToken>>;

/**
 * The library's verifyToken with the keys held here: the same claims for a
 * token that stands, and a rejection for any other. Rejects with
 * SignInProviderUnreachable where the token could not be judged at all.
 */
export async function verifySessionToken(
  token: string,
  options: { readonly secretKey: string; readonly jwtKey?: string },
): Promise<SessionClaims> {
  // With a key given in the settings (CLERK_JWT_KEY) nobody is asked.
  if (options.jwtKey !== undefined) return verifyToken(token, options);
  let name: unknown;
  try {
    name = decodeJwt(token).header.kid;
  } catch {
    // Words that are no token: the library refuses them before it asks for a key.
    return verifyToken(token, options);
  }
  const key = typeof name === "string" && name !== "" ? await signingKey(name, options.secretKey) : undefined;
  if (key === undefined) throw new Error("The token names no signing key of the provider's");
  return verifyJwt(token, { key });
}

/** For tests: hold no keys between cases. */
export function clearSigningKeys(): void {
  held = null;
  reading = null;
}
