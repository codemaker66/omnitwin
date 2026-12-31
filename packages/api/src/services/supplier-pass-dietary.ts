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
  type SupplierPassLineChanged,
  type SupplierPassSummary,
  type SupplierTrade,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { configurations, configurationSheetSnapshots, eventConfigurationLinks, handoffPacks, spaces } from "../db/schema.js";
import { STANDING_HANDOFF_PACK_STATUSES } from "./newest-handoff-pack.js";
import { dietaryFactsOf, planDietaryCounts, planHasDietaryNotes, wordsElsewhereInPlan } from "./plan-dietary-facts.js";
import { DIETARY_LINE, DIETARY_NOTES_SOURCE, DIETARY_WITH_NOTES, dietaryLine, lineOf, venueWords, zoneOrVenueDefault, type WrittenLine } from "./supplier-pass-lines.js";

// ---------------------------------------------------------------------------
// Whose numbers a pass gives, and whether they still stand.
//
// How many guests need what is written on a layout, and an event can have
// several: the dinner in one room, the drinks in another. So the line on a
// pass is only ever compared with the plan of the layout that the pass was
// made from. Two layouts are never added up, and none stands in for another:
// where the event has a second plan, everybody who reads the numbers is told
// which room they are for and that there is another.
//
// A pass is made from a compiled plan, and a plan can be approved again
// without being compiled. The newest approval is therefore read as well, and
// where it holds other needs, both sides are told before anybody orders.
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
  /** The room's name, or null where the layout has none. */
  readonly room: string | null;
  readonly onTheEvent: boolean;
  /** The sheet behind the layout's newest standing pack of this event. */
  readonly compiled: PlanSheet | null;
  /** Its newest approved sheet, compiled or not. */
  readonly approved: PlanSheet | null;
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
  const layouts = await db.select({ configId: configurations.id, deletedAt: configurations.deletedAt, room: spaces.name })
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
  })
    .from(configurationSheetSnapshots)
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
    layouts: layouts.map((layout) => ({
      configId: layout.configId,
      room: layout.room === null || layout.room.trim() === "" ? null : venueWords(layout.room, 100),
      onTheEvent: layout.deletedAt === null,
      compiled: sheetOf(compiled, layout.configId),
      approved: sheetOf(approved, layout.configId),
    })),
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
function theRoom(room: string): string {
  return `the ${room.replace(/^the\s+/iu, "")}`;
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

/** The event's other plans, by their rooms: those of other rooms, and whether one is for the same room, or for one with no name. */
function otherPlans(plans: EventPlans, own: Pick<LayoutPlan, "configId" | "room">): { readonly rooms: readonly string[]; readonly another: boolean } {
  const others = plans.layouts.filter((layout) => layout.configId !== own.configId && layout.onTheEvent && (layout.compiled !== null || layout.approved !== null));
  const rooms = [...new Set(others.flatMap((layout) => layout.room === null || layout.room === own.room ? [] : [layout.room]))];
  return { rooms, another: others.some((layout) => layout.room === null || layout.room === own.room) };
}

const theirPlans = (rooms: readonly string[]): string =>
  `${capital(together(rooms.map(theRoom)))} ${rooms.length === 1 ? "has its own plan" : "have their own plans"}`;
const anotherFor = (room: string | null): string => `The event has another plan${room === null ? "" : ` for ${theRoom(room)}`}`;

// -- What has become of the needs since ---------------------------------------

type Standing =
  /** They stand, or there is nothing to go by. */
  | { readonly kind: "stands" }
  /** The layout's newest compiled plan holds others. */
  | { readonly kind: "moved"; readonly to: PlanSheet }
  /** The layout was approved again with others, and not compiled since. */
  | { readonly kind: "approved_again"; readonly to: PlanSheet & { readonly approvedAt: Date } }
  | { readonly kind: "taken_off" };

const markOf = (facts: SupplierDietaryFacts | null): string | null => facts === null ? null : lineOf(dietaryLine(facts).sourceRef)?.mark ?? null;

/** A newer approval of the layout that nobody has compiled and that holds other needs than its newest compiled plan. */
function approvedAgain({ approved, compiled }: LayoutPlan): (PlanSheet & { readonly approvedAt: Date }) | null {
  if (approved === null || approved.approvedAt === null || approved.id === compiled?.id) return null;
  return compiled !== null && markOf(approved.facts) === markOf(compiled.facts) ? null : { ...approved, approvedAt: approved.approvedAt };
}

function standingOf(layout: LayoutPlan | undefined, mark: string | null): Standing {
  if (layout === undefined) return { kind: "stands" };
  if (!layout.onTheEvent) return { kind: "taken_off" };
  const again = approvedAgain(layout);
  // The newest approval says what stands, compiled or not.
  if (again !== null) return markOf(again.facts) === mark ? { kind: "stands" } : { kind: "approved_again", to: again };
  return layout.compiled === null || markOf(layout.compiled.facts) === mark ? { kind: "stands" } : { kind: "moved", to: layout.compiled };
}

/** What is other in a newer approval, for the office and for the holder: its numbers, or only that it has notes. */
function otherIn(to: PlanSheet, had: readonly string[]): { readonly office: string; readonly holder: string } {
  if (to.facts === null || needsInOneRow(supplierDietaryNeeds(to.facts.counts)) !== needsInOneRow(had)) {
    return { office: "with other dietary needs", holder: "and the numbers are being changed" };
  }
  return to.facts.notes
    ? { office: "with written notes that it did not have", holder: "with written notes besides, and they can be about allergies" }
    : { office: "with no written notes any more", holder: "with no written notes any more" };
}

/** The needs that a line gives. */
const needsOn = (line: { readonly detail: string }): readonly string[] => readSupplierDietaryDetail(line.detail)?.needs ?? [];

/** What the newer plan holds, and only what is new of it. */
function movedWords(line: { readonly detail: string; readonly sourceRef: string | null }, to: PlanSheet, timeZone: string): string {
  const plan = to.approvedAt === null ? "The newer plan" : `The plan approved on ${dayOf(to.approvedAt, timeZone)}`;
  if (to.facts === null) return `${plan} has dietary needs that could not be read.`;
  const had = needsOn(line);
  const has = supplierDietaryNeeds(to.facts.counts);
  const hadNotes = (line.sourceRef ?? "").startsWith(`${DIETARY_WITH_NOTES}#`);
  if (needsInOneRow(had) === needsInOneRow(has)) {
    return to.facts.notes
      ? `${plan} has written notes${has.length === 0 ? "" : " besides"}, and they can be about allergies.`
      : `${plan} has ${has.length === 0 ? "" : "the same needs, and "}no written notes any more.`;
  }
  const notes = to.facts.notes && !hadNotes ? " It has written notes too, and they can be about allergies." : "";
  return has.length === 0 ? `${plan} has nothing filled in under dietary needs.${notes}` : `${plan} says: ${needsInOneRow(has)}.${notes}`;
}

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

/** Which plan the needs are from, and that the event has others: beside the needs, for whoever reads them. */
function planSaid(made: MadeFrom, plans: EventPlans): readonly string[] {
  const own = { configId: made.configId, room: plans.layouts.find((entry) => entry.configId === made.configId)?.room ?? null };
  const { rooms, another } = otherPlans(plans, own);
  return [
    fromPlan(own.room, made.approvedAt, plans.timeZone),
    ...(rooms.length === 0 ? [] : [`${theirPlans(rooms)}: ask the office about ${rooms.length === 1 ? "it" : "them"}.`]),
    ...(another ? [`${anotherFor(own.room)}: ask the office which one stands.`] : []),
  ];
}

/** Said where the event's plans could not be read: nobody knows whether the needs still stand. */
export const NOT_COMPARED = "Whether this has changed since could not be checked just now.";

/** The dietary line of a pass as its holder reads it, and what has changed since. */
export function dietaryForTheHolder(
  item: DietaryItem, made: MadeFrom, trade: SupplierTrade, plans: EventPlans,
): { readonly detail: string; readonly now: string | null } {
  const layout = plans.layouts.find((entry) => entry.configId === made.configId);
  if (!givesNeeds(item.sourceRef)) {
    // Made before the numbers, or for somebody nobody had called the caterer:
    // it says what it said. Numbers reach a page only when the office sends one with them.
    const some = layout?.onTheEvent === true && supplierDietaryNeeds(layout.compiled?.facts?.counts ?? NO_COUNTS).length > 0;
    if (trade === "other" || !some) return { detail: item.detail, now: null };
    const send = "the office can send you a fresh page with the numbers on it.";
    return { detail: withPlanSaid(item.detail, [trade === "caterer" ? capital(send) : `If you are the caterer, ${send}`]), now: null };
  }
  // The file has been put right since: the numbers are a caterer's.
  if (trade === "other") return { detail: DIETARY_LINE.detail, now: null };

  const detail = withPlanSaid(item.detail, planSaid(made, plans));
  const standing = standingOf(layout, lineOf(item.sourceRef)?.mark ?? null);
  switch (standing.kind) {
    case "stands": return { detail, now: null };
    case "moved": return { detail, now: movedWords(item, standing.to, plans.timeZone) };
    case "approved_again": return { detail, now: `The plan was approved again on ${dayOf(standing.to.approvedAt, plans.timeZone)}, ${otherIn(standing.to, needsOn(item)).holder}.` };
    case "taken_off": return { detail, now: "The plan that this page was made from has been taken off the event." };
  }
}

const NO_COUNTS = { vegetarian: 0, vegan: 0, glutenFree: 0, nutFree: 0, halal: 0, kosher: 0 };
/** What to press, in the words that the Event Day board uses for it. */
const COMPILE = "In the planner, open Ops and press \u201cCompile ops handoff pack\u201d";

type PassDietary = NonNullable<NonNullable<SupplierPassSummary["eventLines"]>["dietary"]>;

/** The same for the office's list: the line that moved, and what else there is to look at. */
export function dietaryForTheList(
  item: DietaryItem | null,
  made: MadeFrom,
  holder: { readonly onFile: string | null; readonly trade: SupplierTrade },
  plans: EventPlans,
  now: { readonly guests: number | null; /** The layout that a pass made now comes from. */ readonly madeNowFrom: string | null },
): { readonly changed: SupplierPassLineChanged | null; readonly dietary: PassDietary } {
  const layout = plans.layouts.find((entry) => entry.configId === made.configId);
  if (item === null || !givesNeeds(item.sourceRef)) {
    const some = supplierDietaryNeeds(layout?.compiled?.facts?.counts ?? NO_COUNTS).length > 0;
    return { changed: null, dietary: {
      given: false, rooms: null, otherPlanNow: null,
      look: item !== null && some && holder.trade !== "other" ? ["This pass says only that there are dietary needs. A fresh pass can give a caterer the numbers."] : [],
    } };
  }
  const own = { configId: made.configId, room: layout?.room ?? null };
  const { rooms, another } = otherPlans(plans, own);
  const standing = standingOf(layout, lineOf(item.sourceRef)?.mark ?? null);
  const above = dietaryNeedsAboveGuests(needsOn(item), now.guests);
  const thePlan = own.room === null ? "The plan" : `The plan for ${theRoom(own.room)}`;
  const next = plans.layouts.find((entry) => entry.configId === now.madeNowFrom);
  return {
    changed: standing.kind === "moved"
      ? { kind: "dietary", title: item.title, said: item.detail, now: movedWords(item, standing.to, plans.timeZone) } : null,
    dietary: {
      given: true,
      rooms: rooms.length === 0 && !another ? null : [
        own.room === null ? "It gives the needs of one plan." : `Its dietary needs are for ${theRoom(own.room)}.`,
        ...(rooms.length === 0 ? [] : [`${theirPlans(rooms)}.`]),
        ...(another ? [`${anotherFor(own.room)}.`] : []),
      ].join(" "),
      look: [
        ...(standing.kind === "approved_again"
          ? [`${thePlan} was approved again on ${dayOf(standing.to.approvedAt, plans.timeZone)}, ${otherIn(standing.to, needsOn(item)).office}. ${COMPILE}, then make a fresh pass.`] : []),
        ...(standing.kind === "taken_off" ? ["The plan that this pass was made from has been taken off the event. Make a fresh pass from one that stands."] : []),
        ...(above === null ? [] : [`${above} Check the plan, then make a fresh pass.`]),
        ...(holder.trade === "other" && holder.onFile !== null ? [`They are on file as ${venueWords(holder.onFile, 80)}, so their page does not give the numbers.`] : []),
      ],
      otherPlanNow: next === undefined || next.configId === own.configId || standing.kind === "taken_off" ? null
        : next.room !== null && own.room !== null && next.room !== own.room
          ? `Their earlier pass has the needs of ${theRoom(own.room)}, and this one gives those of ${theRoom(next.room)} in their place. To send ${theRoom(own.room)}'s, compile that room's handoff pack in the planner first.`
          : "Their earlier pass was made from another plan of this event. Check that this is the one that stands.",
    },
  };
}

/** A dietary line as the pass for a caterer will have it read, before anybody makes one. */
export function dietaryAsItWillRead(line: WrittenLine, made: MadeFrom, plans: EventPlans): string {
  return givesNeeds(line.sourceRef) ? withPlanSaid(line.detail, planSaid(made, plans)) : line.detail;
}

/** What the sheet that makes a pass says beside the needs, for the office alone: what to look at before the press.
 *  `noteChanged`: a line of the compiled plan's sheet was given another note since (noteChangedOn). */
export function dietaryForTheSheet(plans: EventPlans, configId: string, guests: number | null, noteChanged: boolean): NonNullable<SupplierPassEventLines["dietary"]> {
  const layout = plans.layouts.find((entry) => entry.configId === configId);
  const own = { configId, room: layout?.room ?? null };
  const compiled = layout?.compiled ?? null;
  const again = layout === undefined || compiled === null ? null : approvedAgain(layout);
  const needs = supplierDietaryNeeds(compiled?.facts?.counts ?? NO_COUNTS);
  const above = dietaryNeedsAboveGuests(needs, guests);
  const { rooms, another } = otherPlans(plans, own);
  return {
    look: [
      ...(again === null ? [] : [`This plan was approved again on ${dayOf(again.approvedAt, plans.timeZone)}, ${otherIn(again, needs).office}. ${COMPILE} first, then make the pass.`]),
      ...(rooms.length === 0 ? [] : [`${theirPlans(rooms)}: ${rooms.length === 1 ? "its" : "their"} dietary needs are not on this pass.`]),
      ...(another ? [`${anotherFor(own.room)}. Check that this is the one that stands.`] : []),
      ...(above === null ? [] : [`${above} The pass says it as the plan has it, so check the plan first.`]),
      ...(compiled === null || compiled.wordsElsewhere.length === 0 ? []
        : [`Look at the plan's ${together(compiled.wordsElsewhere)} too: an allergy written there is not on the pass.`]),
      ...(noteChanged ? ["A note on this plan's sheet was changed after the plan was approved. Read it too: an allergy written there is not on the pass."] : []),
    ],
  };
}
