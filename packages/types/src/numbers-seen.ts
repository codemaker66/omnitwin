import { z } from "zod";
import { refuseUnstorable } from "./event-day-ops.js";
import { EVENT_NUMBER_FIELDS, EventNumbersSchema, type EventNumbers } from "./event-numbers.js";
import type { EventStatus } from "./event-phase-graph.js";
import { addRotaDays, rotaInstant, rotaLocalDate } from "./staff-rota-checks.js";

// ---------------------------------------------------------------------------
// Who knows an event's guest numbers (T-1160)
//
// A venue names once, in its settings, the departments that have to know: the
// kitchen, the bar. A department is a name and no account. Somebody of the
// venue tells it the numbers and then says so on the event's page, so what is
// kept is that person's word, never the department's own.
//
// What a department knows is what it was last told: the three numbers as they
// stood together, or that there is none any more. Another number asks about it
// again. A number that went and came back before anybody told it is the one it
// knows; told in between that there was none, it is asked again. The floor is asked by
// the change itself (event-plan-lifecycle), and that is only read here.
// ---------------------------------------------------------------------------

export const NUMBER_DEPARTMENTS_MAX = 12;
export const DEPARTMENT_NAME_MAX = 40;

/** Who names the departments: the venue's own administrators and managers. */
export const NUMBERS_TOLD_ROLES = ["admin", "manager"] as const;

/** A department's name as the venue writes it, with single spaces. */
export const DepartmentNameSchema = z.string()
  .overwrite((name) => name.trim().replace(/\s+/gu, " "))
  .min(1).max(DEPARTMENT_NAME_MAX)
  .superRefine(refuseUnstorable);

/** Two names are one department in any case and spacing. */
export function departmentKey(name: string): string {
  return name.trim().replace(/\s+/gu, " ").toLowerCase();
}

/** The names that stand a second time in the list, each once. */
export function namedTwice(departments: readonly string[]): readonly string[] {
  const keys = departments.map(departmentKey);
  return departments.filter((_, at) => keys.indexOf(keys[at] ?? "") !== at && keys.indexOf(keys[at] ?? "", at + 1) === -1);
}

const NumbersToldFieldsSchema = z.object({
  departments: z.array(DepartmentNameSchema).min(1).max(NUMBER_DEPARTMENTS_MAX)
    .refine((departments) => namedTwice(departments).length === 0, "Each department is named once."),
});

/** The departments a venue tells the numbers, in its own order. */
export type NumbersTold = z.infer<typeof NumbersToldFieldsSchema>;

/**
 * The list as Venue settings reads it. `rule` is null while the venue names
 * nobody, and then only the floor is asked. `revision` counts the changes, 0
 * before the first, so that a save says which list it was made over.
 */
export const NumbersToldStandingSchema = z.object({
  rule: NumbersToldFieldsSchema.nullable(),
  revision: z.number().int().min(0),
  /** Who made the last change, or FORMER_COLLEAGUE; null before the first. */
  changedBy: z.string().nullable(),
  changedAt: z.iso.datetime({ offset: true }).nullable(),
});
export type NumbersToldStanding = z.infer<typeof NumbersToldStandingSchema>;

/** Naming the departments, or taking them all off (null). */
export const SaveNumbersToldSchema = z.object({
  rule: NumbersToldFieldsSchema.strict().nullable(),
  /** The revision the page showed. */
  seen: z.number().int().min(0),
}).strict();
export type SaveNumbersTold = z.infer<typeof SaveNumbersToldSchema>;

/** The API's code when the list was changed after the page read it; its details are the NumbersToldStanding that stands. */
export const NUMBERS_TOLD_CHANGED = "NUMBERS_TOLD_CHANGED";

// ---------------------------------------------------------------------------
// An event's numbers, and who knows them
// ---------------------------------------------------------------------------

const Instant = z.iso.datetime({ offset: true });

/** Somebody of the venue said that a department knows these numbers. */
export const NumbersSaidSchema = z.object({
  id: z.uuid(),
  /** The numbers it was said of, as they stood together. None of the three: that there is no number any more. */
  numbers: EventNumbersSchema,
  /** The colleague's name, or FORMER_COLLEAGUE. */
  saidBy: z.string(),
  at: Instant,
});
export type NumbersSaid = z.infer<typeof NumbersSaidSchema>;

/** The floor, from the changes of the numbers that asked it: none has, one waits, or all were acknowledged. */
export const NumbersOnTheFloorSchema = z.discriminatedUnion("state", [
  z.object({ state: z.literal("not_asked") }),
  z.object({ state: z.literal("asked"), since: Instant }),
  z.object({ state: z.literal("acknowledged"), by: z.string(), at: Instant }),
]);
export type NumbersOnTheFloor = z.infer<typeof NumbersOnTheFloorSchema>;

