import { ACCEPTED_BY_HAND_WAYS, SIGNED_BY_HAND_WAYS, type AcceptedByHandWay, type SignedByHandWay } from "@omnitwin/types";

// How an agreement was signed, or a proposal accepted, away from the client's
// link, in the words every page uses. Null for a way this page does not know
// yet: it is then left out, never shown by its code.

const SIGNED_WORDS: Readonly<Record<SignedByHandWay, string>> = { paper: "on paper", email: "by email", phone: "by phone" };
const ACCEPTED_WORDS: Readonly<Record<AcceptedByHandWay, string>> = { phone: "by phone", email: "by email", paper: "on paper", in_person: "in person" };

/** "on paper", "by email", "by phone". */
export function signedByHandWords(how: string | null | undefined): string | null {
  const known = SIGNED_BY_HAND_WAYS.find((way) => way === how);
  return known === undefined ? null : SIGNED_WORDS[known];
}

/** "by phone", "by email", "on paper", "in person". */
export function acceptedByHandWords(how: string | null | undefined): string | null {
  const known = ACCEPTED_BY_HAND_WAYS.find((way) => way === how);
  return known === undefined ? null : ACCEPTED_WORDS[known];
}
