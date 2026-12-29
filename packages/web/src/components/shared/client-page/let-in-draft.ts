import { LetInToEventSchema, type EventParticipant, type LetInCandidate } from "@omnitwin/types";
import { unsentWords } from "../../../lib/unsent-words.js";

// Who is about to be let in to an event: filled in from the venue's records,
// or typed. What somebody typed is kept for them while the page is open,
// wherever they go and whichever form they open next, each under the person it
// was typed for; what was only filled in is not theirs to lose.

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
  /** A press that nobody can tell about, until a reading of the list later than this one. */
  readonly unheard: { readonly pressed: Pressed; readonly reading: number } | null;
}

/** What a press on the form asked for, and what it was to do by the list as it stood then. */
export interface Pressed {
  readonly email: string;
  readonly name: string | null;
  readonly insteadOf: LetInDraft["insteadOf"];
  readonly aim: Aim;
}

export function draftOf(who: { readonly name: string | null; readonly email: string } | null, more: Partial<Pick<LetInDraft, "known" | "insteadOf">> = {}): LetInDraft {
  const filled = { name: who?.name ?? "", email: who?.email ?? "" };
  return { ...filled, filled, known: null, insteadOf: null, sending: false, said: null, unheard: null, ...more };
}

/** Something here is the person's to come back to. */
export function waits(draft: LetInDraft): boolean {
  return draft.sending || draft.said !== null || draft.name !== draft.filled.name || draft.email !== draft.filled.email;
}

/** The form that is open for an event, and those put aside with somebody's words in them. */
export interface LetInForms {
  readonly open: LetInDraft | null;
  readonly aside: readonly LetInDraft[];
}

/** A form that is for nobody the page knows. */
export const ANYBODY = "anybody";

/** Whom a form is for: the row it puts right, the record it is filled in from, or anybody else. */
export function formFor({ insteadOf, known }: Pick<LetInDraft, "insteadOf" | "known">): string {
  return insteadOf?.id ?? known?.email ?? ANYBODY;
}

/** Opens this form, or the one put aside for the same person. The one before it is put aside where it holds words. */
export function opening(forms: LetInForms | null, next: LetInDraft): LetInForms {
  const { open, aside } = forms ?? { open: null, aside: [] };
  const kept = open !== null && waits(open) ? [open, ...aside] : aside;
  return { open: kept.find((one) => formFor(one) === formFor(next)) ?? next, aside: kept.filter((one) => formFor(one) !== formFor(next)) };
}

/** The open form as `next` has it, closed when that is null. Those put aside stay. */
export function changing(forms: LetInForms | null, next: (open: LetInDraft) => LetInDraft | null): LetInForms | null {
  if (forms === null) return null;
  const open = forms.open === null ? null : next(forms.open);
  return open === null && forms.aside.length === 0 ? null : { ...forms, open };
}

/** Without those put aside for whom nobody can open a form any more: they are let in, have come, or are gone. */
export function stillFor(forms: LetInForms | null, offered: ReadonlySet<string>): LetInForms | null {
  if (forms === null || forms.aside.every((one) => offered.has(formFor(one)))) return forms;
  return changing({ ...forms, aside: forms.aside.filter((one) => offered.has(formFor(one))) }, (open) => open);
}

export const letInDrafts = unsentWords<LetInForms>(
  ({ open, aside }) => (aside.length > 0 || (open !== null && waits(open)) ? 1 : 0),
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

/** What a press on the form does, by the list as this page knows it. */
export interface Aim {
  /** Who has this address on the list already. */
  readonly there: EventParticipant | null;
  readonly does: "lets in" | "puts right" | "puts the name right";
  readonly renames: boolean;
  /** Another name was given for somebody who has come: the one they have stays. */
  readonly keepsName: boolean;
  /** Their letter goes with it, where any can go from here. */
  readonly tells: boolean;
}

export function aimOf(draft: LetInDraft, participants: readonly EventParticipant[]): Aim {
  const email = addressTyped(draft.email), name = nameTyped(draft.name);
  const there = participants.find((who) => who.removedAt === null && who.email === email) ?? null;
  const does = draft.insteadOf === null ? "lets in" : "puts right";
  if (there === null) return { there, does, renames: false, keepsName: false, tells: true };
  const itself = there.id === draft.insteadOf?.id;
  // The name that stood in the form is nobody's correction, and a box left empty takes no name away.
  const another = name !== there.name && (draft.insteadOf === null ? name !== null : name !== nameTyped(draft.filled.name));
  const renames = another && !there.takenUp;
  return {
    there, renames, keepsName: another && there.takenUp,
    does: renames && (itself || draft.insteadOf === null) ? "puts the name right" : does,
    tells: !renames && !itself && !there.takenUp && there.letter?.canSendAgain === true,
  };
}

/** Who stands on the list as this press asked for; null where it has not been done. */
export function doneBy({ email, name, insteadOf, aim }: Pressed, participants: readonly EventParticipant[]): EventParticipant | null {
  const inside = participants.filter((one) => one.removedAt === null);
  const who = inside.find((one) => one.email === email);
  if (who === undefined || (aim.renames && who.name !== name)) return null;
  return insteadOf !== null && insteadOf.id !== who.id && inside.some((one) => one.id === insteadOf.id) ? null : who;
}
