import { EventInstructionsSchema, readEventInstructions, type EventInstructions } from "@omnitwin/types";
import type { z } from "zod";
import { cutToCharacters } from "./cut-text.js";
import { isRecord } from "./guest-plan-notes.js";

// ---------------------------------------------------------------------------
// A layout's stored event details, for the readers that take them as one set
// (T-1016): the setup sheet, the snapshot a submission freezes with its hash,
// and the evidence a phase's freeze keeps.
//
// One stored field may no longer read as event details: until T-993 a person's
// erasure could leave the middle of an address out, or a text a letter past its
// limit, and a save keeps such a field as it is stored. Each of those readers
// checks the whole set by its schema, so the one field took everything with it:
// the hallkeeper's page did not open, the layout could not be sent for review or
// frozen for a phase, and a submission's hash held none of its details.
//
// They are given a set that reads, and that leaves nothing out in silence
// where it can say so:
//
//   - a text past its limit is cut to it, and says that it is cut off. An allergy
//     note that is left out whole reads as "none recorded";
//   - a time that carries a UTC offset, which only a write from outside the API
//     leaves, is the same instant in UTC;
//   - whatever else does not read is blank, as the Event details sheet shows it
//     (readEventInstructions), and the rest is as it is stored.
//
// Nothing here is written back to the layout. A set that reads comes out as its
// schema reads it, which is what its readers took before, so no hash moves.
// ---------------------------------------------------------------------------

/** What ends a text that is cut, in a box of text: what happened, and who has the rest. */
const CUT_OFF = "\u2026 [cut off here, ask the planner]";
/** The same in a line of a few words. */
const CUT_OFF_IN_A_LINE = "\u2026";
/** The least limit of a box of text; the lines stop at 200 (hallkeeper-instructions.ts, protected-premises.ts). */
const BOX_OF_TEXT = 300;

const WITH_OFFSET = /[+-]\d{2}:\d{2}$/u;

function cutOff(text: string, most: number): string {
  const word = most < BOX_OF_TEXT ? CUT_OFF_IN_A_LINE : CUT_OFF;
  return `${cutToCharacters(text, most - word.length)}${word}`;
}

function inUtc(time: string): string {
  const at = WITH_OFFSET.test(time) ? new Date(time).getTime() : Number.NaN;
  return Number.isNaN(at) ? time : new Date(at).toISOString();
}

/** The value with the text at this path changed; the value as it is when no text is there. */
function withText(value: unknown, [at, ...rest]: readonly PropertyKey[], change: (text: string) => string): unknown {
  if (at === undefined) return typeof value === "string" ? change(value) : value;
  if (Array.isArray(value)) return value.map((item: unknown, index) => (index === at ? withText(item, rest, change) : item));
  return isRecord(value) && typeof at === "string" ? { ...value, [at]: withText(value[at], rest, change) } : value;
}

function madeToRead(stored: unknown, refusal: z.core.$ZodIssue): unknown {
  if (refusal.code === "too_big" && refusal.origin === "string") {
    const most = Number(refusal.maximum);
    return withText(stored, refusal.path, (text) => cutOff(text, most));
  }
  if (refusal.code === "invalid_format" && refusal.format === "datetime") return withText(stored, refusal.path, inUtc);
  return stored;
}

/** Stored event details as one set that reads. */
export function detailsToRead(stored: unknown): EventInstructions {
  const read = EventInstructionsSchema.safeParse(stored);
  return read.success ? read.data : readEventInstructions(read.error.issues.reduce(madeToRead, stored)).instructions;
}

/** A layout's metadata with event details that read. One that holds none stays without: an empty set would change its hash. */
export function withDetailsToRead(metadata: unknown): unknown {
  if (!isRecord(metadata) || metadata["instructions"] === undefined) return metadata;
  return { ...metadata, instructions: detailsToRead(metadata["instructions"]) };
}
