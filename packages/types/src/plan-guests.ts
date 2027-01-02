import { z } from "zod";
import { PlanIdSchema } from "./plan-document.js";
import type { DocumentInvalidDetails } from "./plan-save.js";
import { addRotaDays } from "./staff-rota-checks.js";

// ---------------------------------------------------------------------------
// Guests' names and needs, kept with a plan: PUT /plans/:id/guests, and what
// the load and the state answer say of them (contract section 7).
//
// The set has two halves. `cards` are the guests who have a seat, one card a
// seat. `waiting` are the guests who have none: nobody has seated them yet, or
// their chair was taken out of the room. A guest whose chair goes moves from
// the first half to the second, so the two are always saved and answered
// whole, under one revision: a page that kept only one of them would lose
// somebody each time a chair moves.
//
// None of this is ever in a plan's document, which refuses these names
// (PLAN_FIELD_HELD_KEYS). A name has to be able to leave, and a document is
// known by its content.
//
// What is not here is refused, and never left out in silence: which guests are
// to be kept apart, what a table is called, and the guest list of the other
// planner all stay on the device.
// ---------------------------------------------------------------------------

/** Texts are counted in the units of a JavaScript text, as the planner counts them. */
export const PLAN_GUEST_LIMITS = {
  /** Eighty tables of twenty-four. */
  cards: 1920,
  waiting: 600,
  name: 80,
  party: 60,
  allergens: 120,
  noticeVersion: 40,
  /** How many of the last saves a load names. */
  saves: 20,
  /** The API's general limit for a request. A full set of the longest names in Latin letters fits in it; a test measures both. */
  bodyBytes: 2_000_000,
} as const;

/**
 * The days the cards are kept: after the event, and with no date for it, after the cards last changed. `daysOfGrace`: how
 * long they stay at least once their day is another one than it was. `daysAtMost`: after the cards last changed, whatever
 * date the event has: a year that was typed wrong would keep them for as long as it says.
 */
export const PLAN_GUEST_RETENTION = { daysAfterEvent: 30, daysWithoutDate: 90, daysOfGrace: 7, daysAtMost: 1095 } as const;

/**
 * Which words the person was shown before the first card was kept: the day they were written. New words are a new
 * version, and nobody's cards are saved under an old one. The page shows the words, and the record of a plan keeps
 * which ones were shown, when, and to whom.
 */
export const PLAN_GUEST_NOTICE_VERSION = "2027-01-01";

/** One line, with no room at its ends, that the database can keep and the planner can show: what its own store takes. */
function oneLine(most: number) {
  // The schema's own limit counts a character beyond the first 65,536 as one, and the planner as two: here they are counted as there.
  return z.string().superRefine((text, context) => { if (text.length > most) context.addIssue({ code: "too_big", origin: "string", maximum: most, inclusive: true, input: text }); })
    .refine((text) => text === text.trim(), "The text begins or ends with a space")
    .refine((text) => !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}\p{Bidi_Control}]/u.test(text), "The text is not one plain line");
}

/**
 * What a guest needs. Every key is always there, so that "no needs" is written in one way only. `guestAllergens` is
 * what they can't eat, in somebody's words, and "" while nobody has said. `chairAway`: the chair at their place is
 * taken away for the wheelchair. `child`: a child's place, for the kitchen.
 */
export const PlanGuestNeedsSchema = z.strictObject({
  wheelchair: z.boolean(),
  chairAway: z.boolean(),
  diet: z.enum(["", "vegetarian", "vegan"]),
  halal: z.boolean(),
  child: z.boolean(),
  allergy: z.boolean(),
  guestAllergens: oneLine(PLAN_GUEST_LIMITS.allergens),
}).superRefine((needs, context) => {
  if (needs.chairAway && !needs.wheelchair) context.addIssue({ code: "custom", path: ["chairAway"], message: "A chair is only taken away for a wheelchair" });
  if (needs.guestAllergens !== "" && !needs.allergy) context.addIssue({ code: "custom", path: ["guestAllergens"], message: "Foods are only named with an allergy" });
});
export type PlanGuestNeeds = z.infer<typeof PlanGuestNeedsSchema>;

export const PLAN_GUEST_NO_NEEDS: PlanGuestNeeds = {
  wheelchair: false, chairAway: false, diet: "", halal: false, child: false, allergy: false, guestAllergens: "",
};
export const planGuestHasNeeds = (needs: PlanGuestNeeds): boolean => needs.wheelchair || needs.diet !== "" || needs.halal || needs.child || needs.allergy;

