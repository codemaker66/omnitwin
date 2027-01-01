import { and, asc, desc, eq, inArray, isNotNull, or } from "drizzle-orm";
import {
  dietaryNeedsAboveGuests,
  needsInOneRow,
  readSupplierDietaryDetail,
  supplierDietaryNeeds,
  supplierTrade,
  withPlanSaid,
  type SupplierDietaryFacts,
  type SupplierPassEventLines,
  type SupplierPassSummary,
  type SupplierTrade,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { configurations, configurationSheetSnapshots, eventConfigurationLinks, handoffPacks, spaces } from "../db/schema.js";
import { STANDING_HANDOFF_PACK_STATUSES } from "./newest-handoff-pack.js";
import { detailsSincePlan, dietaryFactsOf, planDietaryCounts, planHasDietaryNotes, wordsElsewhereInPlan } from "./plan-dietary-facts.js";
import { DIETARY_LINE, DIETARY_NOTES_SOURCE, DIETARY_WITH_NOTES, dietaryLine, lineOf, venueWords, zoneOrVenueDefault, type WrittenLine } from "./supplier-pass-lines.js";

// ---------------------------------------------------------------------------
// Whose numbers a pass gives, and whether they still stand.
//
// How many guests need what is written on a layout, and an event can have
// several. Two rooms are never added up, and none stands in for another: the
// dinner in one, the drinks in the other. Everybody who reads the numbers is
// told which room they are for and that the other has a plan of its own.
//
// One room can have several approved plans on an event as well: a second one
// takes the place of the first, or the drinks follow the dinner. Nothing on
// record says which, so nobody guesses. A pass gives the needs of the plan it
// was made from, and names every other plan of the room that has other needs:
// the caterer is asked to ask, the office to choose. A layout that was put
// away or deleted is off the event.
//
// An approved layout is never approved again, but its Event details can still
// be changed. What was written there since is not the plan's, and no number of
// it is given: the caterer is told that there is more, and whom to ask.
//
// The line goes to a caterer alone. The trade on file says who is one
// (supplier-trade.ts in @omnitwin/types); where it cannot tell, the office is
// asked. A yes is kept by the pass itself: it has the line that only a yes
// writes.
// ---------------------------------------------------------------------------

/** A sheet of a layout, as far as a caterer or the office is told of it. */
interface PlanSheet {
  readonly id: string;
  readonly approvedAt: Date | null;
  /** Null where its counts cannot be read. */
  readonly facts: SupplierDietaryFacts | null;
  /** Where else the plan has words that nobody has read for an allergy. */
  readonly wordsElsewhere: readonly string[];
}

interface LayoutPlan {
  readonly configId: string;
  readonly spaceId: string;
  /** The room's name, or null where it has none. */
  readonly room: string | null;
  /** False once it was put away or deleted. */
  readonly onTheEvent: boolean;
  /** The sheet behind the layout's newest standing pack of this event. */
  readonly compiled: PlanSheet | null;
  /** Its newest approved sheet, compiled or not. */
  readonly approved: PlanSheet | null;
  /** What its Event details have that they had not when that sheet was approved. */
  readonly since: { readonly needs: boolean; readonly words: readonly string[] };
}

export interface EventPlans {
  readonly layouts: readonly LayoutPlan[];
  readonly timeZone: string;
}

/** The plans of an event's layouts: of those it is linked to, and of those that a pack of it was compiled from. */
export async function readEventPlans(
  db: Database,
  event: { readonly eventId: string; readonly venueId: string; readonly timeZone: string },
): Promise<EventPlans> {
  const ofTheEvent = and(eq(handoffPacks.eventId, event.eventId), inArray(handoffPacks.status, [...STANDING_HANDOFF_PACK_STATUSES]));
  const layouts = await db.select({
    configId: configurations.id, spaceId: configurations.spaceId, deletedAt: configurations.deletedAt, reviewStatus: configurations.reviewStatus, room: spaces.name,
  })
    .from(configurations)
    .leftJoin(spaces, eq(spaces.id, configurations.spaceId))
    .where(and(eq(configurations.venueId, event.venueId), or(
      inArray(configurations.id, db.select({ id: handoffPacks.configId }).from(handoffPacks).where(ofTheEvent)),
      inArray(configurations.id, db.select({ id: eventConfigurationLinks.configurationId }).from(eventConfigurationLinks)
        .where(eq(eventConfigurationLinks.eventId, event.eventId))),
    )))
    .orderBy(asc(spaces.name), asc(configurations.id));
  if (layouts.length === 0) return { layouts: [], timeZone: event.timeZone };

  const ids = layouts.map((layout) => layout.configId);
  // The newest of each by the rules of newest-handoff-pack.ts and of the compiler.
  const compiled = await db.selectDistinctOn([handoffPacks.configId], { configId: handoffPacks.configId, sheetId: handoffPacks.snapshotId })
    .from(handoffPacks)
    .where(and(ofTheEvent, inArray(handoffPacks.configId, ids)))
    .orderBy(handoffPacks.configId, desc(handoffPacks.compiledAt), desc(handoffPacks.id));
  const approved = await db.selectDistinctOn([configurationSheetSnapshots.configurationId], {
    configId: configurationSheetSnapshots.configurationId, sheetId: configurationSheetSnapshots.id,
  })
    .from(configurationSheetSnapshots)
    .where(and(inArray(configurationSheetSnapshots.configurationId, ids), isNotNull(configurationSheetSnapshots.approvedAt)))
    .orderBy(configurationSheetSnapshots.configurationId, desc(configurationSheetSnapshots.version));
  const sheetIds = [...new Set([...compiled, ...approved].map((row) => row.sheetId))];
  const sheets = sheetIds.length === 0 ? [] : await db.select({
    id: configurationSheetSnapshots.id,
    approvedAt: configurationSheetSnapshots.approvedAt,
    counts: planDietaryCounts(configurationSheetSnapshots.payload),
    notes: planHasDietaryNotes(configurationSheetSnapshots.payload),
    ...wordsElsewhereInPlan(configurationSheetSnapshots.payload),
    ...detailsSincePlan(configurations.metadata, configurationSheetSnapshots.payload),
  })
    .from(configurationSheetSnapshots)
    .innerJoin(configurations, eq(configurations.id, configurationSheetSnapshots.configurationId))
    .where(inArray(configurationSheetSnapshots.id, sheetIds));
  const sheetOf = (rows: readonly { readonly configId: string; readonly sheetId: string }[], configId: string): PlanSheet | null => {
    const sheet = sheets.find((entry) => entry.id === rows.find((row) => row.configId === configId)?.sheetId);
    return sheet === undefined ? null : {
      id: sheet.id,
      approvedAt: sheet.approvedAt,
      facts: dietaryFactsOf(sheet),
      wordsElsewhere: [
        ...(sheet.specialInstructions ? ["special instructions"] : []),
        ...(sheet.accessNotes ? ["access notes"] : []),
        ...(sheet.seatNames ? ["names on seats"] : []),
      ],
    };
  };
  return {
    timeZone: event.timeZone,
    layouts: layouts.map((layout) => {
      const sheet = sheetOf(approved, layout.configId);
      const now = sheets.find((entry) => entry.id === sheet?.id);
      return {
        configId: layout.configId,
        spaceId: layout.spaceId,
        room: layout.room === null || layout.room.trim() === "" ? null : venueWords(layout.room, 100),
        onTheEvent: layout.deletedAt === null && layout.reviewStatus !== "archived",
        compiled: sheetOf(compiled, layout.configId),
        approved: sheet,
        since: {
          needs: now?.needsSince === true,
          words: [...(now?.specialInstructionsSince === true ? ["special instructions"] : []), ...(now?.accessNotesSince === true ? ["access notes"] : [])],
        },
      };
    }),
  };
}

// -- Who may be given the numbers ---------------------------------------------

/** Whether a holder feeds the guests: by the trade on file, and where that
 *  cannot tell, by the office's answer. Without one nobody guesses. */
export function holderTrade(onFile: string | null, answer: boolean | undefined): SupplierTrade {
  const trade = supplierTrade(onFile);
  return trade !== "untold" || answer === undefined ? trade : answer ? "caterer" : "other";
}

/** Whether a line gives a caterer the needs of a plan, and not only the word that there are some. */
export function givesNeeds(sourceRef: string | null): boolean {
  const line = lineOf(sourceRef);
  return line !== null && line.kind === "dietary" && line.mark !== null;
}

/**
 * The dietary line that a catering part brings, or null for none.
 *
 * `asked`: the page has shown the needs by number. One from before them gets
 * the word that there are needs, and to ask.
 * `written`: needs stand in the event's details now, which can be later than
 * the plan that was approved. Where that plan has none to tell of, the line
 * says that there are needs, and never that nothing is filled in.
 */
export function dietaryLineFor(
  part: { readonly sourceRef: string | null },
  needs: { readonly asked: boolean; readonly holder: SupplierTrade; readonly facts: SupplierDietaryFacts | null; readonly written: boolean },
): WrittenLine | null {
  const { facts, written } = needs;
  const known = part.sourceRef === DIETARY_NOTES_SOURCE || written;
  if (!needs.asked) return known ? DIETARY_LINE : null;
  if (needs.holder === "other") return null;
  // Counts that cannot be read are some that nobody can give.
  const inPlan = facts === null || facts.notes || supplierDietaryNeeds(facts.counts).length > 0;
  if (needs.holder === "untold") return known || inPlan ? DIETARY_LINE : null;
  return facts === null || (written && !inPlan) ? DIETARY_LINE : dietaryLine(facts);
}

// -- Words --------------------------------------------------------------------

function together(things: readonly string[]): string {
  return things.length < 2 ? things.join("") : `${things.slice(0, -1).join(", ")} and ${things.at(-1) ?? ""}`;
}

/** "the Grand Hall", whether or not the venue writes the article in the name. */
function theRoom(room: string | null): string {
  return room === null ? "another room" : `the ${room.replace(/^the\s+/iu, "")}`;
}

function capital(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

/** "Tue 2 March", on the venue's clock. */
function dayOf(at: Date, timeZone: string): string {
  return at.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "long", timeZone: zoneOrVenueDefault(timeZone) });
}

