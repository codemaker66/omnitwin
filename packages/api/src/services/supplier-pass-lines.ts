import { createHash } from "node:crypto";
import { and, asc, eq, isNull } from "drizzle-orm";
import {
  DEFAULT_EVENT_PHASE_TEMPLATE,
  SUPPLIER_PASS_LINE_TITLES,
  dietaryNeedsAboveGuests,
  eventNumbersOf,
  readSupplierDietaryDetail,
  safePlanningLanguage,
  stableCanonicalJson,
  supplierDietaryDetail,
  type CanonicalJsonValue,
  type SupplierDietaryFacts,
  type SupplierPassLine,
  type SupplierPassLineChanged,
  type SupplierPassLineKind,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { eventPhases, events, venues } from "../db/schema.js";
import { readPlanDietaryFacts } from "./plan-dietary-facts.js";
import { listEventArrivals, type EventArrival } from "./supplier-arrivals.js";

// ---------------------------------------------------------------------------
// The lines a supplier's pass takes from the event's own record: how many
// guests, when they eat and drink, and when this supplier is due at the door.
// A caterer is told how many guests need what as well, from the approved plan
// that the pass is made from and never from a draft.
//
// They are written when a pass is made and fixed from then on, like the rest
// of it: that is what the supplier says they have read. So each keeps a mark
// of the facts it was written from (its source_ref), and a later read works
// the same line out again and says where the record has moved on. The mark is
// of the facts and never of the words: a release that words a line better
// tells no supplier that something changed.
//
// What never goes on a pass from here: a client's name or number, a price, a
// note of any kind, the contact and the note on an arrival, who marked it, and
// anything of what the dietary notes say or whom the numbers are about. A part
// of the day goes by the name the venue gave it, which the sheet shows before
// the pass is made.
// ---------------------------------------------------------------------------

/** The compiler's source for the catering part it writes from a plan's dietary notes. */
export const DIETARY_NOTES_SOURCE = "snapshot.instructions.dietary";
/** Its source for the catering part of a day with a meal and no dietary notes. */
export const DAY_WITH_A_MEAL_SOURCE = "event.phases";

export interface DayPart {
  readonly templateKey: string | null;
  readonly name: string;
  readonly startsAt: Date | null;
  readonly guestCount: number | null;
}

/** A line with where it goes on the pass, and the mark of what it was written from. */
export interface WrittenLine extends SupplierPassLine {
  readonly arrivalWindow: string | null;
  readonly sourceRef: string;
}

/** An arrival as the sheet offers it, with the line a pass would carry. */
export interface OfferedArrival {
  readonly id: string;
  readonly supplierName: string;
  readonly category: string | null;
  readonly line: WrittenLine & { readonly arrivalWindow: string };
}

/** What an event's record says to its suppliers now. */
export interface EventLines {
  readonly guests: WrittenLine;
  readonly meals: WrittenLine;
  /** How many guests need what, by the plan the lines were read with. Null
   *  where there is no such plan, or where its numbers cannot be read. */
  readonly dietary: WrittenLine | null;
  /** For the office alone: the needs that more guests are counted for than come. */
  readonly dietaryAboveGuests: string | null;
  readonly arrivals: readonly OfferedArrival[];
}

// -- Which part of the day is a meal ------------------------------------------

const EATING_OR_DRINKING = /\b(?:breakfast|brunch|lunch|luncheon|dinner|supper|teas?|coffees?|canap(?:e|\u00e9)s?|buffet|meal|banquet|feast|food|refreshments|drinks?|cocktails?|champagne|prosecco|fizz|cake|desserts?|barbecue|bbq|hog roast)\b/iu;
/** Work done for a meal, by its name: nobody eats at it. */
const WORK_ON_THE_ROOM = /\b(?:set[ -]?up|setup|resets?|re-?lay|turn[ -]?(?:a?round|over)|flip|clear(?:[ -]?(?:down|up|away))?|strike|delivery|rehearsal|prep(?:aration)?)\b/iu;
/** The template's parts that belong to the venue's own people. */
const VENUE_WORK: ReadonlySet<string> = new Set(["room-flip", "bar-queue", "breakdown"]);

function isVenueWork(part: Pick<DayPart, "templateKey" | "name">): boolean {
  return (part.templateKey !== null && VENUE_WORK.has(part.templateKey) && standardName(part)) || WORK_ON_THE_ROOM.test(part.name);
}

function standardName(part: Pick<DayPart, "templateKey" | "name">): boolean {
  return DEFAULT_EVENT_PHASE_TEMPLATE.some((entry) => entry.key === part.templateKey && entry.label === part.name.trim());
}

/** Whether people eat or drink at this part: the template's dinner, or a part
 *  whose name says so. One that cannot be told is not called a meal. */
export function isMealPart(part: Pick<DayPart, "templateKey" | "name">): boolean {
  if (isVenueWork(part)) return false;
  return part.templateKey === "dinner" || EATING_OR_DRINKING.test(part.name);
}

/** A part's number of guests where it is one of its own: every part starts
 *  with the event's number, and follows it (event-numbers.ts). */
function ownNumber(part: DayPart, event: ReturnType<typeof eventNumbersOf>): number | null {
  const { guestCount } = part;
  return guestCount === null || guestCount === 0 || guestCount === event.headcountExpected || guestCount === event.headcountGuaranteed
    ? null : guestCount;
}

/** Whether anybody has given this part a time, a number or a name of its own.
 *  Every new event starts with the template's parts, a dinner among them,
 *  whatever it is for: on their own they say nothing about the day. */
function isWorkedOn(part: DayPart, event: ReturnType<typeof eventNumbersOf>): boolean {
  return part.startsAt !== null || ownNumber(part, event) !== null || !standardName(part);
}

// -- Words --------------------------------------------------------------------

/** A stored zone that no clock knows must not cost the supplier their page. */
function zoneOrVenueDefault(timeZone: string): string {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone });
    return timeZone;
  } catch {
    return "Europe/London";
  }
}

