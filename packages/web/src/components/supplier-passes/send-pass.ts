import {
  REPLY_KEY_REUSED_CODE,
  type SendNewSupplierPassInput,
  type SendSupplierPassInput,
  type SentSupplierPass,
} from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { sendMadeSupplierPass, sendNewSupplierPass, supplierPassNotSent } from "../../api/supplier-coordination.js";
import { saveMayHaveLanded, senderNotChecked } from "../../lib/may-have-landed.js";

// ---------------------------------------------------------------------------
// One press of "Send pass", from the press to what is known of it.
//
// One letter has one key: the same press after an answer that never came is
// the same letter, and the supplier gets it once. So a press whose end nobody
// knows is kept as it was and can only be sent again as it was; anything else
// is another press. The key is a secret between this page and the API: it is in
// the page's memory and in the request's body, and nowhere else. Nothing is
// ever sent again by itself.
// ---------------------------------------------------------------------------

export type PassPress =
  /** Makes the pass and emails it. */
  | { readonly kind: "new"; readonly eventId: string; readonly body: SendNewSupplierPassInput }
  /** Emails a pass that was made before. */
  | { readonly kind: "made"; readonly packId: string; readonly body: SendSupplierPassInput };

/** What stopped a press, and what the sheet offers next. */
export interface SendStop {
  readonly says: string;
  /**
   * send: the sheet as it stands can be sent with another press. again: nobody can tell whether it went, and the same
   * letter can go once more. new_plan: the sheet is of an older plan. withdrawn: the pass opens for nobody any more.
   * message: nothing can be emailed from here just now.
   */
  readonly then: "send" | "again" | "new_plan" | "withdrawn" | "message";
  /** The address in the supplier's record now, where that is what stopped it. */
  readonly addressNow?: string;
  /** The address on the pass now, where that is what stopped it: null once it was taken off. */
  readonly passAddress?: string | null;
  /** What the board showed no longer holds, so it is read again. */
  readonly boardIsOld?: boolean;
}

export type PressEnd =
  | { readonly kind: "gone"; readonly sent: SentSupplierPass }
  /** The pass stands, and its email certainly did not go. */
  | { readonly kind: "not_sent"; readonly sent: SentSupplierPass }
  /** Nobody can tell whether it went: the press is kept. */
  | { readonly kind: "unsure"; readonly stop: SendStop }
  | { readonly kind: "stopped"; readonly stop: SendStop };

export const NO_ANSWER_SAID = "No clear answer came, so nobody can tell yet whether the pass went. When the connection is back, press Send it again: it is the same letter, and they get it once.";
const SERVICE_SILENT_SAID = "No answer came from the email service: we cannot tell whether it went.";

/** Why a press was not taken, by an answer that says nothing of the pass. `unsure`: an earlier press of it may have gone. */
function notTaken(error: ApiError, unsure: boolean): SendStop {
  const so = unsure ? "nobody can tell yet whether the pass went" : "the pass has not gone";
  const button = unsure ? "Send it again" : "Send pass";
  const then = unsure ? "again" : "send";
  if (error.status === 401) return { says: `Your sign-in has ended, so ${so}. Sign in again in another tab, then press ${button}: what you chose stays here.`, then };
  if (error.status === 403) return { says: `Only the events team can send passes, so ${so}. Ask one of them to send it.`, then };
  if (error.status === 429) return { says: `Too much was asked of Venviewer in a short time, so ${so}. Wait a minute, then press ${button}.`, then };
  if (senderNotChecked(error)) return { says: `Venviewer could not check your sign-in just now, so ${so}. Wait a minute, then press ${button}.`, then };
  if (error.status === 404) return { says: `What this pass is made from is no longer there, so ${so}. Close this and look at the board again.`, then, boardIsOld: true };
  // The API's refusals of a stop date, an arrival or a plan are written to be read: they say what to choose instead.
  if (error.status === 409 || error.status === 422) return { says: `${error.message} ${unsure ? "Nobody can tell yet whether it went before." : "Nothing was sent."}`, then, boardIsOld: true };
  return { says: `Venviewer could not take the pass as it is, so ${so}.`, then };
}

function stoppedBy(error: ApiError, unsure: boolean): PressEnd {
  // The API looks for what an earlier press of this letter did before anything else, so its own refusal knows.
  if (error.code === "TOO_MANY_PASS_EMAILS") return { kind: "stopped", stop: { says: error.message, then: "send" } };
  const held = supplierPassNotSent(error);
  if (held === null) return { kind: unsure ? "unsure" : "stopped", stop: notTaken(error, unsure) };
  const says = held.error;
  switch (held.code) {
    case "PLAN_COMPILED_SINCE":
      return { kind: "stopped", stop: { says, then: "new_plan" } };
    case "PASS_WITHDRAWN":
      return { kind: "stopped", stop: { says, then: "withdrawn", boardIsOld: true } };
    case "PASS_MADE_SINCE":
      return { kind: "stopped", stop: { says: `${says} If you press Send pass now, the link they have stops opening and yours takes its place.`, then: "send", boardIsOld: true } };
    case "SUPPLIER_ADDRESS_CHANGED":
      return { kind: "stopped", stop: { says: `${says} Press Send pass to send it there.`, then: "send", addressNow: held.to, boardIsOld: true } };
    case "PASS_ADDRESS_CHANGED":
      return { kind: "stopped", stop: { says: `${says} Look at where it goes now, then press Send pass.`, then: "send", passAddress: held.to, boardIsOld: true } };
    case REPLY_KEY_REUSED_CODE:
      return { kind: "stopped", stop: { says, then: "send", boardIsOld: true } };
    default:
      return { kind: "stopped", stop: { says: held.mayHaveGone ? `${says} Nobody can tell whether your email went before.` : says, then: "message", boardIsOld: true } };
  }
}

/** `unsure`: this same press was made before, and nobody knows what became of it. */
export async function pressSendPass(press: PassPress, unsure: boolean): Promise<PressEnd> {
  try {
    const sent = press.kind === "new" ? await sendNewSupplierPass(press.eventId, press.body) : await sendMadeSupplierPass(press.packId, press.body);
    switch (sent.emailed.email.state) {
      case "sent":
      case "going":
        return { kind: "gone", sent };
      case "not_sent":
        return { kind: "not_sent", sent };
      case "unknown":
        return sent.emailed.email.canSendAgain
          ? { kind: "unsure", stop: { says: `${SERVICE_SILENT_SAID} Press Send it again: it is the same letter, and they get it once.`, then: "again", boardIsOld: true } }
          // Too long ago for the email service to know the letter again: the board has it, and says to ask them.
          : { kind: "gone", sent };
    }
  } catch (error) {
    if (!(error instanceof ApiError) || saveMayHaveLanded(error)) return { kind: "unsure", stop: { says: NO_ANSWER_SAID, then: "again", boardIsOld: true } };
    return stoppedBy(error, unsure);
  }
}
