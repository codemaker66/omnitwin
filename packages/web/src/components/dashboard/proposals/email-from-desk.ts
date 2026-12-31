import type { SentProposalEmail } from "@omnitwin/types";
import { getProposalEmails } from "../../../api/proposal-emails.js";
import { useAuthStore } from "../../../stores/auth-store.js";
import { useToastStore } from "../../../stores/toast-store.js";
import { waitForEmail } from "../enquiries/email-later.js";
import { emailLeftSaid, stoppedLeftSaid } from "./proposal-email-said.js";
import { markStep, openOnDesk, recallPress, stepEndedAway } from "./proposal-memory.js";
import type { ProposalPress } from "./proposal-press.js";
import { pressEmail } from "./send-proposal.js";

// ---------------------------------------------------------------------------
// A proposal emailed from the desk: one press, until its person knows what
// became of it. While its proposal is open the panel says it. Whoever has gone
// on to something else is told where they are: by a notice, or by the line the
// desk keeps for what failed on a proposal since left. Nobody else is: a
// person signed out meanwhile has left nothing for the next.
// ---------------------------------------------------------------------------

/** Makes one press on the open proposal. `onKept` is told what the API kept, before the press is said to have ended. */
export type SendProposal = (press: ProposalPress, onKept: (sent: SentProposalEmail) => void) => void;

export interface EmailFromDesk {
  readonly person: string;
  readonly id: string;
  readonly title: string;
  readonly press: ProposalPress;
  /** Told what the API kept, before the step is said to have ended. */
  readonly onKept: (sent: SentProposalEmail) => void;
  /** Says on the desk what did not go on a proposal since left; false where the desk is not on screen. */
  readonly sayOnDesk: (words: string) => boolean;
}

export async function emailFromDesk({ person, id, title, press, onKept, sayOnDesk }: EmailFromDesk): Promise<void> {
  const isOpen = (): boolean => openOnDesk() === id;
  const signedIn = (): boolean => useAuthStore.getState().user?.id === person;
  const notice = (words: string, type: "success" | "info" | "error"): void => {
    useToastStore.getState().addToast(words, type, { person, ...(type === "error" ? { stay: true } : {}) });
  };

  markStep(person, id, { work: "email" });
  const end = await pressEmail(person, id, press);
  if (end.kind === "kept") onKept(end.sent);
  markStep(person, id, null);
  // Whichever desk is on screen reads what the letter moved.
  stepEndedAway(person, id);
  if (!signedIn()) return;

  const email = end.kind === "kept" ? end.sent.email.email : null;
  if (!isOpen()) {
    if (email?.state === "sent") notice(emailLeftSaid(title, email), "success");
    else if (email?.state === "going") notice(emailLeftSaid(title, email), "info");
    else {
      const words = end.kind === "stopped" ? stoppedLeftSaid(title, recallPress(person, id)?.earlier ?? null) : emailLeftSaid(title, email);
      if (!sayOnDesk(words)) notice(words, "error");
    }
  }
  if (end.kind !== "kept" || email?.state !== "going") return;

  const letter = end.sent.email.id;
  await waitForEmail({
    of: letter,
    isOpen,
    read: async () => signedIn() ? (await getProposalEmails(id)).emails.find((each) => each.id === letter)?.email ?? null : null,
    tell: (known) => {
      stepEndedAway(person, id);
      notice(emailLeftSaid(title, known), known?.state === "sent" ? "success" : "error");
    },
  });
}
