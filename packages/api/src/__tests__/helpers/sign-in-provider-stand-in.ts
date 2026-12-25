import { generateKeyPairSync, type KeyObject } from "node:crypto";
import { vi } from "vitest";
import { currentClaims, sessionToken, type SessionClaims } from "./clerk-session-token.js";

// The sign-in provider as the API meets it: the three addresses of its Backend
// API that the sign-in check asks, answered here instead of over the network,
// and every question counted. The tokens are really signed and judged by the
// real library.

type Question = "keys" | "team" | "one";
type Mood =
  | "well"
  /** Never answers. */
  | "silent"
  /** Answers every question with this status. */
  | { readonly refuses: number };

export interface StandInPerson {
  email: string;
  verified: boolean;
  banned: boolean;
}

export interface StandInProvider {
  mood: Mood;
  /** How long each answer takes, by the test's clock. It is made up before the wait. */
  lateMs: number;
  /** How many of the next answers are lost on the way back. */
  lost: number;
  /** How the keys are put into an answer. */
  keysAnswer: (keys: readonly object[]) => Response;
  /** The questions so far, in order; one about a list of people counts once. */
  readonly asked: Question[];
  /** Whom each question about a list named. */
  readonly teamAsked: string[][];
  /** What it knows. Changed by a test as an administrator would in its dashboard. */
  readonly people: Map<string, StandInPerson>;
  /** The names of the keys that it publishes now. */
  readonly keysPublished: Set<string>;
  person(clerkId: string, overrides?: Partial<StandInPerson>): StandInPerson;
  /** A token as the provider signs it for this person now, with no email claim. */
  token(clerkId: string, options?: { readonly key?: string; readonly claims?: SessionClaims }): string;
  /** Every question of this kind from now on waits until the returned function is called. Its answer was made up before the wait. */
  hold(kind: Question): () => void;
}

const REAL_FETCH = globalThis.fetch;
const pairs = new Map<string, { readonly publicKey: KeyObject; readonly privatePem: string }>();

function pair(name: string): { readonly publicKey: KeyObject; readonly privatePem: string } {
  const known = pairs.get(name);
  if (known !== undefined) return known;
  const { publicKey, privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  const made = { publicKey, privatePem: privateKey.export({ type: "pkcs8", format: "pem" }).toString() };
  pairs.set(name, made);
  return made;
}

/** Stands in for the provider until vi.unstubAllGlobals(). */
export function standInProvider(): StandInProvider {
  const gates = new Map<Question, Promise<void>>();

  const personAnswer = (clerkId: string): object | null => {
    const person = provider.people.get(clerkId);
    return person === undefined ? null : {
      id: clerkId, object: "user", primary_email_address_id: "em_1", banned: person.banned, locked: false,
      email_addresses: [{ id: "em_1", object: "email_address", email_address: person.email, linked_to: [],
        verification: { status: person.verified ? "verified" : "unverified", strategy: "email_code" } }],
      phone_numbers: [], web3_wallets: [], external_accounts: [], created_at: 1, updated_at: 1,
    };
  };

  const answer = (url: URL): Response => {
    if (url.pathname === "/v1/jwks") {
      return provider.keysAnswer([...provider.keysPublished].map((name) =>
        ({ ...pair(name).publicKey.export({ format: "jwk" }), kid: name, alg: "RS256", use: "sig" })));
    }
    if (url.pathname === "/v1/users/count") return Response.json({ object: "total_count", total_count: provider.people.size });
    if (url.pathname === "/v1/users") {
      // Ten people, as the provider does, unless the question says how many.
      const most = Number(url.searchParams.get("limit") ?? 10);
      return Response.json(url.searchParams.getAll("user_id").flatMap((id) => personAnswer(id) ?? []).slice(0, most));
    }
    const person = personAnswer(url.pathname.replace("/v1/users/", ""));
    return person === null ? Response.json({ errors: [{ code: "resource_not_found", message: "not found" }] }, { status: 404 }) : Response.json(person);
  };

  const provider: StandInProvider = {
    mood: "well",
    lateMs: 0,
    lost: 0,
    keysAnswer: (keys) => Response.json({ keys }),
    asked: [],
    teamAsked: [],
    people: new Map(),
    keysPublished: new Set(["key_1"]),
    person(clerkId, overrides = {}) {
      const person = { email: `${clerkId}@stand-in.test`, verified: true, banned: false, ...overrides };
      provider.people.set(clerkId, person);
      return person;
    },
    token(clerkId, { key = "key_1", claims = {} } = {}) {
      return sessionToken(pair(key).privatePem, currentClaims({ sub: clerkId, email: undefined, email_verified: undefined, ...claims }),
        { alg: "RS256", typ: "JWT", kid: key });
    },
    hold(kind) {
      let open!: () => void;
      gates.set(kind, new Promise<void>((resolve) => { open = resolve; }));
      return () => { gates.delete(kind); open(); };
    },
  };

  vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = new URL(input instanceof Request ? input.url : input);
    if (url.hostname !== "api.clerk.com") return REAL_FETCH(input, init);
    const kind: Question = url.pathname === "/v1/jwks" ? "keys" : /^\/v1\/users(\/count)?$/u.test(url.pathname) ? "team" : "one";
    // The library asks for a list and for its length together: one question here.
    if (url.pathname !== "/v1/users/count") provider.asked.push(kind);
    if (url.pathname === "/v1/users") provider.teamAsked.push(url.searchParams.getAll("user_id"));
    if (provider.mood === "silent") return new Promise(() => undefined);
    if (provider.mood !== "well") return Response.json({ errors: [] }, { status: provider.mood.refuses });
    const said = answer(url);
    if (provider.lateMs > 0) await new Promise((resolve) => { setTimeout(resolve, provider.lateMs); });
    await gates.get(kind);
    if (provider.lost > 0) {
      provider.lost -= 1;
      throw new TypeError("fetch failed");
    }
    return said;
  });
  return provider;
}

const turn = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });

/** Lets everything that is under way go on until it waits for a clock, or for the provider. */
export async function settled(): Promise<void> {
  for (let turns = 0; turns < 40; turns += 1) await turn();
}

/** Waits, by the real clock and at most five seconds, until this is so. */
export async function until(so: () => boolean, what: string): Promise<void> {
  const began = performance.now();
  while (!so()) {
    if (performance.now() - began > 5_000) throw new Error(`Waited in vain until ${what}`);
    await turn();
  }
  await settled();
}