/** A seat by its two ids: the chair, and the table it stood at when somebody was put there. */
const SeatSchema = z.strictObject({ tableId: PlanIdSchema, seatId: PlanIdSchema });
export type PlanGuestSeat = z.infer<typeof SeatSchema>;

const GUEST = { guestName: oneLine(PLAN_GUEST_LIMITS.name), guestNeeds: PlanGuestNeedsSchema } as const;
const isSomebody = ({ guestName, guestNeeds }: { readonly guestName: string; readonly guestNeeds: PlanGuestNeeds }): boolean => guestName !== "" || planGuestHasNeeds(guestNeeds);
const NOBODY = "A card has a name, a need or both";

/** One seated guest. The seat is the card's key. A card whose chair has left the room keeps its seat's id: that it has
 *  no chair is worked out, and never stored. */
export const PlanGuestCardSchema = z.strictObject({ ...SeatSchema.shape, ...GUEST }).refine(isSomebody, NOBODY);
export type PlanGuestCard = z.infer<typeof PlanGuestCardSchema>;

/** One guest without a seat. `id` is made by the browser that first wrote them down, and is their key. `guestParty` is
 *  whom they came with, a family's name for instance, or "". `was` is the seat they lost, which somebody else may have by now. */
export const PlanWaitingGuestSchema = z.strictObject({
  id: PlanIdSchema, ...GUEST, guestParty: oneLine(PLAN_GUEST_LIMITS.party), was: SeatSchema.nullable(),
}).refine(isSomebody, NOBODY);
export type PlanWaitingGuest = z.infer<typeof PlanWaitingGuestSchema>;

const CardsSchema = z.array(PlanGuestCardSchema).max(PLAN_GUEST_LIMITS.cards);
const WaitingSchema = z.array(PlanWaitingGuestSchema).max(PLAN_GUEST_LIMITS.waiting);
/** Both halves. */
export interface PlanGuestSet { readonly cards: readonly PlanGuestCard[]; readonly waiting: readonly PlanWaitingGuest[] }

/** One card a seat, and each waiting guest once. Told by where the second one stands, and never by what it says. */
function onceEach({ cards, waiting }: PlanGuestSet, context: z.RefinementCtx): void {
  const seats = new Set<string>();
  for (const [at, { seatId }] of cards.entries()) {
    if (seats.has(seatId)) context.addIssue({ code: "custom", path: ["cards", at, "seatId"], message: "A seat has one card" });
    seats.add(seatId);
  }
  const ids = new Set<string>();
  for (const [at, { id }] of waiting.entries()) {
    if (ids.has(id)) context.addIssue({ code: "custom", path: ["waiting", at, "id"], message: "A waiting guest is there once" });
    ids.add(id);
  }
}

const CountSchema = z.number().int().nonnegative();
const DaySchema = z.iso.date();
const MomentSchema = z.iso.datetime();

/** What a card's set is known by. `revision` moves with every save that changes a card, and not with the plan's.
 *  `removals` moves each time the platform took cards away: after their day, or for somebody who asked. Both are 0 for
 *  a plan that never had one. */
const MARK = { revision: CountSchema, removals: CountSchema } as const;
export const PlanGuestsMarkSchema = z.strictObject(MARK);
export type PlanGuestsMark = z.infer<typeof PlanGuestsMarkSchema>;

/** The event's day by which they go, and whether the venue's diary has it: then it is put right there, and nowhere else. */
const GuestEventSchema = z.strictObject({ day: DaySchema, inDiary: z.boolean() });
export type PlanGuestEvent = z.infer<typeof GuestEventSchema>;

/**
 * What the load says of a plan's guests.
 *
 * "names", for the plan's owner and for the admin, managers and staff of its venue: everything. `removeOn` is the day
 * on which all of it is taken away, null while nothing dates it: no event, no date, and no card yet. `event` is what it
 * is counted from, null where nothing dates the event: then it is counted from the last change. `hasCome`: that day is
 * here, by the calendar of the place where the venue is. Nobody is named any more then, and nobody is kept. `noticeVersion`
 * is the version of the words under which the cards were first or last kept, null while none were. `saves` are the ids
 * of the saves that made the last revisions, the newest first: each made one. A page whose save had no answer reads
 * there whether it was made, and has to guess at nobody.
 *
 * "seats", for whoever else may open the plan because they work at the venue or for the platform: which seats have a
 * card, and nothing of whose. Whoever has no seat is not counted there.
 *
 * `as` tells the two apart, and lets a page leave out a field that a later release adds to either (plan-answer.ts).
 */