export const NumbersSeenSchema = z.object({
  numbers: EventNumbersSchema,
  floor: NumbersOnTheFloorSchema,
  /** The venue's departments in its order, each with what it was last told; null where nobody has said that it knows any. */
  departments: z.array(z.object({ name: z.string(), last: NumbersSaidSchema.nullable() })),
  /** The event has been, was closed, or will not be: no department is asked any more. */
  over: z.boolean(),
  /** Whether the reader may name the departments in Venue settings. */
  mayName: z.boolean(),
});
export type NumbersSeen = z.infer<typeof NumbersSeenSchema>;

export function sameNumbers(one: EventNumbers, other: EventNumbers): boolean {
  return EVENT_NUMBER_FIELDS.every((field) => one[field] === other[field]);
}

/** Whether anybody has given a number: until then there is none to know. */
export function anyNumber(numbers: EventNumbers): boolean {
  return EVENT_NUMBER_FIELDS.some((field) => numbers[field] !== null);
}

/** Whether a department last told `last` knows the numbers that stand, or that none does. */
export function knowsNumbers(last: EventNumbers | null, numbers: EventNumbers): boolean {
  return last !== null && sameNumbers(last, numbers);
}

type LastTold = { readonly name: string; readonly last: EventNumbers | null };

/**
 * Whom somebody has to tell, by name: of the numbers that stand, whoever does
 * not know them; once the last number is taken away, whoever was told one and
 * has yet to hear that. Whoever was never told one has nothing to hear then.
 */
export function stillToTell(departments: readonly LastTold[], numbers: EventNumbers): readonly string[] {
  return departments.filter(({ last }) => !knowsNumbers(last, numbers) && (last !== null || anyNumber(numbers))).map(({ name }) => name);
}

/** As much as the database's own whole number holds: what stands on an event is never too large to be told. */
const ToldHeadcountSchema = z.number().int().positive().max(2_147_483_647).nullable();

/**
 * "They know": which department, and what it was told: the numbers that stood
 * on the page, or that there is none any more. `over` is what was last said of
 * the department on that page, null for nothing: the press is newer than that
 * word, whatever number stands by the time it comes, and older than any other.
 */
export const SayTheyKnowSchema = z.object({
  department: DepartmentNameSchema,
  numbers: z.object({
    headcountGuaranteed: ToldHeadcountSchema, headcountExpected: ToldHeadcountSchema, headcountSetFor: ToldHeadcountSchema,
  }).strict(),
  over: z.uuid().nullable(),
}).strict();
export type SayTheyKnow = z.infer<typeof SayTheyKnowSchema>;

/**
 * The answer to it: for which numbers it was, whether this press wrote it, and
 * how all of it stands now. It wrote nothing where that was on record already,
 * or where somebody has since said that the department knows the newer numbers.
 */
export const NumbersSaidOfSchema = z.object({
  department: z.string(),
  numbers: EventNumbersSchema,
  first: z.boolean(),
  seen: NumbersSeenSchema,
});
export type NumbersSaidOf = z.infer<typeof NumbersSaidOfSchema>;

/** An event whose numbers nobody has to know any more: it has taken place, or will not. One that has ended is over as well, whatever its status (the API's isOver). */
export const NUMBERS_SETTLED_STATUSES = ["executed", "closed", "cancelled", "lost"] as const satisfies readonly EventStatus[];

/** The API's codes for a press that wrote nothing: the department is not on the venue's list, and the event is over or will not be. */
export const DEPARTMENT_NOT_NAMED = "DEPARTMENT_NOT_NAMED";
export const NUMBERS_NOT_ASKED = "NUMBERS_NOT_ASKED";

// ---------------------------------------------------------------------------
// The first screen
// ---------------------------------------------------------------------------

/** How many days ahead, today not counted, an event's numbers are chased. */
export const NUMBERS_CHASED_DAYS = 7;

/** When the days end that are looked at from `nowMs`: the midnight after the last of them, on the venue's clock. */
export function numbersChasedUntil(nowMs: number, timeZone: string): number {
  return rotaInstant(addRotaDays(rotaLocalDate(nowMs, timeZone), NUMBERS_CHASED_DAYS + 1), 0, timeZone);
}

/** The events within those days with numbers that a department has yet to be told, and the soonest of them. */
export const NumbersToPassOnSchema = z.object({
  events: z.number().int().min(0),
  soonest: z.uuid().nullable(),
});
export type NumbersToPassOn = z.infer<typeof NumbersToPassOnSchema>;
