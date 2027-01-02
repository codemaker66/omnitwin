import type { RecordSignature, SignatureWritten, WithdrawSignature } from "@omnitwin/types";
import { recordProposalSignature, withdrawProposalSignature } from "../../../api/agreements.js";
import { ApiError } from "../../../api/client.js";
import { answeredWithin } from "../../../lib/device-answer.js";
import { leavesUnknown, saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { UPDATING_WORDS, routeNotThere } from "../../../lib/older-api.js";
import { newOperationId } from "../../../lib/operation-id.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { signatureKeptWords, type SignatureWords } from "./agreement-format.js";
import { recallSignatureWork, rememberSignatureWork } from "./proposal-memory.js";

// ---------------------------------------------------------------------------
// One press on the form that writes a signature down, or takes one back, as
// payment-press.ts does it for money: it belongs to the page and not to the
// panel it was pressed on, and each form opened has one key, which the API
// writes down once. So a press whose answer was lost is sent again, unchanged,
// and never leaves two signatures; and a booker who has moved to another
// proposal is told what became of it.
// ---------------------------------------------------------------------------

/** The longest the form waits before it says that no answer has come: longer
 *  than the API itself gives a request. */
export const SIGNATURE_ANSWER_MS = 40_000;

export type SignatureSend =
  | { readonly kind: "record"; readonly body: RecordSignature }
  | { readonly kind: "take back"; readonly signatureId: string; readonly body: WithdrawSignature };

export type SignaturePressState =
  | { readonly kind: "writing" }
  | { readonly kind: "going"; readonly press: number; readonly send: SignatureSend }
  /** Nothing is recorded, and why. */
  | { readonly kind: "refused"; readonly press: number; readonly words: string }
  /** Nobody can say whether it is recorded. `send`: exactly what went, to go
   *  again whatever has been read since. `words`: what an answer to sending it
   *  again said that settles nothing (signed out, not allowed). */
  | { readonly kind: "unheard"; readonly press: number; readonly send: SignatureSend; readonly words: string | null };

export interface SignatureWork {
  readonly key: string;
  readonly form: SignatureWords;
  /** Whether it holds something of the person's that would be lost with the page. */
  readonly unsaved: boolean;
  readonly state: SignaturePressState;
}

/** A form just opened. */
export function openedSignature(form: SignatureWords): SignatureWork {
  return { key: newOperationId(), form, unsaved: false, state: { kind: "writing" } };
}

/** Whether the words must stay as they are: they are on their way, or may be on record. */
export function isSignatureHeld({ state }: SignatureWork): boolean {
  return state.kind === "going" || state.kind === "unheard";
}

let presses = 0;
/** The keys of the presses known to be on record, so one sent twice is told once. */
const recorded = new Set<string>();
/** The API's code when a form's key already recorded something else than it now says. */
const KEY_REUSED_CODE = "IDEMPOTENCY_KEY_REUSED";
const KEY_REUSED_WORDS = "An earlier press of this form went through, as the form stood then. Look at what is on record before you send this as well.";

/** The API's code when a press met somebody else's in the same moment and was undone whole. */
const MET_ANOTHER_CODE = "RETRY";

/** What a press was about is not there any more, by the API's code: which of the two, and what is left to do. */
interface Gone { readonly what: string; readonly then: string }
const GONE: Readonly<Partial<Record<string, Gone>>> = {
  PROPOSAL_NOT_FOUND: { what: "This proposal is not there any more", then: "What you wrote is still here to copy." },
  SIGNATURE_NOT_FOUND: { what: "That signature is not on this proposal any more", then: "Reload the proposal to see what is on record." },
};
function goneSince(error: unknown): Gone | null {
  return error instanceof ApiError ? GONE[error.code] ?? null : null;
}

/** What a press did not do, or may have done, in the words of its own kind. */
const PRESS_WORDS: Readonly<Record<SignatureSend["kind"], { readonly unheard: string; readonly not: string; readonly nothing: string }>> = {
  record: {
    unheard: "no answer came back, so nobody can tell from here whether the signature was recorded. The form is kept on the proposal, to send again.",
    not: "the signature was not recorded.",
    nothing: "nothing was recorded",
  },
  "take back": {
    unheard: "no answer came back, so nobody can tell from here whether the signature was taken back. The form is kept on the proposal, to send again.",
    not: "the signature was not taken back.",
    nothing: "nothing was taken back",
  },
};

/** Who is looking at which proposal's contract: only somebody who is not is told by a notice. */
const watching = new Map<string, number>();
const watchKey = (person: string, proposalId: string): string => `${person}\u0000${proposalId}`;

export function watchSignatures(person: string, proposalId: string): () => void {
  const at = watchKey(person, proposalId);
  watching.set(at, (watching.get(at) ?? 0) + 1);
  return () => {
    const left = (watching.get(at) ?? 1) - 1;
    if (left === 0) watching.delete(at);
    else watching.set(at, left);
  };
}

/** Told when a press has ended, whichever panel it was pressed on: `written` when it is on record. */
type EndListener = (written: SignatureWritten | null) => void;
const endListeners = new Map<string, Set<EndListener>>();

export function onSignaturePressEnd(person: string, proposalId: string, listener: EndListener): () => void {
  const at = watchKey(person, proposalId);
  const listeners = endListeners.get(at) ?? new Set<EndListener>();
  listeners.add(listener);
  endListeners.set(at, listeners);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && endListeners.get(at) === listeners) endListeners.delete(at);
  };
}

