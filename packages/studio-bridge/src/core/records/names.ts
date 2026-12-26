// ---------------------------------------------------------------------------
// Every name Studio keeps a record under, in one table. A new record of
// Studio's is one new line here, and nothing else in the package names one.
// ---------------------------------------------------------------------------

export interface RecordName {
  readonly name: string;
  /** The name itself, and any name under it: "market" and "market/<activity>". */
  readonly family: boolean;
  readonly area: "device" | "tab";
  /**
   * "plan": composed and sent. "marker": written by the bridge, never sent.
   * "device-only": kept on this device and never sent. "undo": this tab's own, emptied when ids or words change.
   */
  readonly use: "plan" | "marker" | "device-only" | "undo";
  /** Names pieces, seats or tables by id, in a text the bridge does not read. Ids are not renewed around such a record (contract 2). */
  readonly namesPieces: boolean;
  /** The standing line shown while the plan has such a record (5.3). */
  readonly line: string | null;
  /** Whether the two sides have agreed the name. One that is not agreed is known here and refused by the store. */
  readonly agreed: boolean;
}

const GUESTS = "Guest names stay on this device";
const EVENT = "Event details stay on this device";
const STALLS = "Stall lists stay on this device";
const SETUPS = "Activity set-ups stay on this device";
const LIGHTS = "Light scenes stay on this device";

const row = (
  name: string, use: RecordName["use"], line: string | null = null,
  more: Partial<Pick<RecordName, "family" | "area" | "namesPieces" | "agreed">> = {},
): RecordName => ({ name, use, line, family: false, area: "device", namesPieces: false, agreed: true, ...more });

export const RECORD_NAMES: readonly RecordName[] = [
  row("room", "plan"),
  row("groups", "plan"),
  row("count", "plan"),
  row("seed", "marker"),
  row("event", "device-only", EVENT),
  row("list", "device-only", GUESTS, { namesPieces: true }),
  row("cards", "device-only", GUESTS, { namesPieces: true }),
  row("setups", "device-only", SETUPS),
  row("market", "device-only", STALLS, { family: true, namesPieces: true }),
  row("undo/event", "undo", null, { area: "tab" }),
  row("undo/room", "undo", null, { area: "tab" }),
  row("trial", "undo", null, { area: "tab" }),
  row("visit", "undo", null, { area: "tab" }),
  // Studio's newest records on the device, under its own names. No interface has them yet.
  row("people", "device-only", GUESTS, { family: true, namesPieces: true, agreed: false }),
  row("request", "device-only", EVENT, { family: true, agreed: false }),
  row("printed", "device-only", null, { agreed: false }),
  row("meal", "device-only", null, { agreed: false }),
  row("scenes", "device-only", LIGHTS, { agreed: false }),
  row("scenes:working", "device-only", LIGHTS, { agreed: false }),
  row("lighting", "device-only", LIGHTS, { family: true, agreed: false }),
];

/** The row a record's name falls under, or null for a name nobody has placed. */
export function recordNamed(name: string): RecordName | null {
  return RECORD_NAMES.find((known) => known.name === name || (known.family && name.startsWith(`${known.name}/`))) ?? null;
}

/** Whether a record may name pieces by id. A name nobody has placed may: the bridge cannot say that it does not. */
export function namesPieces(name: string): boolean {
  return recordNamed(name)?.namesPieces ?? true;
}

/** Whether a change to the record is a change to what is sent. */
export function isSent(name: string): boolean {
  return recordNamed(name)?.use === "plan";
}

/** Whether it is a person's own work that no request ever carries. */
export function isDeviceOnly(name: string): boolean {
  return recordNamed(name)?.use === "device-only";
}

/** The standing lines for the records a plan has on this device, each once, in the table's order. */
export function standingLines(names: readonly string[]): readonly string[] {
  const kinds = new Set(names.map(recordNamed));
  return [...new Set(RECORD_NAMES.flatMap((known) => (kinds.has(known) && known.line !== null ? [known.line] : [])))];
}
