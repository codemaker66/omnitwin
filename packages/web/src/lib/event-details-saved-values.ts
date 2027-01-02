import {
  EventInstructionsSchema,
  PHASE_METADATA,
  PROTECTION_PROCEDURES,
  PROTECTION_PROCEDURE_COPY,
  emptyAccessibilityRequirements,
  emptyDietarySummary,
  emptyDoorSchedule,
  formatBriefingTime,
  type AccessibilityRequirements,
  type DietarySummary,
  type DoorScheduleEntry,
  type EventInstructions,
  type PhaseDeadline,
} from "@omnitwin/types";
import { asOpened, type InstructionsCollision } from "./event-details-conflict.js";
import { cutToLength } from "./whole-characters.js";

// ---------------------------------------------------------------------------
// The values a refused Event details save met (T-935)
//
// A save that collides with a change made elsewhere is refused, and the
// refusal carries each collided value as the layout holds it now. Here they are put
// in the sheet's own words, for the person choosing between theirs and those;
// and put into the sheet, for the person who chooses those.
//
// Put into the sheet, a saved value goes into two copies: the draft, and the
// copy the sheet opened with, which every save is merged from. The two then
// agree there, so the next save changes nothing in that field, whatever the
// layout holds by then, and cannot collide over it again. The rest of what the
// person typed still differs from the opening copy, and is still theirs to save.
// ---------------------------------------------------------------------------

export type SectionKey = keyof EventInstructions;

/** Each section by the title the sheet gives it. */
export const SECTION_TITLES: Readonly<Record<SectionKey, string>> = {
  specialInstructions: "Special instructions",
  dayOfContact: "Day-of contact",
  accessNotes: "Access & load-in notes",
  phaseDeadlines: "Phase deadlines",
  accessibility: "Accessibility",
  dietary: "Dietary",
  doorSchedule: "Door schedule",
  protectedPremises: "Martyn's Law readiness",
};

// ---------------------------------------------------------------------------
// Saved values in words
// ---------------------------------------------------------------------------

/** One place in the sheet that a save can collide over. */
interface Field {
  readonly section: SectionKey;
  /** The field's own label in its section, as the sheet writes it; null where the section is the field. */
  readonly label: string | null;
  /** What a copy holds there, a line for each part, its times by the venue's clock; empty where it holds nothing. */
  readonly words: (copy: EventInstructions, timeZone: string) => string;
  /** What one choice covers, where that is more than a single answer. */
  readonly whole?: "list" | "contact" | "entry" | "section";
}

const lines = (parts: readonly (string | null | undefined)[]): string => parts.filter((part) => filled(part)).join("\n");
const listed = (parts: readonly (string | null | undefined)[]): string => parts.filter((part) => filled(part)).join(", ");
const yesOrNo = (value: boolean | undefined): string => value === undefined ? "" : value ? "Yes" : "No";
const count = (value: number | undefined): string => value === undefined ? "" : String(value);
const inBrackets = (note: string): string => filled(note) ? ` (${note.trim()})` : "";

function filled(text: string | null | undefined): text is string {
  return text !== null && text !== undefined && text.trim() !== "";
}

/** A time as the sheet's own time fields show it, by the venue's clock: "Sat 12 Dec, 16:30". */
function time(iso: string | undefined, timeZone: string): string {
  return iso === undefined ? "" : formatBriefingTime(iso, timeZone) ?? "no time yet";
}

const deadlineWords = ({ phase, deadline, reason }: PhaseDeadline, timeZone: string): string =>
  `${PHASE_METADATA[phase].label}: ${time(deadline, timeZone)}${inBrackets(reason)}`;

function doorWords({ label, events }: DoorScheduleEntry, timeZone: string): string {
  const times = events.map(({ kind, at, note }) => `${kind === "open" ? "opens" : "locks"} ${time(at, timeZone)}${inBrackets(note)}`);
  return `${filled(label) ? label : "No label yet"}: ${times.length === 0 ? "no times" : times.join("; ")}`;
}