function sent(proposalId: string, send: SignatureSend, key: string): Promise<SignatureWritten> {
  return send.kind === "record"
    ? recordProposalSignature(proposalId, send.body, key)
    : withdrawProposalSignature(proposalId, send.signatureId, send.body, key);
}

/** Sends the form open on this proposal. Does nothing while one is on its way. */
export async function pressSignature({ person, proposal, send }: {
  readonly person: string;
  readonly proposal: { readonly id: string; readonly title: string };
  readonly send: SignatureSend;
}): Promise<void> {
  const opened = recallSignatureWork(person, proposal.id);
  if (opened === null || opened.state.kind === "going") return;
  const { key } = opened;
  const askedAgain = opened.state.kind === "unheard";
  const press = ++presses;
  const words = PRESS_WORDS[send.kind];
  rememberSignatureWork(person, proposal.id, { ...opened, unsaved: true, state: { kind: "going", press, send } });

  const tell = (written: SignatureWritten | null): void => {
    for (const listener of [...(endListeners.get(watchKey(person, proposal.id)) ?? [])]) listener(written);
  };
  const notice = (said: string, kind: "success" | "error"): void => {
    if (watching.has(watchKey(person, proposal.id))) return;
    useToastStore.getState().addToast(`${proposal.title}: ${said}`, kind, kind === "error" ? { stay: true, person } : { person });
  };
  /** The form this press was made from, while it is still the one open. */
  const current = (): SignatureWork | null => {
    const now = recallSignatureWork(person, proposal.id);
    return now?.key === key ? now : null;
  };
  const written = (made: SignatureWritten): void => {
    // Sent twice, it is answered twice: the first answer closes the form, and the second says nothing new.
    if (recorded.has(key)) return;
    recorded.add(key);
    if (current() !== null) rememberSignatureWork(person, proposal.id, null);
    notice(signatureKeptWords(made), "success");
    tell(made);
  };
  /** Says how it ended, while this is still the form's latest press: an older one says nothing over a newer. */
  const stopped = (state: SignaturePressState, said: string, nextKey = key): void => {
    const now = current();
    if (now === null || !("press" in now.state) || now.state.press !== press) return;
    rememberSignatureWork(person, proposal.id, { ...now, key: nextKey, state });
    notice(said, "error");
    tell(null);
  };
  /** What the last answer did say, where it said anything of use. */
  const justNow = (error: unknown): string | null => {
    const gone = goneSince(error);
    if (routeNotThere(error)) return UPDATING_WORDS;
    if (gone !== null) return `${gone.what}.`;
    return saveMayHaveLanded(error) || !(error instanceof ApiError) ? null : error.message;
  };
  const unheard = (said: string | null): void => { stopped({ kind: "unheard", press, send, words: said }, words.unheard); };
  /** Nobody can say whether it is on record. One that met another in the same moment was undone, an API that has no
   *  such route looked at nothing, and something gone since was there when the first was sent: none of them says
   *  anything of the press before it, whose answer was lost. */
  const saysNothingOfTheFirst = (error: unknown): boolean =>
    routeNotThere(error) || goneSince(error) !== null || (error instanceof ApiError && error.code === MET_ANOTHER_CODE);
  const unsure = (error: unknown): boolean => leavesUnknown(error, askedAgain) || (askedAgain && saysNothingOfTheFirst(error));
  /** An answer that says nothing was recorded, and why. */
  const refused = (error: unknown): void => {
    const gone = goneSince(error);
    if (gone !== null) {
      stopped({ kind: "refused", press, words: `${gone.what}, so ${words.nothing}. ${gone.then}` }, `${words.not} ${gone.what}.`);
      return;
    }
    const reused = error instanceof ApiError && error.code === KEY_REUSED_CODE;
    const why = reused ? KEY_REUSED_WORDS : routeNotThere(error) ? `Nothing has changed, and what you wrote is still here. ${UPDATING_WORDS}`
      : error instanceof ApiError && error.message !== "" ? error.message : "Nothing has changed. Please try again.";
    // The key is spent on what is on record: this form needs one of its own.
    stopped({ kind: "refused", press, words: why }, `${words.not} ${why}`, reused ? newOperationId() : key);
  };

  const answer = sent(proposal.id, send, key);
  try {
    const heard = await answeredWithin(answer, SIGNATURE_ANSWER_MS);
    if (heard.answered) {
      written(heard.value);
      return;
    }
    unheard(null);
    // What it says after all still settles the form, unless it was sent again since.
    void answer.then(written, (error: unknown) => { if (!unsure(error)) refused(error); });
  } catch (error) {
    if (unsure(error)) unheard(justNow(error));
    else refused(error);
  }
}