function clock(at: Date, timeZone: string): string {
  return at.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone });
}

function day(at: Date, timeZone: string): string {
  return at.toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", timeZone });
}

/** The day, where it is not the one that the pass gives as the event's. */
function otherDay(at: Date, eventStartsAt: Date | null, timeZone: string): string | null {
  const said = day(at, timeZone);
  return eventStartsAt !== null && day(eventStartsAt, timeZone) === said ? null : said;
}

function guests(count: number): string {
  return `${String(count)} ${count === 1 ? "guest" : "guests"}`;
}

/** The venue's own words, cut to `max` characters and kept inside the rule on claims (SafeOpsTextSchema). */
function venueWords(text: string, max: number): string {
  const said = safePlanningLanguage(text).replace(/\s+/gu, " ").trim();
  const characters = Array.from(said);
  return characters.length <= max ? said : `${characters.slice(0, max - 1).join("").trimEnd()}\u2026`;
}

function mark(facts: CanonicalJsonValue): string {
  return createHash("sha256").update(stableCanonicalJson(facts), "utf8").digest("hex").slice(0, 16);
}

/**
 * How many guests: what the client pays for at least and what the venue works
 * to (event-numbers.ts). Never the chairs in a plan, nor what the room is laid
 * for, which is often a few more than come.
 */
export function guestsLine(event: Parameters<typeof eventNumbersOf>[0]): WrittenLine {
  const { headcountGuaranteed: guaranteed, headcountExpected: expected } = eventNumbersOf(event);
  const detail = guaranteed === null
    ? expected === null
      ? "The number of guests is not recorded yet. Ask the venue before you order."
      : `About ${guests(expected)} expected. The final number is not settled yet.`
    : expected === null || expected === guaranteed
      ? `${guests(guaranteed)}, guaranteed.`
      : `${guests(guaranteed)} guaranteed, about ${String(expected)} expected.`;
  return {
    kind: "guests", title: SUPPLIER_PASS_LINE_TITLES.guests, detail, arrivalWindow: null,
    sourceRef: `event.guests#${mark({ guaranteed, expected })}`,
  };
}

/** The most guests the record speaks of: more may be guaranteed than expected, or the other way round. */
function mostGuests(event: Parameters<typeof eventNumbersOf>[0]): number | null {
  const { headcountGuaranteed: guaranteed, headcountExpected: expected } = eventNumbersOf(event);
  return guaranteed === null || expected === null ? guaranteed ?? expected : Math.max(guaranteed, expected);
}

/** As many parts as a page can say in one breath; a day has a handful. */
const MOST_PARTS = 20;

