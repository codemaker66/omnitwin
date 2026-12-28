import { LetInToEventSchema, type LetInCandidate } from "@omnitwin/types";
import { unsentWords } from "../../../lib/unsent-words.js";

// Who is about to be let in to an event: filled in from the venue's records,
// or typed. What somebody typed is kept for them while the page is open,
// wherever they go; what was only filled in is not theirs to lose.

export interface LetInDraft {
  readonly name: string;
  readonly email: string;
  /** The boxes as they opened. */
  readonly filled: { readonly name: string; readonly email: string };
  /** The record the boxes were filled in from; null where they were not. */
  readonly known: LetInCandidate | null;
  /** Whose address this one puts right. */
  readonly insteadOf: { readonly id: string; readonly email: string } | null;
  readonly sending: boolean;
  /** What to say of the last press. */
  readonly said: string | null;
}

export function draftOf(who: { readonly name: string | null; readonly email: string } | null, more: Partial<Pick<LetInDraft, "known" | "insteadOf">> = {}): LetInDraft {
  const filled = { name: who?.name ?? "", email: who?.email ?? "" };
  return { ...filled, filled, known: null, insteadOf: null, sending: false, said: null, ...more };
}

/** Something here is the person's to come back to. */
export function waits(draft: LetInDraft): boolean {
  return draft.sending || draft.said !== null || draft.name !== draft.filled.name || draft.email !== draft.filled.email;
}

export const letInDrafts = unsentWords<LetInDraft>(
  (draft) => (waits(draft) ? 1 : 0),
  (count) => (count === 1 ? "who to let in to an event" : `who to let in to ${String(count)} events`),
);

/** The address as it is kept; null while what stands there is none. */
export function addressTyped(text: string): string | null {
  const read = LetInToEventSchema.shape.email.safeParse(text);
  return read.success ? read.data : null;
}

/** The name as it is kept: nothing typed is no name. */
export function nameTyped(text: string): string | null {
  const name = text.trim();
  return name === "" ? null : name;
}
