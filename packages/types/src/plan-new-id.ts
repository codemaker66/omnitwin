import { sha256Hex } from "./canonical-layout-snapshot.js";

// ---------------------------------------------------------------------------
// The id of a plan that is made with nobody signed in (T-926;
// docs/engineering/studio-bridge.md, 8.1).
//
// A device makes a new plan's id itself, so that the same request sent again
// finds the same plan. With nobody signed in the plan is a public preview:
// whoever has its id opens it, and the browser that made it is known by a
// secret that only it holds. So its id is worked out from that secret. A link
// gives nobody the secret, and when the plan is gone, swept after three days
// without a change, nobody but that browser can make a plan at its address
// again.
//
// The hash is not the one the database keeps of a secret: the words before the
// secret make it another, so an id says nothing of what is stored. It does let
// somebody who has the link try guesses at the secret on their own machine.
// A secret is therefore random, of 128 bits at the least.
//
// Nothing here may change what it answers: a device asks again, days later,
// for the plan whose id it worked out before.
// ---------------------------------------------------------------------------

/** What is hashed before the secret. */
export const PLAN_NEW_ID_DOMAIN_PREFIX = "venviewer.plan-id.v1:";

/** An id of version 8 (RFC 9562, 5.8), the version left to whoever makes the id, in small letters. */
const SECRETS_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u;

/**
 * The id of the plan that a browser makes under this secret: the first sixteen bytes of the SHA-256 of the prefix and the
 * secret, with the version (8) and the variant in their places. Pure and synchronous, in a browser and on the server.
 */
export function planIdOfSecret(claimSecret: string): string {
  const hash = sha256Hex(`${PLAN_NEW_ID_DOMAIN_PREFIX}${claimSecret}`);
  const variant = "89ab".charAt(Number.parseInt(hash.charAt(16), 16) % 4);
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-8${hash.slice(13, 16)}-${variant}${hash.slice(17, 20)}-${hash.slice(20, 32)}`;
}

/** Whether an id is of the kind that a secret gives. Whose secret it was cannot be told from it. */
export function isIdOfASecret(id: string): boolean {
  return SECRETS_ID.test(id);
}