/** Which plan the needs are from. Never that they stand "now": a plan can be older than what is being changed. */
function fromPlan(room: string | null, approvedAt: Date | null, timeZone: string): string {
  if (approvedAt === null) return room === null ? "From the approved plan." : `From the approved plan for ${theRoom(room)}.`;
  const on = `approved on ${dayOf(approvedAt, timeZone)}`;
  return room === null ? `From the plan ${on}.` : `From the plan for ${theRoom(room)}, ${on}.`;
}

/** The other rooms of the event that have a plan. */
function otherRooms(plans: EventPlans, own: LayoutPlan | undefined): readonly (string | null)[] {
  const others = plans.layouts.filter((layout) => own !== undefined && layout.spaceId !== own.spaceId && layout.onTheEvent && (layout.compiled !== null || layout.approved !== null));
  return [...new Set(others.map((layout) => layout.room))];
}

const theirPlans = (rooms: readonly (string | null)[]): string =>
  `${capital(together(rooms.map(theRoom)))} ${rooms.length === 1 ? "has its own plan" : "have their own plans"}`;

// -- What has become of the needs since ---------------------------------------

interface PlanOfTheRoom {
  readonly layout: LayoutPlan;
  readonly sheet: PlanSheet;
  readonly approvedAt: Date;
}

