import { REPLY_KEY_REUSED_CODE, type SentProposalEmail } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { otherRelease, proposalNotSent, sendProposalEmail } from "../../../api/proposal-emails.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { doubtSaid, notTakenSaid } from "./proposal-email-said.js";
import { keepPress, recallPress } from "./proposal-memory.js";
import type { ProposalPress, Stopped } from "./proposal-press.js";

// ---------------------------------------------------------------------------
// One press of "Send it by email", from the press to what is known of it.
//
// It goes by what is kept of the press and by nothing on the page, so whoever
// goes on to another proposal leaves it to finish. Nothing is ever sent again
// by itself: what stopped a press is kept with it, and said.
// ---------------------------------------------------------------------------

export type PressEnd =
  /** The API has kept the letter. Its email says what is known of its going. */
  | { readonly kind: "kept"; readonly sent: SentProposalEmail }
  | { readonly kind: "unanswered" }
  | { readonly kind: "stopped"; readonly stopped: Stopped };

/** What stopped a press, and the press as the next one goes on from it. */
function stoppedBy(error: ApiError, press: ProposalPress): ProposalPress & { readonly stopped: Stopped } {
  const held = proposalNotSent(error);
  if (held === null) {
    return { ...press, stopped: { kind: "said", says: notTakenSaid(error, press.earlier), readAgain: otherRelease(error) } };
  }
  const unsure = held.mayHaveGone;
  // The API knows what became of an earlier press of this letter, but for one that nobody can tell of.
  const going = { ...press, earlier: unsure ? press.earlier ?? { emailId: null, email: null } : null };
  switch (held.code) {
    case "PROPOSAL_VERSION_CHANGED":
      return { ...going, stopped: { kind: "version", version: held.version, unsure } };
    case "PROPOSAL_EMAILED_SINCE":
      return { ...going, seen: held.seen, stopped: { kind: "since", since: held.since, unsure } };
    // The key is another letter's: this one has one of its own from here.
    case REPLY_KEY_REUSED_CODE:
      return { ...going, clientKey: crypto.randomUUID(), stopped: { kind: "said", says: held.error, readAgain: true } };
    // The address, or where the proposal stands. The API's own sentence says what has become of the letter too.
    case "PROPOSAL_STATUS_CHANGED":
    case "CLIENT_ADDRESS_CHANGED":
      return { ...going, stopped: { kind: "said", says: held.error, readAgain: true } };
    default:
      return { ...going, stopped: { kind: "said", says: unsure ? `${held.error} ${doubtSaid}` : held.error, readAgain: true } };
  }
}

export async function pressEmail(person: string, id: string, pressed: ProposalPress): Promise<PressEnd> {
  const press: ProposalPress = { ...pressed, stopped: null };
  /** A press let go meanwhile, by signing out, stays gone. */
  const settle = (next: ProposalPress | null): void => {
    if (recallPress(person, id) !== null) keepPress(person, id, next);
  };
  keepPress(person, id, press);
  try {
    const { clientKey, version, to, seen, expectedStatus } = press;
    const sent = await sendProposalEmail(id, { clientKey, version, to, seen: [...seen], expectedStatus });
    const { id: emailId, email } = sent.email;
    settle(email.state === "sent" ? null : { ...press, earlier: { emailId, email } });
    return { kind: "kept", sent };
  } catch (error) {
    if (!(error instanceof ApiError) || saveMayHaveLanded(error)) {
      settle({ ...press, earlier: { emailId: press.earlier?.emailId ?? null, email: null } });
      return { kind: "unanswered" };
    }
    const next = stoppedBy(error, press);
    settle(next);
    return { kind: "stopped", stopped: next.stopped };
  }
}
