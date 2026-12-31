import { createClerkClient, verifyToken, type VerifyTokenOptions } from "@clerk/backend";
import { decodeJwt, verifyJwt } from "@clerk/backend/jwt";
import { z } from "zod";
import { askProvider, PROVIDER_ANSWER_HELD_MS, SignInProviderUnreachable, waitForAnswer } from "./sign-in-provider.js";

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

const KeySetSchema = z.object({ keys: z.array(z.unknown()) });
/** What a key must have to be found and used. The rest is the library's to judge. */
const SigningKeySchema = z.looseObject({ kid: z.string().min(1), kty: z.string().min(1) });
type SigningKey = z.infer<typeof SigningKeySchema>;

interface HeldKeys {
  readonly byName: ReadonlyMap<string, SigningKey>;
  readonly askedAt: number;
}

let held: HeldKeys | null = null;
let reading: Promise<HeldKeys> | null = null;

/** The keys of an answer by their names. One without a name is passed over, as
 *  no token can name it. Throws when there is none to be read. */
function namedKeys(answer: unknown): ReadonlyMap<string, SigningKey> {
  // The library hands an answer on unread unless it is marked as JSON in exactly its words.
  const { keys } = KeySetSchema.parse(typeof answer === "string" ? JSON.parse(answer) as unknown : answer);
  const byName = new Map<string, SigningKey>();
  for (const one of keys) {
    const key = SigningKeySchema.safeParse(one);
    if (key.success) byName.set(key.data.kid, key.data);
  }
  if (byName.size === 0) throw new Error("The sign-in provider's answer holds no signing key");
  return byName;
}

async function readKeySet(secretKey: string): Promise<HeldKeys> {
  const askedAt = Date.now();
  let answer: unknown;
  try {
    answer = await askProvider(() => createClerkClient({ secretKey }).jwks.getJwks());
  } catch (error) {
    throw new SignInProviderUnreachable(error);
  }
  held = { byName: namedKeys(answer), askedAt };
  return held;
}

/** Reads the keys now, or waits for the reading that is already on its way.
 *  One that fails leaves what is held as it was, no longer good than before:
 *  with SignInProviderUnreachable when the provider could not be asked, with
 *  another error when its answer could not be read. */
export function readSigningKeys(secretKey: string): Promise<HeldKeys> {
  reading ??= readKeySet(secretKey).finally(() => { reading = null; });
  return reading;
}

/** The key of that name if it is held and still counts. Asks nobody. */
export function heldSigningKey(name: string): SigningKey | undefined {
  return held !== null && Date.now() - held.askedAt < PROVIDER_ANSWER_HELD_MS ? held.byName.get(name) : undefined;
}

/** The key of that name, or undefined when the provider knows none. */
async function signingKey(name: string, secretKey: string): Promise<SigningKey | undefined> {
  const known = heldSigningKey(name);
  if (known !== undefined) return known;
  // None held, held too long, or a name not heard of yet: a key can be new.
  return (await waitForAnswer(readSigningKeys(secretKey))).byName.get(name);
}

/** Whatever the library's verifyToken takes, except for where and how often the
 *  keys are read, which is settled here. */
export type SessionTokenOptions = VerifyTokenOptions
  & { readonly apiUrl?: never; readonly apiVersion?: never; readonly skipJwksCache?: never };

type SessionClaims = Awaited<ReturnType<typeof verifyToken>>;

/**
 * The library's verifyToken with the keys held here: the same claims for a
 * token that stands, and a rejection for any other. Rejects with
 * SignInProviderUnreachable where the token could not be judged at all.
 */
export async function verifySessionToken(token: string, options: SessionTokenOptions): Promise<SessionClaims> {
  const { secretKey, jwtKey } = options;
  // With a key given in the settings (CLERK_JWT_KEY) nobody is asked.
  if (jwtKey !== undefined || secretKey === undefined) return verifyToken(token, options);
  let name: unknown;
  try {
    name = decodeJwt(token).header.kid;
  } catch {
    // Words that are no token: the library refuses them before it asks for a key.
    return verifyToken(token, options);
  }
  let key: SigningKey | undefined;
  try {
    if (typeof name === "string" && name !== "") key = await signingKey(name, secretKey);
  } catch (error) {
    if (error instanceof SignInProviderUnreachable) throw error;
    // The provider answered with something that cannot be read here. The
    // library's check then reads the keys for itself, and is just as strict.
    return verifyToken(token, options);
  }
  if (key === undefined) throw new Error("The token names no signing key of the provider's");
  return verifyJwt(token, { ...options, key });
}

/** For tests: hold no keys between cases. */
export function clearSigningKeys(): void {
  held = null;
  reading = null;
}