interface Standing {
  /** The layout that the pass was made from was put away or deleted, and no plan of its room has the needs that the pass gives. */
  readonly takenOff: boolean;
  /** Every other plan of the room that has needs which the pass does not give, the newest first. */
  readonly others: readonly PlanOfTheRoom[];
  /** A plan of the room that was approved later and has nothing under dietary needs. */
  readonly silent: PlanOfTheRoom | null;
  /** Other needs were written in the Event details of its own plan since. */
  readonly since: boolean;
}

const markOf = (facts: SupplierDietaryFacts): string | null => lineOf(dietaryLine(facts).sourceRef)?.mark ?? null;
const hasNumbers = (facts: SupplierDietaryFacts | null | undefined): boolean => facts !== null && facts !== undefined && supplierDietaryNeeds(facts.counts).length > 0;
/** Counts that cannot be read are some. */
const hasNeeds = (facts: SupplierDietaryFacts | null): boolean => facts === null || facts.notes || hasNumbers(facts);

/** The approved plans of a layout's room that are on the event, the newest first. */
function plansOfTheRoom(plans: EventPlans, own: LayoutPlan): readonly PlanOfTheRoom[] {
  return plans.layouts
    .flatMap((layout): readonly PlanOfTheRoom[] => layout.onTheEvent && layout.spaceId === own.spaceId && layout.approved !== null && layout.approved.approvedAt !== null
      ? [{ layout, sheet: layout.approved, approvedAt: layout.approved.approvedAt }] : [])
    .sort((a, b) => b.approvedAt.getTime() - a.approvedAt.getTime());
}