export const PlanGuestsLoadSchema = z.discriminatedUnion("as", [
  z.strictObject({
    as: z.literal("names"), ...MARK, event: GuestEventSchema.nullable(), removeOn: DaySchema.nullable(), hasCome: z.boolean(), noticeVersion: z.string().min(1).max(PLAN_GUEST_LIMITS.noticeVersion).nullable(),
    saves: z.array(PlanIdSchema).max(PLAN_GUEST_LIMITS.saves), cards: CardsSchema, waiting: WaitingSchema,
  }),
  z.strictObject({ as: z.literal("seats"), ...MARK, taken: z.array(SeatSchema).max(PLAN_GUEST_LIMITS.cards) }),
]);
export type PlanGuestsLoad = z.infer<typeof PlanGuestsLoadSchema>;

/**
 * A save of a plan's guests: the whole set, both halves, each time. `saveId` is made by the page for this set over this
 * revision, and is the same when it is sent once more. `expectedRevision` and `removals` are those the
 * page's copy was read at. `noticeVersion` is the version of the words that the person was shown, "" when none were:
 * a set with nobody in it needs none, because nobody has to read a notice to take names away. `removal`: somebody has
 * asked for all of them to go. Whoever goes by this save is then gone for good, as after an erasure, and no other device
 * puts them back, also where it has changed them since.
 */
export const PlanGuestsSaveRequestSchema = z.strictObject({
  saveId: PlanIdSchema, expectedRevision: CountSchema, removals: CountSchema, removal: z.boolean(), noticeVersion: z.string().max(PLAN_GUEST_LIMITS.noticeVersion),
  cards: CardsSchema, waiting: WaitingSchema,
}).superRefine(onceEach);
export type PlanGuestsSaveRequest = z.infer<typeof PlanGuestsSaveRequestSchema>;

/** `removals`: what it is now, one more than was sent where this save took somebody away for good. `savedAt`: when the
 *  set last changed. A save that changed nothing answers with the revision and the time that stood; both are empty (0
 *  and null) for a plan that never had a card and was given none. */
export const PlanGuestsSaveAnswerSchema = z.strictObject({ data: z.strictObject({ ...MARK, removeOn: DaySchema.nullable(), savedAt: MomentSchema.nullable() }) });
export type PlanGuestsSaveAnswer = z.infer<typeof PlanGuestsSaveAnswerSchema>;

/**
 * PUT /plans/:id/guests/day: the day of the event, from whoever may change the guests, where the plan itself cannot say
 * it any more because it is with the venue. It counts in place of the plan's own date until that one changes.
 */
export const PlanGuestsDayRequestSchema = z.strictObject({ eventDay: DaySchema });
export type PlanGuestsDayRequest = z.infer<typeof PlanGuestsDayRequestSchema>;
export const PlanGuestsDayAnswerSchema = z.strictObject({ data: z.strictObject({ event: GuestEventSchema.nullable(), removeOn: DaySchema.nullable() }) });
export type PlanGuestsDayAnswer = z.infer<typeof PlanGuestsDayAnswerSchema>;

/**
 * The refusals that the guests' route adds to the plan routes' own, in the order in which they are asked. Who may not
 * open the plan at all is answered as by the load. GUESTS_NOT_YOURS says nothing of whether the plan has cards.
 */
export const PLAN_GUEST_REFUSAL_CODES = [
  "GUESTS_INVALID", "GUESTS_NOT_YOURS", "GUESTS_NOT_OPEN", "GUESTS_NEED_AN_ACCOUNT", "NOTICE_NEEDED", "GUESTS_REMOVED", "GUESTS_CONFLICT", "GUESTS_DAY_PASSED", "GUESTS_DAY_IN_DIARY",
] as const;
export type PlanGuestRefusalCode = (typeof PLAN_GUEST_REFUSAL_CODES)[number];

