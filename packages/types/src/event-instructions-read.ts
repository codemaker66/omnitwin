import { z } from "zod";
import {
  emptyAccessibilityRequirements,
  emptyDietarySummary,
  emptyDoorSchedule,
} from "./event-requirements.js";
import { EventInstructionsSchema, emptyEventInstructions, type EventInstructions } from "./hallkeeper-instructions.js";

// ---------------------------------------------------------------------------
// Stored event details, read field by field (T-1016)
//
// What a layout holds under metadata.instructions was checked by the API when it
// was saved, and can stop reading as event details afterwards. Until T-993 a
// person's erasure took a name out of a text that was at its full length and put
// a longer word there, or took it out of the middle of somebody else's email
// address. It now puts right what it rewords, and does not mend details that
// already did not read. Read as one, the whole set is then no set at all: the
// Event details sheet opened empty and offered Save, and the save wrote over
// everything there was, the guests' allergies included.
//
// Read field by field, what reads is itself, and a field that does not is named
// and kept as it is stored. The sheet shows the first and names the second, and
// the API's merge keeps the second where the person put nothing in its place.
// Each is one of the places a save can collide over ("dietary.otherAllergies",
// "dayOfContact.email"), so both sides speak of it by one name: a list is one
// place, and so is a person whose name does not read, since nothing else of
// theirs can be put under another name.
// ---------------------------------------------------------------------------

/** One field that does not read: its place, and what is stored there. */
export interface UnreadInstruction {
  readonly at: string;
  readonly stored: unknown;
}

export interface ReadInstructions {
  /** What reads, with each field that does not left blank. */
  readonly instructions: EventInstructions;
  readonly unread: readonly UnreadInstruction[];
}

type Fields = Readonly<Record<string, unknown>>;

function isRecord(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The fields of a block, whatever its schema adds (a default, null, absent); null for any other value. */
function fieldsOf(schema: unknown): Readonly<Record<string, z.ZodType>> | null {
  let inside = schema;
  while (inside instanceof z.ZodDefault || inside instanceof z.ZodNullable || inside instanceof z.ZodOptional) inside = inside.unwrap();
  return inside instanceof z.ZodObject ? inside.shape as Readonly<Record<string, z.ZodType>> : null;
}

function readFields(fields: Readonly<Record<string, z.ZodType>>, held: Fields, path: readonly string[], unread: UnreadInstruction[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, schema] of Object.entries(fields)) {
    const stored = held[key];
    const read = schema.safeParse(stored);
    if (read.success) {
      if (read.data !== undefined) out[key] = read.data;
      continue;
    }
    const inside = fieldsOf(schema);
    if (inside !== null && isRecord(stored) && inside["name"]?.safeParse(stored["name"]).success !== false) {
      out[key] = readFields(inside, stored, [...path, key], unread);
      continue;
    }
    unread.push({ at: [...path, key].join("."), stored });
    const blank = schema.safeParse(undefined);
    if (blank.success && blank.data !== undefined) out[key] = blank.data;
  }
  return out;
}

/**
 * Stored event details as they read, and the fields that do not. A value that
 * is no set of fields at all (nothing stored, a piece of text, a list) is the
 * empty set, with nothing to name.
 */
export function readEventInstructions(value: unknown): ReadInstructions {
  const whole = EventInstructionsSchema.safeParse(value);
  if (whole.success) return { instructions: whole.data, unread: [] };
  if (!isRecord(value)) return { instructions: emptyEventInstructions(), unread: [] };
  const unread: UnreadInstruction[] = [];
  const read = readFields(EventInstructionsSchema.shape, value, [], unread);
  return { instructions: EventInstructionsSchema.parse(read), unread };
}

/** Each block that is null until it is added, with nothing in it. */
const BLANK_BLOCKS: Fields = {
  dayOfContact: { name: "", role: "", phone: "", email: "" },
  accessibility: emptyAccessibilityRequirements(),
  dietary: emptyDietarySummary(),
  doorSchedule: emptyDoorSchedule(),
};

function withStoredAt(copy: unknown, [key, ...rest]: readonly string[], stored: unknown, blank: unknown): unknown {
  if (key === undefined) return stored;
  const record = isRecord(copy) ? copy : isRecord(blank) ? blank : {};
  return { ...record, [key]: withStoredAt(record[key], rest, stored, BLANK_BLOCKS[key]) };
}

/** Event details with each unread field holding again what is stored there: the set as the layout holds it. */
export function instructionsAsStored(instructions: EventInstructions, unread: readonly UnreadInstruction[]): Fields {
  return unread.reduce<Fields>((copy, { at, stored }) => withStoredAt(copy, at.split("."), stored, null) as Fields, instructions);
}