/** `mark`: of the needs that the pass gives, or null where it gives none. */
function standingOf(plans: EventPlans, made: MadeFrom, mark: string | null): Standing {
  const own = plans.layouts.find((entry) => entry.configId === made.configId);
  if (own === undefined) return { takenOff: false, others: [], silent: null, since: false };
  // The plan that the pass is made from is no other plan, whatever became of its own layout's needs.
  const ofTheRoom = plansOfTheRoom(plans, own)
    .filter(({ layout, approvedAt }) => layout !== own || (made.approvedAt !== null && approvedAt.getTime() !== made.approvedAt.getTime()));
  const same = ({ sheet }: PlanOfTheRoom): boolean => sheet.facts !== null && markOf(sheet.facts) === mark;
  const writtenSince = ({ layout }: PlanOfTheRoom): boolean => layout !== own && layout.since.needs;
  return {
    takenOff: !own.onTheEvent && !ofTheRoom.some(same),
    others: ofTheRoom.filter((plan) => writtenSince(plan) || (hasNeeds(plan.sheet.facts) && !same(plan))),
    silent: ofTheRoom.find((plan) => isAfter(plan, made.approvedAt) && !hasNeeds(plan.sheet.facts) && !same(plan) && !writtenSince(plan)) ?? null,
    since: own.onTheEvent && own.since.needs,
  };
}

const isAfter = (plan: PlanOfTheRoom, at: Date | null): boolean => at === null || plan.approvedAt.getTime() > at.getTime();

/** The needs that a line gives. */
const needsOn = (line: { readonly detail: string }): readonly string[] => readSupplierDietaryDetail(line.detail)?.needs ?? [];

/** "A newer plan for the Grand Hall, approved on Fri 5 March," */
function planByItsDay(plan: PlanOfTheRoom, made: MadeFrom, timeZone: string): string {
  const { room } = plan.layout;
  return `${isAfter(plan, made.approvedAt) ? "A newer" : "An earlier"} plan${room === null ? "" : ` for ${theRoom(room)}`}, approved on ${dayOf(plan.approvedAt, timeZone)},`;
}

