import {
  EventInstructionsSchema,
  emptyAccessibilityRequirements,
  emptyDietarySummary,
  emptyDoorSchedule,
  instructionsAsStored,
  normalizeProtectedPremises,
  readEventInstructions,
  type EventInstructions,
  type UnreadInstruction,
} from "@omnitwin/types";

// ---------------------------------------------------------------------------
// Event details: a save changes only what its sheet changed (T-935)
//
// The Event details sheet reads a layout's instructions once, when it opens,
// and sends the whole set back when it saves. Two people with the sheet open,
// or a client's sheet filled in from their remembered allergy note, used to
// put their opening copy back over anything saved meanwhile, a colleague's
// allergy note included. A save now carries the copy its sheet opened with
// (the base) beside the edited copy, and the route merges them onto the
// instructions as stored when it writes, field by field:
//
//   - a field the sheet left as it opened keeps what is stored now;
//   - a field changed on the sheet and nowhere else takes the sheet's value;
//   - a field changed on the sheet and elsewhere, to different values, is a
//     collision: nothing is written, and the sheet is told where. A space more
//     or less makes no difference there (readsTheSame): two such values are
//     not two, and a text that only gained a space has not been changed. A line
//     break does: it is drawn wherever the text is read.
//
// Told, the person may choose their own over what is stored. The sheet then
// sends the same save again with the collisions it was told of, and its value
// is written at each while the layout still holds what the person was told it
// holds. A collision they were not told of refuses the save again. The base
// stays the copy the sheet opened with, so a field the person did not change,
// or has put back since, is never taken as theirs.
//
// Objects are merged key by key, so two people may change different dietary
// counts, or the contact's phone and email, or each add the same block and
// fill in different parts of it. A list (phase deadlines, doors), a piece of
// text, a number and a block removed whole are each one value. The Martyn's
// Law record is not: it is absent when nothing in it is filled in, so removing
// it empties each of its parts, and a part somebody added meanwhile stays. A
// person (the day-of contact, the duty lead) is one value where the two copies
// name different people: neither's details are put under the other's name. All
// three copies are compared as the sheet holds them: parsed with their
// defaults, the Martyn's Law record normalised, so a key that an older record
// lacks is never taken for a change.
//
// A stored field that no longer reads as event details (a person's erasure left
// some until T-993, event-instructions-read.ts) is kept as it is stored: every
// sheet has it blank, so a save that leaves it alone changes nothing there, and
// one that puts something in its place is a collision like any other. A sheet
// that told the person which field it is sends that collision with the save
// (T-1016). One such field used to make the whole stored set read as empty, and
// any save wrote over all of it.
// ---------------------------------------------------------------------------

/** One value changed on the sheet and elsewhere, differently. */
export interface InstructionsCollision {
  /** Its place in the instructions, "dietary.otherAllergies". */
  readonly at: string;
  /** What the layout holds there; absent when it holds nothing. */
  readonly stored?: unknown;
}

export type InstructionsMerge =
  | {
    readonly kind: "merged";
    /** The merged set as it reads, a stored field that does not left blank. */
    readonly instructions: EventInstructions;
    /** The set to store: the same, with each such field as it is stored. */
    readonly stored: Readonly<Record<string, unknown>>;
  }
  | {
    readonly kind: "conflict";
    /** The fields of the instructions (the sheet's sections) where the save collided, in the schema's order. */
    readonly sections: readonly string[];
    /** Every collision, those the person was told of before included. The same save sent again with them as
     *  `toReplace` puts the sheet's own values there, and still keeps every other change made elsewhere. */
    readonly collisions: readonly InstructionsCollision[];
  };

/** The answer to a save whose sheet sent no base: an open page from before the base existed. Nothing is written. */
export const INSTRUCTIONS_BASE_REQUIRED_BODY = {
  error: "This page is out of date, so these event details were not saved. Copy anything you typed, then reload the page and save again.",
  code: "INSTRUCTIONS_BASE_REQUIRED",
} as const;