/**
 * When guests arrive, and each part of the day at which they eat or drink, by
 * the name the venue gave it. Where the record does not say which part is a
 * meal, every part that has a time, and that is no work of the venue's own.
 * A part with a number of guests of its own says it.
 */
export function mealsLine(input: {
  readonly parts: readonly DayPart[];
  readonly event: Parameters<typeof eventNumbersOf>[0];
  /** The day the pass itself gives as the event's, by its Diary bookings. */
  readonly eventStartsAt: Date | null;
  readonly timeZone: string;
}): WrittenLine {
  const timeZone = zoneOrVenueDefault(input.timeZone);
  const numbers = eventNumbersOf(input.event);
  const workedOn = input.parts.some((part) => isWorkedOn(part, numbers));
  const arrival = input.parts.find((part) => part.templateKey === "arrival" && part.startsAt !== null) ?? null;
  const meals = workedOn ? input.parts.filter(isMealPart) : [];
  const timed = input.parts.filter((part) => part.startsAt !== null && part !== arrival && !isVenueWork(part));
  const listed = (meals.length > 0 ? meals.filter((part) => part !== arrival) : timed)
    .map((part, index) => ({ part, index }))
    // In the order they happen; one with no time keeps its place in the venue's own order, after those.
    .sort((a, b) => (a.part.startsAt?.getTime() ?? Infinity) - (b.part.startsAt?.getTime() ?? Infinity) || a.index - b.index)
    .slice(0, MOST_PARTS)
    .map(({ part }) => part);

  const when = (at: Date): string => {
    const on = otherDay(at, input.eventStartsAt, timeZone);
    return on === null ? `at ${clock(at, timeZone)}` : `on ${on} at ${clock(at, timeZone)}`;
  };
  const sentence = (part: DayPart): string => {
    const count = ownNumber(part, numbers);
    const name = venueWords(part.name, 100);
    return part.startsAt === null
      ? `${name}${count === null ? "" : `, for ${guests(count)}`}: the time is not set yet.`
      : `${name} ${when(part.startsAt)}${count === null ? "" : `, for ${guests(count)}`}.`;
  };

  const said: string[] = [];
  if (arrival !== null && arrival.startsAt !== null) {
    said.push(standardName(arrival) ? `Guests arrive ${when(arrival.startsAt)}.` : sentence(arrival));
  }
  said.push(...listed.map(sentence));
  if (meals.length === 0) {
    said.push(listed.length > 0
      ? "Which of these is a meal is not recorded. Ask the venue."
      : "No meal times are recorded yet. Ask the venue.");
  }

  const fact = (part: DayPart): CanonicalJsonValue => ({ name: part.name.trim(), at: part.startsAt?.toISOString() ?? null, guests: ownNumber(part, numbers) });
  return {
    kind: "meals",
    title: meals.length === 0 && listed.length > 0 ? SUPPLIER_PASS_LINE_TITLES.parts : SUPPLIER_PASS_LINE_TITLES.meals,
    detail: said.join("\n"),
    arrivalWindow: null,
    sourceRef: `event.meals#${mark({ arrival: arrival === null ? null : fact(arrival), listed: listed.map(fact), known: meals.length > 0 })}`,
  };
}

/** The catering part of a day with a meal, on a pass made by a page from
 *  before these lines: the compiler's words for it are for the venue's people. */
export const ASK_ABOUT_THE_MEAL = "The number of guests and the times are not on this page. Ask the venue for both before you order.";

/**
 * How many guests need what (supplier-dietary-line.ts in @omnitwin/types has
 * the words). That there are notes besides stands in the open in the source:
 * the pass over old notes finds the lines by it, once the plan has none left
 * (dietary-retention.ts).
 */
export function dietaryLine(facts: SupplierDietaryFacts): WrittenLine {
  const { vegetarian, vegan, glutenFree, nutFree, halal, kosher } = facts.counts;
  return {
    kind: "dietary",
    title: SUPPLIER_PASS_LINE_TITLES.dietary,
    detail: supplierDietaryDetail(facts),
    arrivalWindow: null,
    sourceRef: `${facts.notes ? DIETARY_WITH_NOTES : DIETARY_COUNTS}#${mark({ vegetarian, vegan, glutenFree, nutFree, halal, kosher, notes: facts.notes })}`,
  };
}