/** What another plan of the room holds, and only what the line does not already say. */
function otherWords(line: { readonly detail: string; readonly sourceRef: string | null }, other: PlanOfTheRoom, made: MadeFrom, timeZone: string): string {
  const plan = planByItsDay(other, made, timeZone);
  const more = other.layout.since.needs ? " The venue has written other needs since that plan was approved." : "";
  const { facts } = other.sheet;
  if (facts === null) return `${plan} has dietary needs that could not be read.${more}`;
  if (!hasNeeds(facts)) return `${plan} had nothing filled in under dietary needs, and the venue has written some since.`;
  const had = needsOn(line);
  const has = supplierDietaryNeeds(facts.counts);
  const hadNotes = (line.sourceRef ?? "").startsWith(`${DIETARY_WITH_NOTES}#`);
  if (has.length === 0 && (had.length > 0 || !hadNotes)) return `${plan} has no numbers, but written notes, and they can be about allergies.${more}`;
  if (needsInOneRow(had) === needsInOneRow(has)) {
    return `${plan} has the same ${facts.notes === hadNotes ? "needs" : facts.notes ? "numbers, and written notes besides: they can be about allergies" : "numbers, and no written notes"}.${more}`;
  }
  return `${plan} says: ${needsInOneRow(has)}.${facts.notes ? " It has written notes too, and they can be about allergies." : ""}${more}`;
}

/** The plans named one by one, and no list without an end. */
const MOST_NAMED = 4;
function namedPlans(line: { readonly detail: string; readonly sourceRef: string | null }, others: readonly PlanOfTheRoom[], made: MadeFrom, timeZone: string): readonly string[] {
  const more = others.length - MOST_NAMED;
  return [
    ...others.slice(0, MOST_NAMED).map((other) => otherWords(line, other, made, timeZone)),
    ...(more <= 0 ? [] : [`${String(more)} more ${more === 1 ? "plan" : "plans"} of the room ${more === 1 ? "has" : "have"} other dietary needs.`]),
  ];
}

const silentWords = (silent: PlanOfTheRoom, made: MadeFrom, timeZone: string): string => `${planByItsDay(silent, made, timeZone)} has nothing filled in under dietary needs.`;

// -- What each reader is told -------------------------------------------------

interface DietaryItem {
  readonly title: string;
  readonly detail: string;
  readonly sourceRef: string | null;
}

export interface MadeFrom {
  readonly configId: string;
  readonly approvedAt: Date | null;
}

/** What is said beside the needs, for whoever reads them: which plan they are
 *  from, that other rooms have theirs, that the room had another one before,
 *  and what the venue wrote since. */
function planSaid(line: { readonly detail: string; readonly sourceRef: string | null }, made: MadeFrom, plans: EventPlans): readonly string[] {
  const own = plans.layouts.find((entry) => entry.configId === made.configId);
  const rooms = otherRooms(plans, own);
  const { others, since, takenOff } = standingOf(plans, made, lineOf(line.sourceRef)?.mark ?? null);
  const before = takenOff ? [] : others.filter((other) => !isAfter(other, made.approvedAt));
  return [
    fromPlan(own?.room ?? null, made.approvedAt, plans.timeZone),
    ...(rooms.length === 0 ? [] : [`${theirPlans(rooms)}: ask the office about ${rooms.length === 1 ? "it" : "them"}.`]),
    ...(before.length === 0 ? [] : [`${namedPlans(line, before, made, plans.timeZone).join(" ")} Ask the office whether ${before.length === 1 ? "it counts" : "they count"} for you too.`]),
    ...(since ? ["The venue has written other dietary needs since that plan was approved: ask the office for them."] : []),
  ];
}

/** Said where the event's plans could not be read: nobody knows whether the needs still stand. */
export const NOT_COMPARED = "Whether this has changed since could not be checked just now: ask the office before you order.";

/** The dietary line of a pass as its holder reads it, and what the venue has approved since the plan it is from. */
export function dietaryForTheHolder(
  item: DietaryItem, made: MadeFrom, trade: SupplierTrade, plans: EventPlans,
): { readonly detail: string; readonly now: string | null } {
  // Made before the numbers, or for somebody nobody had called the caterer: it says what it said, and to ask.
  if (!givesNeeds(item.sourceRef)) return { detail: item.detail, now: null };
  // The file has been put right since: the numbers are a caterer's.
  if (trade === "other") return { detail: DIETARY_LINE.detail, now: null };

  const { takenOff, others } = standingOf(plans, made, lineOf(item.sourceRef)?.mark ?? null);
  const now = [
    ...(takenOff ? ["The plan that this page was made from has been taken off the event."] : []),
    ...namedPlans(item, others.filter((other) => takenOff || isAfter(other, made.approvedAt)), made, plans.timeZone),
  ];
  return { detail: withPlanSaid(item.detail, planSaid(item, made, plans)), now: now.length === 0 ? null : now.join(" ") };
}