/** The version of the words to show. */
export const PlanNoticeNeededDetailsSchema = z.strictObject({ noticeVersion: z.string() });
/** What `removals` is now. The set is read again before anything else is sent. */
export const PlanGuestsRemovedDetailsSchema = z.strictObject({ removals: CountSchema });
export const PlanGuestsConflictDetailsSchema = z.strictObject({ currentRevision: CountSchema });
/** The event's day as the platform has it, which a person can put right, and the day on which the names went or go. */
export const PlanGuestsDayPassedDetailsSchema = z.strictObject({ eventDay: DaySchema.nullable(), removeOn: DaySchema });
export type PlanNoticeNeededDetails = z.infer<typeof PlanNoticeNeededDetailsSchema>;
export type PlanGuestsRemovedDetails = z.infer<typeof PlanGuestsRemovedDetailsSchema>;
export type PlanGuestsConflictDetails = z.infer<typeof PlanGuestsConflictDetailsSchema>;
export type PlanGuestsDayPassedDetails = z.infer<typeof PlanGuestsDayPassedDetailsSchema>;

const ISSUES_TOLD = 50;
const KEY_TOLD = 80;

/** What is wrong with a set that was refused: where, and by which rule, as planSaveIssues tells it of a document. Never
 *  a value: a name that is too long is told by its place. */
export function planGuestIssues(error: z.ZodError): DocumentInvalidDetails {
  const issues = error.issues.flatMap((issue): DocumentInvalidDetails["issues"][number][] => {
    const path = issue.path.map((step) => (typeof step === "number" ? step : String(step).slice(0, KEY_TOLD)));
    return issue.code === "unrecognized_keys" ? issue.keys.map((key) => ({ path: [...path, key.slice(0, KEY_TOLD)], rule: "unknown_key" })) : [{ path, rule: issue.code }];
  });
  return { issues: issues.slice(0, ISSUES_TOLD) };
}

// --- A guest who asks ---------------------------------------------------------

/**
 * Finding a guest by name, for the venue's administrators and managers, when somebody asks for their name to be taken
 * away: POST /guest-cards/find, over every plan at the venue or in one. The name is in the body and never in an address,
 * which is written down in more places than an answer is.
 */
export const GUEST_FINDER_LIMITS = { name: 120, found: 200 } as const;
/** Its words are looked for on every card, in any case and with or without their accents. */
export const GuestFindRequestSchema = z.strictObject({
  name: oneLine(GUEST_FINDER_LIMITS.name).refine((name) => (name.match(/[\p{L}\p{N}]/gu) ?? []).length >= 2, "A name has two letters or more"),
  /** One plan, or null for all of them. */
  planId: PlanIdSchema.nullable(),
});
export type GuestFindRequest = z.infer<typeof GuestFindRequestSchema>;

/** One guest, by their plan and the key they have there: the seat's id for a card, and the waiting guest's own. */
const GUEST_KEY = { planId: PlanIdSchema, seated: z.boolean(), key: PlanIdSchema } as const;

/**
 * What the office needs to tell whether this is who asked. That there are needs is said, and not which: they go with the
 * name. `fits`: whether every word of the name stands there, or only one of them: a card says "Zoe" where the letter is
 * signed with a full name.
 */
export const FoundGuestSchema = z.strictObject({
  ...GUEST_KEY, fits: z.enum(["whole", "part"]), planName: z.string(), planDeleted: z.boolean(), removeOn: DaySchema.nullable(),
  guestName: z.string(), guestParty: z.string(), hasNeeds: z.boolean(),
  /** Where words of the name stand: as the guest's own, as whom they came with, or in what somebody wrote they can't eat. */
  standsIn: z.array(z.enum(["name", "party", "foods"])),
});
export type FoundGuest = z.infer<typeof FoundGuestSchema>;
/** `more`: there are others beyond these, so the name is to be typed in full or one plan looked through. */
export const GuestFindAnswerSchema = z.strictObject({ data: z.strictObject({ found: z.array(FoundGuestSchema).max(GUEST_FINDER_LIMITS.found), more: z.boolean() }) });
export type GuestFindAnswer = z.infer<typeof GuestFindAnswerSchema>;

/**
 * Taking away what was found: POST /guest-cards/remove. "guest" takes the whole of them, the name with its needs.
 * "party" takes only the words that say whom a waiting guest came with, where those name the person who asked and the
 * guest is somebody else. `guestName` and `guestParty` are sent back as they were found: a seat is a place and no person,
 * and between the search and this somebody else may have been given it.
 */
