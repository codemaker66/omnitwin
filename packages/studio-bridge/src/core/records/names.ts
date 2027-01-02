// ---------------------------------------------------------------------------
// Every name Studio keeps a record under, in one table. A new record of
// Studio's is one new line here, and nothing else in the package names one.
// ---------------------------------------------------------------------------

export interface RecordName {
  readonly name: string;
  /** The name itself, and any name under it: "market" and "market/<activity>". */
  readonly family: boolean;
  /** "inside": no record, but a part of one that stays when the rest of it is sent. Studio has no such name. */
  readonly area: "device" | "tab" | "inside";
  /**
   * "plan": composed and sent. "marker": written by the bridge, never sent.
   * "device-only": kept on this device and never sent. "undo": this tab's own, emptied when ids or words change.
   * "stay": this tab's own as well, and about no piece and nobody: it is there still when another version has come in.
   */
  readonly use: "plan" | "marker" | "device-only" | "undo" | "stay";
  /** Names pieces, seats or tables by id, in a text the bridge does not read. Ids are not renewed around such a record (contract 2). */
  readonly namesPieces: boolean;
  /** Holds what was asked for and taken off the floor, whole. It stays with the plan it was asked of, and a new plan made of the room does without it. */
  readonly offTheFloor: boolean;
  /** The standing line shown while the plan has such a record (5.3). */
  readonly line: string | null;
  /** The tool that writes it says where it is kept for as long as it is in the hand. The plan's own line does without it then, and the send form names it as well. */
  readonly toolSays: boolean;
  /** Written by somebody who can only look at the plan too: a ticket to another page of Studio's, good for minutes, or what they draw for themselves. */
  readonly looking: boolean;
}

const GUESTS = "Guest names stay on this device";
// What stays when the names themselves are kept with the plan.
const LISTS = "Guest lists stay on this device";
const TABLES = "Names of tables stay on this device";
const APART = "Notes of who sits apart stay on this device";
const EVENT = "Event details stay on this device";
const EVENT_NOTES = "Event notes stay on this device";
// The field is called "Questions for the venue". Whoever wrote one there and sends the plan would believe that they asked.
const QUESTIONS = "Questions for the venue stay on this device";
const STALLS = "Stall lists stay on this device";
const SETUPS = "Activity set-ups stay on this device";
const LIGHTS = "Light scenes stay on this device";
const DRAWINGS = "Drawings on the floor stay on this device";

const row = (
  name: string, use: RecordName["use"], line: string | null = null,
  more: Partial<Pick<RecordName, "family" | "area" | "namesPieces" | "offTheFloor" | "toolSays" | "looking">> = {},
): RecordName => ({ name, use, line, family: false, area: "device", namesPieces: false, offTheFloor: false, toolSays: false, looking: false, ...more });

export const RECORD_NAMES: readonly RecordName[] = [
  row("room", "plan"),
  row("groups", "plan"),
  row("count", "plan"),
  row("seed", "marker"),
  // Said of it only to a reader who is not given the plan's own event. To everybody else it goes with the plan, and its notes do not (event.ts).
  row("event", "plan", EVENT),
  row("event/questions", "device-only", QUESTIONS, { area: "inside" }),
  row("event/notes", "device-only", EVENT_NOTES, { area: "inside" }),
  row("guests/list", "device-only", LISTS, { area: "inside" }),
  row("guests/tables", "device-only", TABLES, { area: "inside" }),
  row("guests/apart", "device-only", APART, { area: "inside" }),
  // They sit at tables of this room by their ids, wherever they are kept: no line speaks of it, and a new plan would be without them.
  row("guests/seated", "device-only", null, { area: "inside", namesPieces: true }),
  row("list", "device-only", GUESTS, { namesPieces: true }),
  row("cards", "device-only", GUESTS, { namesPieces: true }),
  row("setups", "device-only", SETUPS),
  row("market", "device-only", STALLS, { family: true, namesPieces: true }),
  row("undo/event", "undo", null, { area: "tab" }),
  row("undo/room", "undo", null, { area: "tab" }),
  row("trial", "undo", null, { area: "tab", looking: true }),
  row("visit", "undo", null, { area: "tab", looking: true }),
  // What the venue's crew writes down of the kit that is brought in. Most plans that they open have been sent, and can only be looked at.
  row("crew", "stay", null, { area: "tab", looking: true }),
  row("people", "device-only", GUESTS, { family: true, namesPieces: true }),
  // Every guided layout writes it: how the room was asked for, and what that took off the floor, whole and by its id. Nobody
  // would look for it on another device, so no line speaks of it.
  row("request", "device-only", null, { family: true, namesPieces: true, offTheFloor: true }),
  row("printed", "device-only"),
  row("meal", "device-only"),
  row("scenes", "device-only", LIGHTS),
  row("scenes:working", "device-only", LIGHTS),
  row("lighting", "device-only", LIGHTS, { family: true }),
  row("marks", "device-only", DRAWINGS, { toolSays: true, looking: true }),
];

/** The two that say who sits where, and who has no seat yet. */
export const GUEST_RECORDS = ["cards", "people"] as const;
const [CARDS, PEOPLE] = GUEST_RECORDS;
export const holdsGuests = (name: string): boolean => name === CARDS || name === PEOPLE;

/** The row a record's name falls under, or null for a name nobody has placed. */
export function recordNamed(name: string): RecordName | null {
  return RECORD_NAMES.find((known) => known.name === name || (known.family && name.startsWith(`${known.name}/`))) ?? null;
}

/** Whether a record may name pieces by id. A name nobody has placed may: the bridge cannot say that it does not. */
export function namesPieces(name: string): boolean {
  return recordNamed(name)?.namesPieces ?? true;
}

/** Whether it says who or what has a place in the room, and would be left behind by a new plan with ids of its own. */
export function placesSomebody(name: string): boolean {
  return namesPieces(name) && recordNamed(name)?.offTheFloor !== true;
}

/** Whether a change to the record is a change to what is sent. */
export function isSent(name: string): boolean {
  return recordNamed(name)?.use === "plan";
}

/** Whether it is a person's own work that no request ever carries. */
export function isDeviceOnly(name: string): boolean {
  return recordNamed(name)?.use === "device-only";
}

/** Whether it says that something of the event stays here: the record itself is Studio's `event`, which is sent. */
export const isOfTheEvent = (name: string): boolean => name === "event" || name.startsWith("event/");

/** Whether a tab keeps it whatever version of the plan is in it. */
export const outlivesAVersion = (name: string): boolean => recordNamed(name)?.use === "stay";

/** The standing lines for the records a plan has on this device, each once, in the table's order. Before a send, what its own tool says is among them. */
export function standingLines(names: readonly string[], beforeASend = false): readonly string[] {
  const kinds = new Set(names.map(recordNamed));
  return [...new Set(RECORD_NAMES.flatMap((known) => (kinds.has(known) && known.line !== null && (beforeASend || !known.toolSays) ? [known.line] : [])))];
}