/** What the source of a line with the plan's counts begins with. An API from
 *  before them does not know this source, and shows the line as a part of the
 *  plan. Were it `plan.dietary` with a mark, that API would tell both sides
 *  that the record no longer has it. */
const DIETARY_COUNTS = "plan.dietary.counts";

/** The same where the line says that there are notes besides. */
export const DIETARY_WITH_NOTES = `${DIETARY_COUNTS}+notes`;

/** What a caterer is told on a pass made by a page that has not shown the
 *  numbers to anybody: that there are needs, and to ask. */
export const DIETARY_LINE: WrittenLine = {
  kind: "dietary",
  title: SUPPLIER_PASS_LINE_TITLES.dietary,
  detail: "The venue has dietary needs on record. They are not on this page: ask for the numbers before you order.",
  arrivalWindow: null,
  sourceRef: "plan.dietary",
};

/** supplier_coordination_pack_items.arrival_window. */
const LONGEST_WINDOW = 120;

/** When this supplier is due, and by which door, as the Day Board has it. */
export function arrivalLine(
  arrival: Pick<EventArrival, "id" | "arrivesAt" | "leavesBy" | "entrance" | "room">,
  eventStartsAt: Date | null,
  zone: string,
): OfferedArrival["line"] {
  const timeZone = zoneOrVenueDefault(zone);
  const on = otherDay(arrival.arrivesAt, eventStartsAt, timeZone);
  const time = clock(arrival.arrivesAt, timeZone);
  const door = arrival.entrance === null ? "" : venueWords(arrival.entrance, 100);
  const room = venueWords(arrival.room, 200);
  const window = [on, time].filter((part) => part !== null).join(", ");
  const withDoor = door === "" ? window : `${window}, ${door}`;
  const leavesOn = arrival.leavesBy === null || day(arrival.leavesBy, timeZone) === day(arrival.arrivesAt, timeZone)
    ? null : day(arrival.leavesBy, timeZone);
  return {
    kind: "arrival",
    title: SUPPLIER_PASS_LINE_TITLES.arrival,
    detail: [
      `Arrive${on === null ? "" : ` on ${on}`} at ${time}.`,
      ...(door === "" ? [] : [`Door: ${door}.`]),
      ...(room === "" ? [] : [`Room: ${room}.`]),
      ...(arrival.leavesBy === null ? [] : [`Leave by ${clock(arrival.leavesBy, timeZone)}${leavesOn === null ? "" : ` on ${leavesOn}`}.`]),
    ].join("\n"),
    arrivalWindow: withDoor.length <= LONGEST_WINDOW ? withDoor : window,
    sourceRef: `day_board.arrival:${arrival.id}#${mark({
      arrivesAt: arrival.arrivesAt.toISOString(), leavesBy: arrival.leavesBy?.toISOString() ?? null, door, room,
    })}`,
  };
}

// -- Reading them back --------------------------------------------------------