const ACCESSIBILITY: readonly { readonly key: keyof AccessibilityRequirements; readonly label: string; readonly words: (held: AccessibilityRequirements | null) => string }[] = [
  { key: "hearingLoopRequired", label: "Hearing loop required", words: (held) => yesOrNo(held?.hearingLoopRequired) },
  { key: "hearingLoopZone", label: "Zone the loop should cover", words: (held) => held?.hearingLoopZone ?? "" },
  { key: "signLanguageInterpreter", label: "Sign-language interpreter", words: (held) => yesOrNo(held?.signLanguageInterpreter) },
  { key: "stepFreeRouteRequired", label: "Step-free access required", words: (held) => yesOrNo(held?.stepFreeRouteRequired) },
  { key: "wheelchairSpaces", label: "Wheelchair spaces", words: (held) => count(held?.wheelchairSpaces) },
  { key: "largePrintProgrammes", label: "Large-print programmes", words: (held) => count(held?.largePrintProgrammes) },
  { key: "notes", label: "Notes", words: (held) => held?.notes ?? "" },
];

const DIETARY: readonly { readonly key: keyof DietarySummary; readonly label: string }[] = [
  { key: "vegetarian", label: "Vegetarian" },
  { key: "vegan", label: "Vegan" },
  { key: "glutenFree", label: "Gluten-free" },
  { key: "nutFree", label: "Nut-free" },
  { key: "halal", label: "Halal" },
  { key: "kosher", label: "Kosher" },
  { key: "otherAllergies", label: "Other allergies / notes" },
];

/** A part of a section shown whole, by its label; null for one not ticked, not counted or not filled in. */
const part = (label: string, words: string, held: string | number | boolean | null | undefined): string | null =>
  held === false || held === 0 || !filled(words) ? null : `${label}: ${words}`;

/** Every place a save can collide over, as the API names it, in the sheet's own order. */
const FIELDS: ReadonlyMap<string, Field> = new Map<string, Field>([
  ["specialInstructions", { section: "specialInstructions", label: null, words: (copy) => copy.specialInstructions }],
  ["dayOfContact", { section: "dayOfContact", label: null, whole: "contact", words: ({ dayOfContact: held }) => listed([held?.name, held?.role, held?.phone, held?.email]) }],
  ["dayOfContact.name", { section: "dayOfContact", label: "Name", words: (copy) => copy.dayOfContact?.name ?? "" }],
  ["dayOfContact.role", { section: "dayOfContact", label: "Role", words: (copy) => copy.dayOfContact?.role ?? "" }],
  ["dayOfContact.phone", { section: "dayOfContact", label: "Phone", words: (copy) => copy.dayOfContact?.phone ?? "" }],
  ["dayOfContact.email", { section: "dayOfContact", label: "Email", words: (copy) => copy.dayOfContact?.email ?? "" }],
  ["accessNotes", { section: "accessNotes", label: null, words: (copy) => copy.accessNotes }],
  ["phaseDeadlines", { section: "phaseDeadlines", label: null, whole: "list", words: (copy, timeZone) => lines(copy.phaseDeadlines.map((one) => deadlineWords(one, timeZone))) }],
  ["accessibility", {
    section: "accessibility", label: null, whole: "section",
    words: (copy) => lines(ACCESSIBILITY.map(({ key, label, words }) => part(label, words(copy.accessibility), copy.accessibility?.[key]))),
  }],
  ...ACCESSIBILITY.map(({ key, label, words }): [string, Field] => [`accessibility.${key}`, { section: "accessibility", label, words: (copy) => words(copy.accessibility) }]),
  ["dietary", {
    section: "dietary", label: null, whole: "section",
    words: (copy) => lines(DIETARY.map(({ key, label }) => part(label, String(copy.dietary?.[key] ?? ""), copy.dietary?.[key]))),
  }],
  ...DIETARY.map(({ key, label }): [string, Field] => [`dietary.${key}`, { section: "dietary", label, words: (copy) => String(copy.dietary?.[key] ?? "") }]),
  ...["doorSchedule", "doorSchedule.entries"].map((at): [string, Field] => [at, {
    section: "doorSchedule", label: null, whole: "list", words: (copy, timeZone) => lines((copy.doorSchedule?.entries ?? []).map((one) => doorWords(one, timeZone))),
  }]),
  ["protectedPremises.responsiblePerson", { section: "protectedPremises", label: "Responsible person", words: (copy) => copy.protectedPremises?.responsiblePerson ?? "" }],
  ["protectedPremises.dutyLead", {
    section: "protectedPremises", label: "Lead on duty", whole: "entry",
    words: (copy) => listed([copy.protectedPremises?.dutyLead?.name, copy.protectedPremises?.dutyLead?.role]),
  }],
  ["protectedPremises.dutyLead.name", { section: "protectedPremises", label: "Lead on duty", words: (copy) => copy.protectedPremises?.dutyLead?.name ?? "" }],
  ["protectedPremises.dutyLead.role", { section: "protectedPremises", label: "Their role", words: (copy) => copy.protectedPremises?.dutyLead?.role ?? "" }],
  ...PROTECTION_PROCEDURES.flatMap((procedure): [string, Field][] => {
    const { label } = PROTECTION_PROCEDURE_COPY[procedure];
    return [
      [`protectedPremises.procedures.${procedure}.briefed`, {
        section: "protectedPremises", label,
        words: (copy) => {
          const briefed = copy.protectedPremises?.procedures?.[procedure]?.briefed;
          return briefed === undefined ? "Not checked" : briefed ? "Briefed" : "Not briefed";
        },
      }],
      [`protectedPremises.procedures.${procedure}.note`, {
        section: "protectedPremises", label: `${label} note or document reference`,
        words: (copy) => copy.protectedPremises?.procedures?.[procedure]?.note ?? "",
      }],
    ];
  }),
  ["protectedPremises.briefingAt", { section: "protectedPremises", label: "Team briefing time", words: (copy, timeZone) => time(copy.protectedPremises?.briefingAt, timeZone) }],
  ["protectedPremises.doorSupervision.arranged", {
    section: "protectedPremises", label: "Door supervision",
    words: (copy) => {
      const arranged = copy.protectedPremises?.doorSupervision?.arranged;
      return arranged === undefined ? "Not set" : arranged ? "Arranged" : "Not arranged";
    },
  }],
  ["protectedPremises.doorSupervision.note", { section: "protectedPremises", label: "Door supervision note", words: (copy) => copy.protectedPremises?.doorSupervision?.note ?? "" }],
  ["protectedPremises.notes", { section: "protectedPremises", label: "Notes", words: (copy) => copy.protectedPremises?.notes ?? "" }],
]);
const ORDER: readonly string[] = [...FIELDS.keys()];

