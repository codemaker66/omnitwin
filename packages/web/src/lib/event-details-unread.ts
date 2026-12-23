import { instructionsAsStored, type EventInstructions, type UnreadInstruction } from "@omnitwin/types";
import type { InstructionsCollision } from "./event-details-conflict.js";
import { AS_FIRST_ADDED, fieldLabel, isRecord, readsTheSameAt, sameValue } from "./event-details-saved-values.js";

// ---------------------------------------------------------------------------
// Fields of a layout's event details that can't be shown (T-1016)
//
// A stored field can stop reading as event details after it was saved
// (packages/types event-instructions-read): until T-993 a person's erasure made
// a text at its full length longer still, or took a name out of the middle of an
// email address, and it mends none that it finds so. The sheet shows every other
// field, leaves that one blank, and names it. Left blank, it stays on the layout
// as it is stored. Where the person puts something in its place, having been
// told, the save says so to the API, which would otherwise refuse it: it carries
// what the sheet was told is stored there, so the API writes over that and
// nothing else.
// ---------------------------------------------------------------------------

/** What saving the sheet as it stands does to a field that can't be shown. */
export type UnreadOutcome = "kept" | "replaced" | "removed";

/** `opened` is the copy the sheet stands on, with the field blank; `draft` what the sheet would send. */
export function unreadOutcome({ at }: UnreadInstruction, opened: EventInstructions, draft: EventInstructions): UnreadOutcome {
  const path = at.split(".");
  let was: unknown = opened;
  let now: unknown = draft;
  for (const [depth, key] of path.entries()) {
    was = isRecord(was) ? was[key] : undefined;
    now = isRecord(now) ? now[key] : undefined;
    // As the API merges: a section with nothing in it is no section, and one of Martyn's Law's parts taken off keeps what was not shown.
    if (readsTheSameAt(path.slice(0, depth + 1), was, now) || now === undefined) return "kept";
    if (now === null) return "removed";
    if (was === null) was = AS_FIRST_ADDED[key];
  }
  return "replaced";
}

/** Said in the field's section: which field it is, and what saving does to what is stored there. */
export function unreadWords(one: UnreadInstruction, outcome: UnreadOutcome): string {
  const label = fieldLabel(one.at);
  const what = label === undefined ? "part of what is saved here" : label === null ? "what is saved here" : `what is saved under ${label}`;
  if (outcome === "kept") return `${what.charAt(0).toUpperCase()}${what.slice(1)} can't be shown. It stays saved as it is, unless you put something in its place.`;
  return outcome === "replaced" ? `Saving replaces ${what}, which can't be shown.` : `Saving also removes ${what}, which can't be shown.`;
}

/**
 * What a save of `draft` tells the API it knowingly writes over: each field that
 * can't be shown and does not stay, and the sections it is in, as this sheet was
 * told they are stored. The API compares each with the layout, and refuses the
 * save where that has changed since.
 */
export function unreadToReplace(unread: readonly UnreadInstruction[], opened: EventInstructions, draft: EventInstructions): readonly InstructionsCollision[] {
  const written = unread.filter((one) => unreadOutcome(one, opened, draft) !== "kept");
  if (written.length === 0) return [];
  const asStored: unknown = instructionsAsStored(opened, unread);
  const places = new Set(written.flatMap(({ at }) => at.split(".").map((_key, depth, path) => path.slice(0, depth + 1).join("."))));
  return [...places].map((at) => ({ at, stored: valueAt(asStored, at) }));
}

/**
 * Whether a reading of the layout tells nothing of what was sent: a field that
 * save changed does not read there, and is not one this sheet already knew of
 * (`known`), standing as it stood.
 */
export function hidesWhatWasSent(unread: readonly UnreadInstruction[], known: readonly UnreadInstruction[], opened: EventInstructions, sent: EventInstructions): boolean {
  return unread.some((one) => unreadOutcome(one, opened, sent) !== "kept" && !known.some(({ at, stored }) => at === one.at && sameValue(stored, one.stored)));
}

function valueAt(copy: unknown, at: string): unknown {
  return at.split(".").reduce<unknown>((held, key) => isRecord(held) ? held[key] : undefined, copy);
}
