import type { Note, NoteLinkKind } from "@omnitwin/types";
import type { NoteThing } from "../../../api/notes.js";
import { venueMoment, venueYear } from "../enquiries/enquiry-desk-format.js";

// ---------------------------------------------------------------------------
// A note that was kept, in words (T-1103): what it is, when it was written
// down, and what else it is on.
// ---------------------------------------------------------------------------

const KINDS: Readonly<Record<string, string>> = { call: "Call", email: "Email", meeting: "Meeting", proposal: "Proposal" };

/** What it is: "They rang us", "We rang them", "Note". */
export function noteKindWords(kind: string, direction: "in" | "out" | null): string {
  if (kind === "call" && direction !== null) return direction === "in" ? "They rang us" : "We rang them";
  return KINDS[kind] ?? "Note";
}

/** "Fri 12 Jun 2026, 14:05" on the venue's clock. Notes go back years, so the year is always said. */
export function noteWhen(at: string): string {
  return venueMoment(at)?.replace(",", ` ${String(venueYear(Date.parse(at)))},`) ?? at;
}

const CALLED: Readonly<Record<NoteLinkKind, string>> = {
  contact: "", organisation: "", enquiry: "the enquiry from ", deal: "the deal ", event: "the event ", booking: "the booking ",
};

const namesOf = (links: Note["links"]): readonly string[] => links.flatMap((link) => link.name === null ? [] : [`${CALLED[link.kind]}${link.name}`]);

/** What else it is on than what is open: "On the deal Murray wedding"; null for nothing. */
export function alsoOn(note: Pick<Note, "links">, thing: NoteThing): string | null {
  const others = namesOf(note.links.filter((link) => link.kind !== thing.kind || link.id !== thing.id));
  return others.length === 0 ? null : `On ${others.join(" and ")}`;
}

/** All that it is on: "Elaine Murray and the deal Murray wedding". */
export function notePlace(note: Pick<Note, "links">): string {
  const on = namesOf(note.links);
  return on.length === 0 ? "the record" : on.join(" and ");
}