export const GuestRemoveRequestSchema = z.strictObject({
  guests: z.array(z.strictObject({ ...GUEST_KEY, guestName: z.string().max(PLAN_GUEST_LIMITS.name), guestParty: z.string().max(PLAN_GUEST_LIMITS.party), take: z.enum(["guest", "party"]) })
    .refine(({ seated, take }) => take === "guest" || !seated, { path: ["take"], message: "Only a guest who waits is told by whom they came with" }))
    .min(1).max(GUEST_FINDER_LIMITS.found),
});
export type GuestRemoveRequest = z.infer<typeof GuestRemoveRequestSchema>;
/** How many went: all who were named, or nobody. */
export const GuestRemoveAnswerSchema = z.strictObject({ data: z.strictObject({ guests: CountSchema, parties: CountSchema }) });
export type GuestRemoveAnswer = z.infer<typeof GuestRemoveAnswerSchema>;

// --- The day ------------------------------------------------------------------

/** The days that decide how long a plan's cards are kept, each YYYY-MM-DD by the venue's own calendar, or null. */
export interface PlanGuestDates {
  /** The day on which the latest live event or booking that the plan is for ends. */
  readonly diaryDay: string | null;
  /** The event's date as the plan itself has it. */
  readonly briefDay: string | null;
  /** The latest date that an enquiry sent with the plan asks for. */
  readonly enquiryDay: string | null;
  /** The day on which the cards last changed. */
  readonly changedDay: string | null;
  /** The event's day as somebody has said it since, and the date of the plan or of its enquiry that it stands for. */
  readonly said?: { readonly day: string; readonly insteadOf: string | null } | null;
}

const later = (one: string, other: string): string => (one > other ? one : other);
/** A date with a year that somebody can have meant, or null. Two digits typed for a year are the first century, and a day past the year 9999 is no day. */
const meant = (day: string | null): string | null => (day !== null && day >= "2000-01-01" && day < "2200-01-01" ? day : null);

/** The date that the plan has for its event: the later of its own and an enquiry's. */
export function planGuestPlanDay({ briefDay, enquiryDay }: Pick<PlanGuestDates, "briefDay" | "enquiryDay">): string | null {
  const own = meant(briefDay), asked = meant(enquiryDay);
  return own === null || asked === null ? own ?? asked : later(own, asked);
}

/** The event's day: the diary's where it has one, and only without one what somebody has said since or the plan's own date. */
export function planGuestEventDay({ diaryDay, said = null, ...plan }: PlanGuestDates): string | null {
  if (diaryDay !== null) return diaryDay;
  const own = planGuestPlanDay(plan), put = said === null || said.insteadOf !== own ? null : meant(said.day);
  return put ?? own;
}

/**
 * The day on which a plan's cards are to be taken away: 30 days after the event, and with no date for it, 90 days after
 * the cards last changed. Null while there is neither. The names are there through the day before. The load, the save
 * and the nightly pass all go by this one function: an event that is moved moves the day.
 */
export function planGuestRemovalDay(dates: PlanGuestDates): string | null {
  const eventDay = planGuestEventDay(dates), { changedDay } = dates;
  if (eventDay === null) return changedDay === null ? null : addRotaDays(changedDay, PLAN_GUEST_RETENTION.daysWithoutDate);
  const day = addRotaDays(eventDay, PLAN_GUEST_RETENTION.daysAfterEvent), most = changedDay === null ? day : addRotaDays(changedDay, PLAN_GUEST_RETENTION.daysAtMost);
  return day < most ? day : most;
}

/** The day that was last noted for a plan's guests, and the first day on which they may go by it. */
export interface PlanGuestDayNoted { readonly day: string; readonly from: string }

/**
 * The day on which guests who are kept do go. Where their day is the one that was noted, it is that. Where it has become
 * another one, by a date that was typed wrong, moved or taken out, they stay for a week at least: the days in which
 * somebody can see it and put it right.
 */
export function planGuestDayToGo(day: string, noted: PlanGuestDayNoted | null, today: string): string {
  return later(day, noted?.day === day ? noted.from : addRotaDays(today, PLAN_GUEST_RETENTION.daysOfGrace));
}

/** Whether that day has come, by the venue's calendar: the names go on it, and are not kept for it. */
export const planGuestDayHasCome = (removeOn: string | null, today: string): boolean => removeOn !== null && today >= removeOn;
