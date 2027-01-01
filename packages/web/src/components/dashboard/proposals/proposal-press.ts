import type { ProposalEmail, ProposalEmailedSince, ProposalEmails, ProposalStatus, SentEmail } from "@omnitwin/types";

// ---------------------------------------------------------------------------
// One press of "Send it by email", as proposal-memory.ts keeps it from the
// moment it is made until its letter has gone.
//
// One letter has one key, for one version and one address: the same press
// after an answer that never came is the same letter, and the client gets it
// once. The letter's link can be worked out from the key, so the key is a
// secret between this page and the API: it is in the page's memory and in the
// request's body, and nowhere else.
// ---------------------------------------------------------------------------

/** What an earlier press of this letter came to. */
export interface EarlierPress {
  /** The letter as the API knows it; null where no answer has named it. */
  readonly emailId: string | null;
  /** What is known of its email; null where the last press had no answer, so nobody can tell yet whether it went. */
  readonly email: SentEmail | null;
}

/** What stopped the last press, said where the proposal is sent from until the next one, or until it is let go.
 *  `unsure`: an earlier press of the letter may have gone all the same. */
export type Stopped =
  /** Another version has been saved since the page read the letter. */
  | { readonly kind: "version"; readonly version: number; readonly unsure: boolean }
  /** The proposal was emailed by somebody since. */
  | { readonly kind: "since"; readonly since: ProposalEmailedSince; readonly unsure: boolean }
  /** Anything else, in words. `readAgain`: what the page showed has changed, or cannot be sent, so the letter is read again. */
  | { readonly kind: "said"; readonly says: string; readonly readAgain: boolean };

export interface ProposalPress {
  readonly clientKey: string;
  /** What the page showed, given back with the press. */
  readonly version: number;
  readonly to: string;
  readonly seen: readonly string[];
  readonly expectedStatus: ProposalStatus;
  /** Every letter the page knew of: one that is new to it may be this one. */
  readonly known: readonly string[];
  readonly earlier: EarlierPress | null;
  readonly stopped: Stopped | null;
}

/** Whether an earlier press of this letter may have gone for all anybody knows. */
export function mayHaveGone(earlier: EarlierPress | null): boolean {
  return earlier !== null && earlier.email?.state !== "not_sent";
}

/** Whether no answer came to the last press of this letter. */
export function isUnanswered(press: ProposalPress | null): boolean {
  return press !== null && press.earlier !== null && press.earlier.email === null;
}

/** Whether what would go now is the letter this press made: its version, to its address. Any other is to be read before it goes. */
export function isItsLetter(press: ProposalPress, { version, to }: ProposalEmails["sending"]): boolean {
  return press.version === version && press.to === to;
}

/** Whether the question is still open: the press was stopped, or nobody knows whether the API got it. */
export function isAsked(press: ProposalPress | null): boolean {
  return press !== null && (press.stopped !== null || isUnanswered(press));
}

/** Whether the kept letter can still go under its own key: the API sends the one it made, or says that it is on its way. */
function goesAgain({ earlier }: ProposalPress): boolean {
  const email = earlier?.email ?? null;
  return email === null || email.canSendAgain || email.state === "going";
}

/** The press that sends the letter as it was read: the kept one's again where it is the same letter, else one of its own.
 *  Null where there is nothing to send. */
export function pressFor(read: ProposalEmails, kept: ProposalPress | null, newKey: () => string): ProposalPress | null {
  const { version, to } = read.sending;
  if (version === null || to === null) return null;
  const same = kept !== null && isItsLetter(kept, read.sending) && goesAgain(kept) ? kept : null;
  // Told who emailed it since, and pressed knowing that and no more: a letter later still is told of in its turn.
  const seen = kept !== null && kept.stopped?.kind === "since" ? kept.seen : read.seen;
  return {
    clientKey: same?.clientKey ?? newKey(), version, to, seen, expectedStatus: read.status, known: read.emails.map(({ id }) => id),
    earlier: same?.earlier ?? null, stopped: null,
  };
}

/** The letter this press made, among those the API has now: the one it named; or, where no answer did, the one of this
 *  person's for this version that is new to the page. */
export function letterOf(press: ProposalPress, person: string, letters: readonly ProposalEmail[]): ProposalEmail | undefined {
  const { earlier, version, seen, known } = press;
  if (earlier === null) return undefined;
  if (earlier.emailId !== null) return letters.find(({ id }) => id === earlier.emailId);
  return letters.find((letter) => letter.sentBy?.id === person && (letter.version === null || letter.version === version)
    && !seen.includes(letter.id) && !known.includes(letter.id));
}
