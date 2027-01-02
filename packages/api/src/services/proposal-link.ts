import { createHash } from "node:crypto";

// ---------------------------------------------------------------------------
// The address of a client's link to a proposal. Whoever holds it can read the
// proposal and answer it, so only its hash is stored.
//
// One made on the desk is random, and is shown once to whoever made it. One
// that goes by email is worked out from the press that sends it: the same
// press makes the same link again, and nothing that could make it is kept.
// Its beginning, which the link's row keeps (`token_prefix`), says which of
// the two it is, so one made on the desk never begins that way.
// ---------------------------------------------------------------------------

/** How the address of a link that goes by email begins. */
export const EMAILED_LINK_PREFIX = "mail-";

export function hashShareToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

/** A link made on the desk: what `random` gives, unless that begins as one that goes by email. */
export function linkMadeByHand(random: () => string): string {
  let token = random();
  while (isEmailedLink(token)) token = random();
  return token;
}

/** An address that is this machine's own, which nobody else can open. */
const THIS_MACHINE = /^(?:localhost|.+\.localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[::1?\])$/u;

/** Where this deployment's pages are, for a link that is sent out of it; null where nobody could open one: no address is
 *  set, or, in production, one that is not https or is this machine's own. */
export function publicAddress(): string | null {
  const address = (process.env["FRONTEND_URL"] ?? "").trim().replace(/\/+$/u, "");
  if (!URL.canParse(address)) return null;
  const { protocol, hostname } = new URL(address);
  if (protocol === "https:") return process.env["NODE_ENV"] === "production" && THIS_MACHINE.test(hostname) ? null : address;
  return protocol === "http:" && process.env["NODE_ENV"] !== "production" ? address : null;
}

export function isEmailedLink(token: string): boolean {
  return token.startsWith(EMAILED_LINK_PREFIX);
}

/** The link a press emails. `clientKey` is that press's own secret: never stored, logged or answered. */
export function emailedLink(press: { readonly proposalId: string; readonly version: number; readonly clientKey: string }): string {
  const made = ["venviewer.proposal-emailed.v1", press.proposalId, String(press.version), press.clientKey].join("\n");
  return `${EMAILED_LINK_PREFIX}${createHash("sha256").update(made, "utf8").digest("base64url")}`;
}