/**
 * How long after reaching the API a merged save may still write. The sheet
 * waits fifteen seconds for an answer, and a sheet that has given up is told
 * nothing: a save that wrote later would put back words the person may since
 * have taken out, with the sheet saying nothing is unsaved. So it writes within
 * this or not at all, which the sheet counts on before it takes a reading of the
 * layout as proof that a save it gave up on is not there (T-935).
 */
export const INSTRUCTIONS_WRITE_WITHIN_MS = 10_000;

/** The answer to a merged save that could not be written within INSTRUCTIONS_WRITE_WITHIN_MS. Nothing is written. */
export const INSTRUCTIONS_SAVE_TOO_LATE_BODY = {
  error: "The server was too slow to save these event details, so nothing was saved. Save again.",
  code: "INSTRUCTIONS_SAVE_TOO_LATE",
} as const;

/** The answer to a save that collided with a change made elsewhere. Nothing is written. */
export function instructionsChangedBody(merge: Extract<InstructionsMerge, { kind: "conflict" }>): {
  readonly error: string;
  readonly code: "INSTRUCTIONS_CHANGED";
  readonly details: { readonly sections: readonly string[]; readonly collisions: readonly InstructionsCollision[] };
} {
  return {
    error: "These event details were changed elsewhere after they were opened, in a part this save changes too. Nothing was saved.",
    code: "INSTRUCTIONS_CHANGED",
    details: { sections: merge.sections, collisions: merge.collisions },
  };
}

/**
 * Stored instructions as the sheet would hold them on opening: read with
 * their defaults, the Martyn's Law record normalised, and a field that does not
 * read left blank (`unreadIn` names those). None stored, or a value that is no
 * set of fields at all, is the empty set, which is what the sheet opens with
 * then.
 */
export function settledInstructions(value: unknown): EventInstructions {
  return settle(readEventInstructions(value).instructions);
}

/** The stored fields that do not read as event details, each with what is stored there. */
export function unreadIn(value: unknown): readonly UnreadInstruction[] {
  return readEventInstructions(value).unread;
}

/**
 * Merges a sheet's save onto the instructions as stored now. `toReplace` is
 * the collisions a refusal told the person of, when they chose their own over
 * them; `unread` the stored fields that `current` has blank because they do not
 * read. See the note at the top.
 */
export function mergeInstructions(
  base: EventInstructions, mine: EventInstructions, current: EventInstructions,
  toReplace: readonly InstructionsCollision[] = [], unread: readonly UnreadInstruction[] = [],
): InstructionsMerge {
  const collisions: InstructionsCollision[] = [];
  const [opened, sent, held] = [settle(base), settle(mine), settle(current)];
  // Blank on the sheet as it opened and blank still: left alone, whatever else of its section changed, a contact's name included.
  const left = unread.filter(({ at }) => leftBlank(at.split("."), opened, sent, held));
  const merged = mergeValue(
    plain(instructionsAsStored(opened, left)), plain(instructionsAsStored(sent, left)), plain(instructionsAsStored(held, unread)), [], collisions,
  );
  const told = collisions.every(({ at, stored }) => toReplace.some((one) => one.at === at && readsTheSame(one.stored, stored)));
  if (told) return { kind: "merged", ...keptAsStored(merged, unread) };
  const collided = new Set(collisions.map(({ at }) => at.split(".")[0]));
  return { kind: "conflict", sections: Object.keys(EventInstructionsSchema.shape).filter((section) => collided.has(section)), collisions };
}

/** Whether both of the sheet's copies have the section a field is in, and the field in both as `blank` has it. */
function leftBlank(path: readonly string[], opened: unknown, sent: unknown, blank: unknown): boolean {
  const [key, ...rest] = path;
  if (key === undefined) return sameValue(opened, blank) && sameValue(sent, blank);
  return isRecord(opened) && isRecord(sent) && isRecord(blank) && leftBlank(rest, opened[key], sent[key], blank[key]);
}