/** What to press, in the words that the Event Day board uses for it. */
const COMPILE = "open Ops in the planner and press \u201cCompile ops handoff pack\u201d";

/** What was written after an approval is in no pass, a fresh one among them. */
const UNTIL_APPROVED = "That stays so until a plan with those needs is approved and they have a pass from it.";

type PassDietary = NonNullable<NonNullable<SupplierPassSummary["eventLines"]>["dietary"]>;

/** The same for the office's list: what there is to look at. What stood already when the pass was made is said beside it and calls nobody. */
export function dietaryForTheList(
  item: DietaryItem | null,
  made: MadeFrom & { /** When the pass was made. */ readonly passAt: Date },
  holder: { readonly onFile: string | null; readonly trade: SupplierTrade; /** The pass has the kitchen's part. */ readonly feeds: boolean },
  plans: EventPlans,
  now: { readonly guests: number | null; /** The layout that a pass made now comes from. */ readonly madeNowFrom: string | null },
): PassDietary {
  const layout = plans.layouts.find((entry) => entry.configId === made.configId);
  const next = plans.layouts.find((entry) => entry.configId === now.madeNowFrom);
  if (item === null || !givesNeeds(item.sourceRef)) {
    return {
      given: false, rooms: null, otherPlanNow: null,
      look: holder.trade === "other" || next?.onTheEvent !== true || !hasNumbers(next.compiled?.facts) ? []
        : item !== null ? ["This pass says only that there are dietary needs. A fresh pass can give a caterer the numbers."]
          : holder.feeds && holder.trade === "caterer" ? ["This pass says nothing of dietary needs. A fresh pass can give a caterer the numbers."] : [],
    };
  }
  // Their page says only to ask (dietaryForTheHolder), so nothing that stands beside numbers is said of it.
  if (holder.trade === "other" && holder.onFile !== null) {
    return { given: true, rooms: null, otherPlanNow: null, look: [`They are on file as ${venueWords(holder.onFile, 80)}, so their page does not give the numbers.`] };
  }
  const room = layout?.room ?? null;
  const rooms = otherRooms(plans, layout);
  const { takenOff, others, silent, since } = standingOf(plans, made, lineOf(item.sourceRef)?.mark ?? null);
  const news = others.filter((other) => takenOff || isAfter(other, made.passAt));
  const writtenSince = others.filter((other) => !news.includes(other) && other.layout.since.needs);
  const known = others.filter((other) => !news.includes(other) && !other.layout.since.needs);
  const above = dietaryNeedsAboveGuests(needsOn(item), now.guests);
  // A pass made now is made from the plan compiled last.
  const from = next?.onTheEvent === true && next.spaceId === layout?.spaceId ? next.compiled?.approvedAt ?? null : null;
  const fresh = from === null ? `Make a fresh pass from the plan that is for them: ${COMPILE} on it first.`
    : `Make a fresh pass from the plan that is for them. One made now comes from the plan approved on ${dayOf(from, plans.timeZone)}: for another, ${COMPILE} on that one first.`;
  return {
    given: true,
    rooms: rooms.length === 0 && known.length === 0 && silent === null ? null : [
      room === null ? "It gives the needs of one plan." : `Its dietary needs are for ${theRoom(room)}.`,
      ...(rooms.length === 0 ? [] : [`${theirPlans(rooms)}.`]),
      ...namedPlans(item, known, made, plans.timeZone),
      ...(known.length === 0 ? [] : ["Their page says so too, and to ask you."]),
      ...(silent === null ? [] : [silentWords(silent, made, plans.timeZone)]),
    ].join(" "),
    look: [
      ...(takenOff ? [`The plan that this pass was made from has been taken off the event.${news.length === 0 ? ` ${fresh}` : ""}`] : []),
      ...(news.length === 0 ? [] : [`${namedPlans(item, news, made, plans.timeZone).join(" ")} Their page says so, and to ask you. ${fresh}`]),
      ...(writtenSince.length === 0 ? [] : [`${namedPlans(item, writtenSince, made, plans.timeZone).join(" ")} Their page says so, and to ask you. ${UNTIL_APPROVED}`]),
      ...(since ? [`The plan's Event details were given other dietary needs after it was approved. Their page does not give them: it tells them to ask you. ${UNTIL_APPROVED}`] : []),
      ...(above === null ? [] : [`${above} Check the plan, then make a fresh pass.`]),
    ],
    otherPlanNow: next === undefined || layout === undefined || next.spaceId === layout.spaceId || takenOff ? null
      : `Their earlier pass has the needs of ${theRoom(room)}, and this one gives those of ${theRoom(next.room)} in their place. To send ${theRoom(room)}'s, compile that room's handoff pack in the planner first.`,
  };
}

