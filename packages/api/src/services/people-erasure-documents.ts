import {
  EventArchitectCandidateSchema, EventArchitectRequestSchema, EventArchitectRunSchema, EventInstructionsSchema, EventMissionEventPayloadSchema,
  HallkeeperSheetV2Schema, ProposalVersionPayloadSchema,
} from "@omnitwin/types";
import type { z } from "zod";
import { cutToCharacters } from "../lib/cut-text.js";
import { isRecord } from "../lib/guest-plan-notes.js";

// ---------------------------------------------------------------------------
// A stored document an erasure has reworded must still be one its reader can
// read (T-993).
//
// The word an erasure leaves can be longer than the name it stands for: a note
// of 4,000 characters that holds "Li Na" comes out at 4,001. A plain column is
// cut to its length as it is written (people-erasure.ts), but a document is
// read back whole by its schema, and one text too long makes all of it
// unreadable: a layout's Event details then open empty, and the next save
// drops the rest of them, another guest's allergy among it; an approved sheet
// or a proposal a client was sent cannot be opened at all, nor can the
// timeline and the replay of an event's mission, nor a comparison the Event
// Architect made, whose layouts can then be neither reviewed nor compiled.
//
// So a document that could be read before is put right where its own schema
// refuses it now: a text over its field's length is cut to it, at its end, and
// an address that is no longer one is left blank. The schema says which text
// and how long, so no length is written down here. A document that could not
// be read before is reworded and otherwise left: an erasure never fails on
// one, and mends nothing it did not do.
//
// Everything here is pure: people-erasure.ts reads the rows and writes them.
// ---------------------------------------------------------------------------

type Refusal = z.core.$ZodIssue;
/** Why a reader refuses the value; none when it reads it. */
type Reader = (value: unknown) => readonly Refusal[];

/** A text put right can uncover a rule that was not reached before it. */
const ROUNDS = 3;

function readerOf(schema: z.ZodType): Reader {
  return (value) => schema.safeParse(value).error?.issues ?? [];
}

/** The value with the text at this path changed; the value as it is when no text is there. */
function withText(value: unknown, path: readonly PropertyKey[], change: (text: string) => string): unknown {
  const [at, ...rest] = path;
  if (at === undefined) return typeof value === "string" ? change(value) : value;
  if (Array.isArray(value)) {
    const items: unknown[] = value;
    return items.map((item, index) => (index === at ? withText(item, rest, change) : item));
  }
  if (isRecord(value) && typeof at === "string" && Object.hasOwn(value, at)) return { ...value, [at]: withText(value[at], rest, change) };
  return value;
}

function putRight(document: unknown, refusal: Refusal): unknown {
  if (refusal.code === "too_big" && refusal.origin === "string") {
    const most = Number(refusal.maximum);
    return withText(document, refusal.path, (text) => cutToCharacters(text, most));
  }
  if (refusal.code === "invalid_format") return withText(document, refusal.path, () => "");
  return document;
}

/** `after`, the reworded document, put right where its reader refuses it, when the reader could read `before`. */
function readableAgain<T>(reader: Reader, before: unknown, after: T): T {
  if (after === before || reader(before).length > 0) return after;
  let document: unknown = after;
  for (let round = 0; round < ROUNDS; round += 1) {
    const refusals = reader(document);
    if (refusals.length === 0) break;
    document = refusals.reduce(putRight, document);
  }
  return document as T;
}

const readsEventDetails = readerOf(EventInstructionsSchema);
const readsProposalVersion = readerOf(ProposalVersionPayloadSchema);
const readsMissionEntry = readerOf(EventMissionEventPayloadSchema);
const readsComparisonRequest = readerOf(EventArchitectRequestSchema);
const readsComparison = readerOf(EventArchitectRunSchema);
const readsComparedLayout = readerOf(EventArchitectCandidateSchema);
const readsSheet: Reader = (payload) =>
  // A sheet frozen before it was approved has no stamp; its reader adds the empty one (layout-coordinate-space.ts).
  readerOf(HallkeeperSheetV2Schema)(isRecord(payload) && !Object.hasOwn(payload, "approval") ? { ...payload, approval: null } : payload);

/** A reworded document that carries a layout's Event details (its metadata, a
 *  saved revision, a sheet) with those still ones the planner can open. */
export function withReadableEventDetails<T>(before: T, after: T): T {
  if (!isRecord(before) || !isRecord(after)) return after;
  const instructions = readableAgain(readsEventDetails, before["instructions"], after["instructions"]);
  return instructions === after["instructions"] ? after : { ...after, instructions };
}

/** A reworded sheet that the hallkeeper can still open. */
export function readableSheet<T>(before: T, after: T): T {
  return readableAgain(readsSheet, before, after);
}

/** A reworded proposal version that its page can still show. */
export function readableProposalVersion<T>(before: T, after: T): T {
  return readableAgain(readsProposalVersion, before, after);
}

/** A reworded entry of a mission's timeline that the timeline and the replay can read. */
export function readableMissionEntry<T>(before: T, after: T): T {
  return readableAgain(readsMissionEntry, before, after);
}

/** A reworded request of an Event Architect comparison, with the brief it was given. */
export function readableComparisonRequest<T>(before: T, after: T): T {
  return readableAgain(readsComparisonRequest, before, after);
}

/** A reworded comparison that its page can show, its three layouts in it. */
export function readableComparison<T>(before: T, after: T): T {
  return readableAgain(readsComparison, before, after);
}

/** A reworded layout of a comparison, on a row of its own, that its review and a compile can read. */
export function readableComparedLayout<T>(before: T, after: T): T {
  return readableAgain(readsComparedLayout, before, after);
}