/** One collided value, as the notice shows it. */
export interface SavedField {
  readonly at: string;
  /** The section it is in; null for a place this page does not know. */
  readonly section: SectionKey | null;
  readonly title: string;
  readonly label: string | null;
  /** What is saved there now, or that nothing is, or that it cannot be shown. */
  readonly words: string;
  /** What the person has there, in the same words; empty where they have nothing, or it cannot be shown. */
  readonly mine: string;
  /** What choosing does there beyond the one field, or beyond replacing words with words; null when it does no more. */
  readonly note: string | null;
}

const NOW_EMPTY = "Now empty";
const NOT_SHOWN = "Saved, but it can't be shown here.";

function isSection(key: string): key is SectionKey {
  return Object.hasOwn(SECTION_TITLES, key);
}

function noteOn(field: Field, saved: string, mine: string): string | null {
  const empties = filled(saved) && !filled(mine);
  if (field.whole === undefined) return empties ? "Yours is empty, so replacing this clears it." : null;
  return empties
    ? `Yours is empty, so replacing this removes the whole ${field.whole}.`
    : `Either answer replaces the whole ${field.whole}. The two are not combined.`;
}

/**
 * The collided values in the sheet's words and order. `opened` is the copy the
 * sheet opened with, `refused` the one whose save was refused, `draft` the
 * sheet as it stands; `timeZone` is the venue's.
 */
export function savedFields(
  collisions: readonly InstructionsCollision[], opened: EventInstructions, refused: EventInstructions, draft: EventInstructions, timeZone: string,
): readonly SavedField[] {
  const place = ({ at }: InstructionsCollision): number => FIELDS.has(at) ? ORDER.indexOf(at) : ORDER.length;
  return [...collisions].sort((a, b) => place(a) - place(b)).map((collision) => {
    const { at } = collision;
    const field = FIELDS.get(at);
    const held = openedWithSaved([collision], opened, refused);
    const section = field?.section ?? at.split(".")[0] ?? "";
    const named = isSection(section) ? { section, title: SECTION_TITLES[section] } : { section: null, title: "Another part of this sheet" };
    if (field === undefined || held === null) return { at, ...named, label: field?.label ?? null, words: NOT_SHOWN, mine: "", note: null };
    const words = field.words(held, timeZone);
    const mine = field.words(draft, timeZone);
    return { at, ...named, label: field.label, words: filled(words) ? words : NOW_EMPTY, mine: filled(mine) ? mine : "", note: noteOn(field, words, mine) };
  });
}

/**
 * A place in the instructions as the sheet names it: "Day-of contact, Email" for ["dayOfContact", "email"], the
 * list's own title for a place inside one ("Door schedule" for ["doorSchedule", "entries", 0, "label"]). Null for a
 * place the sheet does not show.
 */