/** A dietary line as the pass for a caterer will have it read, before anybody makes one. */
export function dietaryAsItWillRead(line: WrittenLine, made: MadeFrom, plans: EventPlans): string {
  return givesNeeds(line.sourceRef) ? withPlanSaid(line.detail, planSaid(line, made, plans)) : line.detail;
}

/** What the sheet that makes a pass says beside the needs, for the office alone: what to look at before the press.
 *  `noteChanged`: a line of the compiled plan's sheet was given another note since (noteChangedOn). */
export function dietaryForTheSheet(plans: EventPlans, configId: string, guests: number | null, noteChanged: boolean): NonNullable<SupplierPassEventLines["dietary"]> {
  const layout = plans.layouts.find((entry) => entry.configId === configId);
  const compiled = layout?.compiled ?? null;
  const made = { configId, approvedAt: compiled?.approvedAt ?? null };
  const line = compiled === null || compiled.facts === null ? DIETARY_LINE : dietaryLine(compiled.facts);
  const { takenOff, others, silent, since } = standingOf(plans, made, lineOf(line.sourceRef)?.mark ?? null);
  const above = dietaryNeedsAboveGuests(needsOn(line), guests);
  const rooms = otherRooms(plans, layout);
  return {
    look: [
      ...(takenOff ? [`The plan that this pass is made from has been taken off the event. Make the pass from the plan that is for them: ${COMPILE} on it first.`] : []),
      ...(others.length === 0 ? [] : [`${namedPlans(line, others, made, plans.timeZone).join(" ")} Their page will say so too, and to ask you.${takenOff ? "" : ` If ${others.length === 1 ? "that is the plan" : "one of those is the plan"} for them, ${COMPILE} on it first.`}`]),
      ...(silent === null ? [] : [`${silentWords(silent, made, plans.timeZone)} Check which plan is for them before you make the pass.`]),
      ...(rooms.length === 0 ? [] : [`${theirPlans(rooms)}: ${rooms.length === 1 ? "its" : "their"} dietary needs are not on this pass.`]),
      ...(since ? ["The plan's Event details were given other dietary needs after it was approved. The pass does not give them: it tells the caterer to ask you."] : []),
      ...(above === null ? [] : [`${above} The pass says it as the plan has it, so check the plan first.`]),
      ...(compiled === null || compiled.wordsElsewhere.length === 0 ? []
        : [`Look at the plan's ${together(compiled.wordsElsewhere)} too: an allergy written there is not on the pass.`]),
      ...(layout === undefined || layout.since.words.length === 0 ? []
        : [`The plan's Event details have other ${together(layout.since.words)} since it was approved. Read them too: an allergy written there is not on the pass.`]),
      ...(noteChanged ? ["A note on this plan's sheet was changed after the plan was approved. Read it too: an allergy written there is not on the pass."] : []),
    ],
  };
}