const LINE_SOURCE = /^(?:event\.(guests|meals)|(plan\.dietary(?:\.counts(?:\+notes)?)?)|day_board\.arrival:([0-9a-f-]{36}))(?:#([0-9a-f]{16}))?$/u;

/** Which of these lines an item of a pass is, or null for a part copied from the plan. */
export function lineOf(sourceRef: string | null): {
  readonly kind: SupplierPassLineKind;
  readonly arrivalId: string | null;
  readonly mark: string | null;
} | null {
  const found = LINE_SOURCE.exec(sourceRef ?? "");
  if (found === null) return null;
  const [, fromEvent, dietary, arrivalId, written] = found;
  const kind: SupplierPassLineKind = fromEvent === "guests" ? "guests" : fromEvent === "meals" ? "meals" : dietary !== undefined ? "dietary" : "arrival";
  return { kind, arrivalId: arrivalId ?? null, mark: written ?? null };
}

/** Whether a dietary line says that there are notes, and gives no number. */
function onlyNotes(line: WrittenLine): boolean {
  return line.sourceRef.startsWith(`${DIETARY_WITH_NOTES}#`) && readSupplierDietaryDetail(line.detail) === null;
}

/**
 * What the record says now in place of one of a pass's lines, or null where it
 * still says the same. An arrival no longer on the Day Board says nothing now.
 */
export function lineChange(
  item: { readonly title: string; readonly detail: string; readonly sourceRef: string | null },
  now: EventLines,
): SupplierPassLineChanged | null {
  const line = lineOf(item.sourceRef);
  if (line === null) return null;
  if (line.kind === "dietary") {
    // With no plan to go by, nobody can say that it moved. A line from before
    // the numbers says that there are needs and to ask, and that still holds
    // where the plan has notes and not one number.
    if (now.dietary === null || (line.mark === null && onlyNotes(now.dietary))) return null;
  } else if (line.mark === null) return null;
  const current: WrittenLine | null = line.kind === "guests" ? now.guests
    : line.kind === "meals" ? now.meals : line.kind === "dietary" ? now.dietary
      : now.arrivals.find((arrival) => arrival.id === line.arrivalId)?.line ?? null;
  if (current !== null && (lineOf(current.sourceRef)?.mark === line.mark || current.detail === item.detail)) return null;
  return { kind: line.kind, title: item.title, said: item.detail, now: current?.detail ?? null };
}

/**
 * The lines a chosen part of the plan brings with it, and whether they stand
 * in place of its own words. The compiler writes a catering part in words for
 * the venue's own people, who can open the sheet that they point to.
 *
 * A catering part brings how many need what, whichever way it came to be on
 * the plan, and no other part ever does. Where the numbers have been shown to
 * nobody (`lines.dietary` is null) a plan with dietary notes says to ask.
 */
export function linesForPart(
  part: { readonly category: string; readonly sourceRef: string | null },
  lines: Pick<EventLines, "guests" | "meals" | "dietary">,
): { readonly lines: readonly WrittenLine[]; readonly inPlaceOfItsWords: boolean } | null {
  if (part.category.trim().toLowerCase() !== "catering") return null;
  const fromNotes = part.sourceRef === DIETARY_NOTES_SOURCE;
  const dietary = lines.dietary ?? (fromNotes ? DIETARY_LINE : null);
  return {
    lines: [lines.guests, lines.meals, ...(dietary === null ? [] : [dietary])],
    inPlaceOfItsWords: fromNotes || part.sourceRef === DAY_WITH_A_MEAL_SOURCE,
  };
}

/** What the event's record says to its suppliers now; null when the venue has no such event. */
export async function readEventLines(
  db: Database,
  input: {
    readonly eventId: string;
    readonly venueId: string;
    readonly eventStartsAt: Date | null;
    /** The compiled plan to read the dietary needs from: the one a pass is
     *  being made from, or the one that stands for the event now. */
    readonly handoffPackId: string | null;
  },
): Promise<EventLines | null> {
  const [event] = await db.select({
    guestCount: events.guestCount,
    headcountGuaranteed: events.headcountGuaranteed,
    headcountExpected: events.headcountExpected,
    headcountSetFor: events.headcountSetFor,
    timeZone: venues.timezone,
  })
    .from(events)
    .innerJoin(venues, eq(venues.id, events.venueId))
    .where(and(eq(events.id, input.eventId), eq(events.venueId, input.venueId), isNull(events.deletedAt)))
    .limit(1);
  if (event === undefined) return null;
  const parts = await db.select({
    templateKey: eventPhases.templateKey,
    name: eventPhases.name,
    startsAt: eventPhases.startsAt,
    guestCount: eventPhases.guestCount,
  })
    .from(eventPhases)
    .where(eq(eventPhases.eventId, input.eventId))
    .orderBy(asc(eventPhases.sortOrder), asc(eventPhases.id));
  const arrivals = await listEventArrivals(db, { id: input.eventId, venueId: input.venueId });
  const needs = input.handoffPackId === null ? null : await readPlanDietaryFacts(db, input.handoffPackId);
  return {
    dietary: needs === null ? null : dietaryLine(needs),
    dietaryAboveGuests: needs === null ? null : dietaryNeedsAboveGuests(needs.counts, mostGuests(event)),
    guests: guestsLine(event),
    meals: mealsLine({ parts, event, eventStartsAt: input.eventStartsAt, timeZone: event.timeZone }),
    arrivals: arrivals.map((arrival) => ({
      id: arrival.id,
      supplierName: arrival.supplierName,
      category: arrival.category,
      line: arrivalLine(arrival, input.eventStartsAt, event.timeZone),
    })),
  };
}