export function placeInWords(path: readonly (string | number)[]): string | null {
  const names: string[] = [];
  for (const step of path) {
    if (typeof step !== "string") break;
    names.push(step);
  }
  for (let length = names.length; length > 0; length -= 1) {
    const field = FIELDS.get(names.slice(0, length).join("."));
    if (field !== undefined) return field.label === null ? SECTION_TITLES[field.section] : `${SECTION_TITLES[field.section]}, ${field.label}`;
  }
  const section = names[0];
  return section !== undefined && isSection(section) ? SECTION_TITLES[section] : null;
}

/** A place's own label in its section, as the sheet writes it; null where the section is the field, undefined for a place the sheet does not show. */
export function fieldLabel(at: string): string | null | undefined {
  return FIELDS.get(at)?.label;
}

/** The titles of the sections some fields are in, each once. */
export function sectionTitlesOf(fields: readonly SavedField[]): readonly string[] {
  return [...new Set(fields.map(({ title }) => title))];
}

// A long value is cut to its first lines, but not for the sake of a word or two, nor to leave one on a line of its own.
const LONG_TEXT = 200;
const LONG_LINES = 4;
const SHORT_TEXT = 160;
const SHORT_LINES = 3;
const WORD_OR_TWO = /\n[^\n]{0,24}$/u;

/** How much of a long value its first few lines are; all of one that is not long. */
function lengthOfFirstLines(text: string): number {
  const all = text.split("\n");
  if (text.length <= LONG_TEXT && all.length <= LONG_LINES) return text.length;
  const first = all.slice(0, SHORT_LINES).join("\n");
  const cut = cutToLength(first, SHORT_TEXT);
  return (cut === first ? first : cut.replace(/\s+\S*$/u, "").replace(WORD_OR_TWO, "")).trimEnd().length;
}

/** The first few lines of a long value, ending in "…"; the whole of one that is not long. */
export function firstFewLines(text: string): string {
  const kept = text.slice(0, lengthOfFirstLines(text));
  if (kept === text) return text;
  return /[.!?]$/u.test(kept) ? `${kept} …` : `${kept}…`;
}

/**
 * The saved value and the person's own, each cut to its first few lines, where
 * what that leaves out is the same in both. Null where it is not, or where
 * nothing is long: both are then shown whole. The person is choosing between
 * the two, and a difference left out reads as none: two texts that begin alike
 * look the same, and a section's allergy note is its last line.
 */
export function cutWhereAlike(saved: string, mine: string): { readonly saved: string; readonly mine: string } | null {
  const leftOut = saved.slice(lengthOfFirstLines(saved));
  if (leftOut === "" || leftOut !== mine.slice(lengthOfFirstLines(mine))) return null;
  return { saved: firstFewLines(saved), mine: firstFewLines(mine) };
}

// ---------------------------------------------------------------------------
// Saved values in the sheet
// ---------------------------------------------------------------------------

type Fields = Readonly<Record<string, unknown>>;

export function isRecord(value: unknown): value is Fields {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** Equal as JSON values, whatever the order of an object's keys: an absent key and one holding undefined are the same. */
export function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => sameValue(item, b[i]));
  if (!isRecord(a) || !isRecord(b)) return false;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => sameValue(a[key], b[key]));
}

/** Whether two values read the same: equal, but for the spaces in a piece of text and the empty lines around it. As the API takes them (event-instructions-merge.ts). */
export function readsTheSame(a: unknown, b: unknown): boolean {
  if (typeof a === "string" && typeof b === "string") return asItReads(a) === asItReads(b);
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, i) => readsTheSame(item, b[i]));
  if (!isRecord(a) || !isRecord(b)) return a === b;
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].every((key) => readsTheSame(a[key], b[key]));
}

/** The words on each line of a text, whatever spaces stand between and around them, from the first line with any to the last. */
const asItReads = (text: string): string => text.normalize("NFC").split(/\r\n|\r|\n/u)
  .map((line) => line.split(/\s+/u).filter((word) => word !== "").join(" ")).join("\n").replace(/^\n+|\n+$/gu, "");

/** The same for two values of one place, as the API takes them there: a section with nothing in it reads as no section. */
export function readsTheSameAt([section, ...inside]: readonly string[], a: unknown, b: unknown): boolean {
  const asRead = (value: unknown): unknown => value === null && section !== undefined && inside.length === 0 ? AS_FIRST_ADDED[section] ?? null : value;
  return readsTheSame(asRead(a), asRead(b));
}

