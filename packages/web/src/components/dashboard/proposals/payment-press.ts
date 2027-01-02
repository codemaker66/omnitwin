import { PAYMENT_CHECK_CODE, PaymentChecksSchema, sameAgainKey, type PaymentChecks, type PaymentWritten, type RecordPayment, type ReversePayment, type SayWhichPayment } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { recordProposalPayment, reverseProposalPayment, sayWhichPayment } from "../../../api/payments.js";
import { answeredWithin } from "../../../lib/device-answer.js";
import { leavesUnknown, saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { newOperationId } from "../../../lib/operation-id.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { keptWords, type PaymentForm, type PaymentWords } from "./payment-format.js";
import { recallPaymentWork, rememberPaymentWork } from "./proposal-memory.js";

// ---------------------------------------------------------------------------
// One press on a payment form, from the moment it is sent until its answer is
// known. It belongs to the page and not to the panel it was pressed on, so a
// booker who moves to another proposal meanwhile is still told what became of
// it, and finds the form as it stands when they come back.
//
// Each form opened has one key. The API writes a key down once, so a press
// whose answer was lost can be sent again, unchanged, without the money being
// recorded twice. Once an answer says that nothing was recorded, the form can
// be changed and pressed again under the same key.
// ---------------------------------------------------------------------------

/** The longest the form waits before it says that no answer has come: longer
 *  than the API itself gives a request. */
export const PAYMENT_ANSWER_MS = 40_000;

export type PressState =
  | { readonly kind: "writing" }
  | { readonly kind: "going"; readonly press: number; readonly send: PaymentSend }
  /** Nothing is recorded: the API asks for these to be looked at once more. */
  | { readonly kind: "asked"; readonly press: number; readonly checks: PaymentChecks["checks"]; readonly moreAlike: number }
  /** Nothing is recorded, and why. */
  | { readonly kind: "refused"; readonly press: number; readonly words: string }
  /** Nobody can say whether it is recorded. `send`: exactly what went, to go
   *  again whatever has been read since. `words`: what an answer to sending it
   *  again said that settles nothing (signed out, not allowed). */
  | { readonly kind: "unheard"; readonly press: number; readonly send: PaymentSend; readonly words: string | null };

export interface PaymentWork {
  readonly key: string;
  readonly form: PaymentWords;
  /** Whether it holds something of the person's that would be lost with the page. */
  readonly unsaved: boolean;
  readonly state: PressState;
  /** What the person has said yes to, of what the API asked. */
  readonly confirmed: readonly string[];
}

/** A form just opened. */
export function openedWork(form: PaymentWords): PaymentWork {
  return { key: newOperationId(), form, unsaved: false, state: { kind: "writing" }, confirmed: [] };
}

/** Whether the words must stay as they are: they are on their way, or may be on record. */
export function isHeld({ state }: PaymentWork): boolean {
  return state.kind === "going" || state.kind === "unheard";
}

export type PaymentSend =
  /** `rest`: the form that opens once this is on record, for the other part of money that went back of two payments. */
  | { readonly kind: "record"; readonly body: RecordPayment; readonly rest?: PaymentForm }
  | { readonly kind: "which"; readonly paymentId: string; readonly body: SayWhichPayment }
  | { readonly kind: "take back"; readonly paymentId: string; readonly body: ReversePayment };

let presses = 0;
/** The keys of the presses known to be on record, so one sent twice is told once. */
const recorded = new Set<string>();
/** The API's code when a form's key already recorded something else than it now says. */
const KEY_REUSED_CODE = "IDEMPOTENCY_KEY_REUSED";
const KEY_REUSED_WORDS = "An earlier press of this form went through, as the form stood then. Look at it in the list before you send this as well.";

/** The API's code when a press met somebody else's in the same moment and was undone whole. */
const MET_ANOTHER_CODE = "RETRY";

/** What a press did not do, or may have done, in the words of its own kind. */
const PRESS_WORDS: Readonly<Record<PaymentSend["kind"], { readonly unheard: string; readonly asked: string; readonly not: string }>> = {
  record: {
    unheard: "no answer came back, so nobody can tell from here whether the payment was recorded. The form is kept on the proposal, to send again.",
    asked: "the payment is not recorded yet. There is something to look at first, on the proposal.",
    not: "the payment was not recorded.",
  },
  which: {
    unheard: "no answer came back, so nobody can tell from here whether it is on record which payment it was. The form is kept on the proposal, to send again.",
    asked: "which payment it was is not recorded yet. There is something to look at first, on the proposal.",
    not: "which payment it was is not recorded.",
  },
  "take back": {
    unheard: "no answer came back, so nobody can tell from here whether the record was taken back. The form is kept on the proposal, to send again.",
    asked: "the record is not taken back yet. There is something to look at first, on the proposal.",
    not: "the record was not taken back.",
  },
};

/** Who is looking at which proposal's payments: only somebody who is not is told by a notice. */
const watching = new Map<string, number>();
const watchKey = (person: string, proposalId: string): string => `${person}\u0000${proposalId}`;

export function watchPayments(person: string, proposalId: string): () => void {
  const at = watchKey(person, proposalId);
  watching.set(at, (watching.get(at) ?? 0) + 1);
  return () => {
    const left = (watching.get(at) ?? 1) - 1;
    if (left === 0) watching.delete(at);
    else watching.set(at, left);
  };
}

/** Told when a press has ended, whichever panel it was pressed on: `written` when it is on record, `rest` what is still to be recorded of the same money. */
type EndListener = (written: PaymentWritten | null, rest: PaymentForm | null) => void;
const endListeners = new Map<string, Set<EndListener>>();

export function onPaymentPressEnd(person: string, proposalId: string, listener: EndListener): () => void {
  const at = watchKey(person, proposalId);
  const listeners = endListeners.get(at) ?? new Set<EndListener>();
  listeners.add(listener);
  endListeners.set(at, listeners);
  return () => {
    listeners.delete(listener);
    if (listeners.size === 0 && endListeners.get(at) === listeners) endListeners.delete(at);
  };
}

interface Press {
  readonly person: string;
  readonly proposal: { readonly id: string; readonly title: string };
  readonly send: PaymentSend;
  /** Keys newly said yes to. */
  readonly saidYesTo?: readonly string[];
}

function sent(proposalId: string, send: PaymentSend, key: string, confirmed: readonly string[]): Promise<PaymentWritten> {
  if (send.kind === "which") return sayWhichPayment(proposalId, send.paymentId, send.body, key);
  return send.kind === "record"
    ? recordProposalPayment(proposalId, confirmed.length === 0 ? send.body : { ...send.body, confirmed: [...confirmed] }, key)
    : reverseProposalPayment(proposalId, send.paymentId, send.body, key);
}

function checksIn(error: unknown): PaymentChecks | null {
  if (!(error instanceof ApiError) || error.code !== PAYMENT_CHECK_CODE) return null;
  const read = PaymentChecksSchema.safeParse(error.details);
  return read.success ? read.data : null;
}

function refusalWords(error: unknown): string {
  return error instanceof ApiError && error.message !== "" ? error.message : "Nothing has changed. Please try again.";
}

/** Sends the form open on this proposal. Does nothing while one is on its way. */
export async function pressPayment({ person, proposal, send, saidYesTo = [] }: Press): Promise<void> {
  const opened = recallPaymentWork(person, proposal.id);
  if (opened === null || opened.state.kind === "going") return;
  const { key } = opened;
  const askedAgain = opened.state.kind === "unheard";
  const press = ++presses;
  const words = PRESS_WORDS[send.kind];
  const confirmed = [...new Set([...opened.confirmed, ...saidYesTo])];
  rememberPaymentWork(person, proposal.id, { ...opened, unsaved: true, confirmed, state: { kind: "going", press, send } });

  const rest = send.kind === "record" ? send.rest ?? null : null;
  const tell = (written: PaymentWritten | null): void => {
    for (const listener of [...(endListeners.get(watchKey(person, proposal.id)) ?? [])]) listener(written, written === null ? null : rest);
  };
  const notice = (words: string, kind: "success" | "error"): void => {
    if (watching.has(watchKey(person, proposal.id))) return;
    useToastStore.getState().addToast(`${proposal.title}: ${words}`, kind, kind === "error" ? { stay: true, person } : { person });
  };
  /** The form this press was made from, while it is still the one open. */
  const current = (): PaymentWork | null => {
    const now = recallPaymentWork(person, proposal.id);
    return now?.key === key ? now : null;
  };
  /** That form, while this is still its latest press: an older one says nothing over a newer. */
  const mine = (): PaymentWork | null => {
    const now = current();
    return now !== null && "press" in now.state && now.state.press === press ? now : null;
  };
  const written = (made: PaymentWritten): void => {
    // Sent twice, it is answered twice: the first answer closes the form, and the second says nothing new.
    if (recorded.has(key)) return;
    recorded.add(key);
    // The rest is the same transfer: what was said of its first part stands for it, and it is not that part over again.
    if (current() !== null) rememberPaymentWork(person, proposal.id, rest === null ? null : { ...openedWork(rest), unsaved: true, confirmed: [...confirmed, sameAgainKey(made.payment.id)] });
    notice(keptWords(made, rest), made.cardPage === "paid" || made.cardPage === "open" || rest !== null ? "error" : "success");
    tell(made);
  };
  const stopped = (state: PressState, said: string): void => {
    const now = mine();
    if (now === null) return;
    rememberPaymentWork(person, proposal.id, { ...now, state });
    notice(said, "error");
    tell(null);
  };
  const unheard = (justNow: string | null): void => { stopped({ kind: "unheard", press, send, words: justNow }, words.unheard); };
  /** Nobody can say whether it is on record. One that met another in the same moment was undone, and says nothing of
   *  the press before it, whose answer was lost. */
  const unsure = (error: unknown): boolean =>
    leavesUnknown(error, askedAgain) || (askedAgain && error instanceof ApiError && error.code === MET_ANOTHER_CODE);

  /** An answer that says nothing was recorded, and why. */
  const refused = (error: unknown): void => {
    const asked = checksIn(error);
    if (asked !== null) {
      stopped({ kind: "asked", press, checks: asked.checks, moreAlike: asked.moreAlike ?? 0 }, words.asked);
      return;
    }
    const reused = error instanceof ApiError && error.code === KEY_REUSED_CODE;
    const why = reused ? KEY_REUSED_WORDS : refusalWords(error);
    stopped({ kind: "refused", press, words: why }, `${words.not} ${why}`);
    // The key is spent on what is on record: this form needs one of its own.
    // Not while a newer press is on its way, whose answer finds the form by it.
    const now = mine();
    if (reused && now !== null) rememberPaymentWork(person, proposal.id, { ...now, key: newOperationId(), confirmed: [] });
  };

  const answer = sent(proposal.id, send, key, confirmed);
  try {
    const heard = await answeredWithin(answer, PAYMENT_ANSWER_MS);
    if (heard.answered) {
      written(heard.value);
      return;
    }
    unheard(null);
    // What it says after all still settles the form, unless it was sent again since.
    void answer.then(written, (error: unknown) => { if (!unsure(error)) refused(error); });
  } catch (error) {
    if (unsure(error)) unheard(saveMayHaveLanded(error) || !(error instanceof ApiError) ? null : error.message);
    else refused(error);
  }
}