/** The merged set. Nothing in it may fail to read but what is stored so already: anything else throws, as a value nobody checked. */
function keptAsStored(merged: unknown, unread: readonly UnreadInstruction[]): Omit<Extract<InstructionsMerge, { kind: "merged" }>, "kind"> {
  const read = readEventInstructions(merged);
  if (!read.unread.every(({ at, stored }) => unread.some((one) => one.at === at && sameValue(one.stored, stored)))) EventInstructionsSchema.parse(merged);
  const instructions = settle(read.instructions);
  return { instructions, stored: instructionsAsStored(instructions, read.unread) };
}

function settle(instructions: EventInstructions): EventInstructions {
  return { ...instructions, protectedPremises: normalizeProtectedPremises(instructions.protectedPremises) };
}

/** As JSON holds it: an absent key and a key holding undefined are the same. */
function plain(value: Readonly<Record<string, unknown>>): unknown {
  return JSON.parse(JSON.stringify(value)) as unknown;
}

type Fields = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** A record to merge inside. Only the Martyn's Law record and its parts are ever absent, when nothing in them is filled in. */
function isBlock(value: unknown): value is Fields | undefined {
  return value === undefined || isRecord(value);
}

/** Each block that is null until it is added, as the sheet first adds it: what a block two people both added is merged from. */
const AS_FIRST_ADDED: Fields = {
  dayOfContact: { name: "", role: "", phone: "", email: "" },
  accessibility: emptyAccessibilityRequirements(),
  dietary: emptyDietarySummary(),
  doorSchedule: emptyDoorSchedule(),
};

/** Equal as JSON values, whatever the order of an object's keys. */
function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && sameValue(a[key], b[key]));
}

/** A piece of text as it reads: the words on each of its lines, whatever spaces stand between and around them, from the first line with any to the last. */
const asItReads = (text: string): string => text.normalize("NFC").split(/\r\n|\r|\n/u)
  .map((line) => line.split(/\s+/u).filter((word) => word !== "").join(" ")).join("\n").replace(/^\n+|\n+$/gu, "");

/** Whether two values read the same: equal, but for the spaces in a piece of text and the empty lines around it. */
function readsTheSame(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a === "string" && typeof b === "string") return asItReads(a) === asItReads(b);
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => readsTheSame(item, b[i]));
  if (!isRecord(a) || !isRecord(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every((key) => Object.hasOwn(b, key) && readsTheSame(a[key], b[key]));
}

/** The three copies merged, with the sheet's own value at each collision. */
function mergeValue(base: unknown, mine: unknown, current: unknown, path: readonly string[], collisions: InstructionsCollision[]): unknown {
  if (sameValue(mine, base)) return current;
  if (sameValue(current, base) || sameValue(current, mine)) return mine;
  const was = base === null && isRecord(mine) && isRecord(current) ? AS_FIRST_ADDED[path[0] ?? ""] : base;
  // Only a person's record has a name.
  if (isBlock(was) && isBlock(mine) && isBlock(current) && readsTheSame(mine?.["name"], current?.["name"])) {
    const out: Record<string, unknown> = {};
    for (const key of new Set([was, mine, current].flatMap((copy) => Object.keys(copy ?? {})))) {
      const value = mergeValue(was?.[key], mine?.[key], current?.[key], [...path, key], collisions);
      if (value !== undefined) out[key] = value;
    }
    return out;
  }
  // One value from here on, and only here compared as it reads: of a whole section, or the whole sheet, a space in one field
  // would decide for every other. A section with nothing in it reads as no section.
  const asRead = (value: unknown): unknown => value === null && path.length === 1 ? AS_FIRST_ADDED[path[0] ?? ""] ?? null : value;
  if (readsTheSame(asRead(current), asRead(base)) || readsTheSame(asRead(current), asRead(mine))) return mine;
  if (readsTheSame(asRead(mine), asRead(base))) return current;
  collisions.push({ at: path.join("."), stored: current });
  return mine;
}