/** Each block that is null until it is added, as the API takes it to have opened when it was added on two sheets at once. */
export const AS_FIRST_ADDED: Fields = {
  dayOfContact: { name: "", role: "", phone: "", email: "" },
  accessibility: emptyAccessibilityRequirements(),
  dietary: emptyDietarySummary(),
  doorSchedule: emptyDoorSchedule(),
};

export function valueAt(copy: unknown, path: readonly string[]): unknown {
  return path.reduce<unknown>((held, key) => isRecord(held) ? held[key] : undefined, copy);
}

/** The record with one key changed, the others where they were; undefined takes the key out. */
function withKey(record: Fields, key: string, value: unknown): Fields {
  return value === undefined ? Object.fromEntries(Object.entries(record).filter(([other]) => other !== key)) : { ...record, [key]: value };
}

function withValueAt(copy: unknown, [key, ...rest]: readonly string[], value: unknown): unknown {
  if (key === undefined) return value;
  const record = isRecord(copy) ? copy : {};
  return withKey(record, key, withValueAt(record[key], rest, value));
}

/**
 * The copy the sheet opened with, holding the saved value at each collision.
 * Null when a value cannot be put there: it does not read as the sheet's, or
 * its place is not one this page knows.
 *
 * A block that was not there when the sheet opened, and was added on both
 * sides, is taken as the API takes it: from how it looks when first added. A
 * contact added on both sides collides inside only where both gave it one
 * name, so it has the name the refused save gave it.
 */
export function openedWithSaved(collisions: readonly InstructionsCollision[], opened: EventInstructions, refused: EventInstructions): EventInstructions | null {
  let copy: unknown = opened;
  for (const { at, stored } of collisions) {
    const [block = "", ...inside] = at.split(".");
    if (inside.length > 0 && valueAt(copy, [block]) === null) {
      const added = AS_FIRST_ADDED[block];
      copy = withValueAt(copy, [block], block === "dayOfContact" && isRecord(added) ? { ...added, name: refused.dayOfContact?.name } : added);
    }
    copy = withValueAt(copy, [block, ...inside], stored);
  }
  const read = EventInstructionsSchema.safeParse(copy);
  if (!read.success || !collisions.every(({ at, stored }) => FIELDS.has(at) && sameValue(valueAt(read.data, at.split(".")), stored))) return null;
  return asOpened(read.data);
}

/** One place of the draft, as the saved copy has it. */
function taking(draft: unknown, saved: unknown, [key, ...rest]: readonly string[]): unknown {
  // Null is a section the person has removed since: it comes back as it is saved, not as a blank one with this value in it.
  // An absent part is only a part not filled in, and so is an absent Martyn's Law record, as the API takes it: only this
  // value goes in, and every other part the person removed with it stays out, still theirs to save.
  if (key === undefined || draft === null) return saved;
  const record = isRecord(draft) ? draft : {};
  return withKey(record, key, taking(record[key], isRecord(saved) ? saved[key] : undefined, rest));
}

/** The draft with the saved value in each collided field, and everything else as the person left it. */
export function draftWithSaved(collisions: readonly InstructionsCollision[], draft: EventInstructions, saved: EventInstructions): EventInstructions {
  // Only values out of `saved`, a set of instructions itself, go in, each at its own place.
  return collisions.reduce((copy, { at }) => taking(copy, saved, at.split(".")) as EventInstructions, draft);
}

/**
 * Whether a save of the draft as it stands would still meet a collision. Not
 * once the person has put their own change back, or has typed what is saved,
 * or either but for a space.
 */
export function stillCollides({ at, stored }: InstructionsCollision, opened: EventInstructions, draft: EventInstructions): boolean {
  if (!FIELDS.has(at)) return true;
  const path = at.split(".");
  let was: unknown = opened;
  let now: unknown = draft;
  for (const [depth, key] of path.entries()) {
    was = isRecord(was) ? was[key] : undefined;
    now = isRecord(now) ? now[key] : undefined;
    if (readsTheSameAt(path.slice(0, depth + 1), was, now)) return false;
    if (was === null && isRecord(now)) was = AS_FIRST_ADDED[key];
    // A section the person has taken off since has nothing at any place in it: the API would ask about the section itself.
    if (now === null && depth + 1 < path.length) now = AS_FIRST_ADDED[key];
  }
  return !readsTheSameAt(path, now, stored);
}
