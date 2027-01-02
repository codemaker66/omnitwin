import { and, asc, desc, eq, inArray, isNotNull, or } from "drizzle-orm";
import {
  EARLIER_PLAN,
  dietaryNeedsAboveGuests,
  needsInOneRow,
  supplierDietaryNeeds,
  supplierTrade,
  withPlanSaid,
  type SupplierDietaryFacts,
  type SupplierPassEventLines,
  type SupplierPassSummary,
  type SupplierTrade,
} from "@omnitwin/types";
import type { Database } from "../db/client.js";
import { configurations, configurationSheetSnapshots, handoffPacks, spaces } from "../db/schema.js";
import { layoutsOf } from "./hallkeeper-day-data.js";
import { STANDING_HANDOFF_PACK_STATUSES } from "./newest-handoff-pack.js";
import { allergyNoteDigest, detailsSincePlan, dietaryNumbersOf, pieceNoteDigests, planDietaryCounts, wordsElsewhereInPlan } from "./plan-dietary-facts.js";
import { DIETARY_LINE, DIETARY_NOTES_SOURCE, clock, dietaryLine, lineOf, venueWords, zoneOrVenueDefault, type WrittenLine } from "./supplier-pass-lines.js";

// ---------------------------------------------------------------------------
// Whose numbers a pass gives, and what the event's other plans are to them.
//
// How many guests need what is written on a layout, and an event can have
// several. Two rooms are never added up, and none stands in for another: the
// dinner in one, the drinks in the other. Everybody who reads the numbers is
// told which room they are for and that the other has a plan of its own.
//
// One room can have several approved plans on an event as well: a second one
// takes the place of the first, or the drinks follow the dinner. Nothing on
// record says which, so nobody guesses. A pass gives the needs of the plan it
// was made from, as approved, and every other plan of the room is held against
// them (readingOf). The same numbers and no new note: nothing is said of it.
// Anything else is told, to the caterer, who is asked to ask, and to the
// office, which chooses. The page, the list and the sheet all ask that one
// function, so none can promise what another does not say.
//
// An approved layout is never approved again, but its Event details can still
// be changed. What is written there since is what the plan holds today, and no
// number of it is given: the caterer is told that there is more, and to ask.
//
// The line goes to a caterer alone. The trade on file says who is one
// (supplier-trade.ts in @omnitwin/types); where it cannot tell, the office is
// asked. A yes is kept by the pass itself: it has the line that only a yes
// writes.
// ---------------------------------------------------------------------------

/** What a plan holds: who needs what ("6 vegetarian"), null where that cannot be read, and a digest of each note that can hold an allergy. */
interface PlanNeeds {
  readonly numbers: readonly string[] | null;
  readonly notes: readonly string[];
}

/** A sheet of a layout, as far as a caterer or the office is told of it. */
interface PlanSheet {
  readonly id: string;
  readonly approvedAt: Date | null;
  readonly needs: PlanNeeds;
  /** Where else the plan has words that nobody has read for an allergy. */
  readonly wordsElsewhere: readonly string[];
}

interface LayoutPlan {
  readonly configId: string;
  /** What the venue calls it: for the office alone. */
  readonly name: string;
  readonly spaceId: string;
  /** The room's name, or null where it has none. */
  readonly room: string | null;
  /** False once it was put away or deleted. */
  readonly onTheEvent: boolean;
  /** When it came onto the event, or null where a pack alone says that it is on it. */
  readonly joinedAt: Date | null;
  /** When it was last saved, never before anything that its Event details have. */
  readonly savedAt: Date;
  /** Its approved sheets, the newest first, and any that a pack was compiled from. */
  readonly sheets: readonly PlanSheet[];
  /** The one behind the layout's newest standing pack of this event. */
  readonly compiledId: string | null;
  /** What its Event details have that they had not when its newest sheet was approved: the needs as they stand there, or null where they are no others, and the places of other words. */
  readonly since: { readonly needs: PlanNeeds | null; readonly words: readonly string[] };
  /** Those needs, or where there are none the newest approved sheet's. The notes on chairs and tables are the sheet's either way. */
  readonly today: PlanNeeds;
}

export interface EventPlans {
  readonly layouts: readonly LayoutPlan[];
  readonly timeZone: string;
}

/** The plans of an event's layouts: of those that are on it (layoutsOf), and of those that a pack of it was compiled from. */
export async function readEventPlans(
  db: Database,
  event: { readonly eventId: string; readonly venueId: string; readonly timeZone: string },
): Promise<EventPlans> {
  const ofTheEvent = and(eq(handoffPacks.eventId, event.eventId), inArray(handoffPacks.status, [...STANDING_HANDOFF_PACK_STATUSES]));
  const joined = await layoutsOf(db, event.venueId, [event.eventId]);
  const { id, name, spaceId, deletedAt, reviewStatus, updatedAt } = configurations;
  const layouts = await db.select({ configId: id, name, spaceId, deletedAt, reviewStatus, savedAt: updatedAt, room: spaces.name })
    .from(configurations)
    .leftJoin(spaces, eq(spaces.id, configurations.spaceId))
    .where(and(eq(configurations.venueId, event.venueId), or(
      inArray(configurations.id, db.select({ id: handoffPacks.configId }).from(handoffPacks).where(ofTheEvent)),
      inArray(configurations.id, joined.map((layout) => layout.id)),
    )))
    .orderBy(asc(spaces.name), asc(configurations.id));
  if (layouts.length === 0) return { layouts: [], timeZone: event.timeZone };

  const ids = layouts.map((layout) => layout.configId);
  // The newest of each by the rules of newest-handoff-pack.ts and of the compiler.
  const compiled = await db.selectDistinctOn([handoffPacks.configId], { configId: handoffPacks.configId, sheetId: handoffPacks.snapshotId })
    .from(handoffPacks)
    .where(and(ofTheEvent, inArray(handoffPacks.configId, ids)))
    .orderBy(handoffPacks.configId, desc(handoffPacks.compiledAt), desc(handoffPacks.id));
  const { payload } = configurationSheetSnapshots;
  const sheets = await db.select({
    id: configurationSheetSnapshots.id,
    configId: configurationSheetSnapshots.configurationId,
    approvedAt: configurationSheetSnapshots.approvedAt,
    counts: planDietaryCounts(payload),
    note: allergyNoteDigest(payload),
    pieceNotes: pieceNoteDigests(payload),
    countsNow: planDietaryCounts(configurations.metadata),
    noteNow: allergyNoteDigest(configurations.metadata),
    ...wordsElsewhereInPlan(payload),
    ...detailsSincePlan(configurations.metadata, payload),
  })
    .from(configurationSheetSnapshots)
    .innerJoin(configurations, eq(configurations.id, configurationSheetSnapshots.configurationId))
    .where(and(inArray(configurationSheetSnapshots.configurationId, ids), or(
      isNotNull(configurationSheetSnapshots.approvedAt),
      inArray(configurationSheetSnapshots.id, db.select({ id: handoffPacks.snapshotId }).from(handoffPacks).where(ofTheEvent)),
    )))
    .orderBy(desc(configurationSheetSnapshots.version));
  const needsOf = (counts: unknown, note: string | null, pieceNotes: readonly string[]): PlanNeeds => ({ numbers: dietaryNumbersOf(counts), notes: note === null ? pieceNotes : [note, ...pieceNotes] });
  return {
    timeZone: event.timeZone,
    layouts: layouts.map((layout) => {
      const own = sheets.filter((sheet) => sheet.configId === layout.configId);
      const newest = own.find((sheet) => sheet.approvedAt !== null);
      const changed = newest?.needsSince === true ? newest : undefined;
      const days = joined.filter((entry) => entry.id === layout.configId).map(({ joinedAt }) => joinedAt.getTime());
      return {
        configId: layout.configId,
        name: layout.name,
        spaceId: layout.spaceId,
        room: layout.room === null || layout.room.trim() === "" ? null : venueWords(layout.room, 100),
        onTheEvent: layout.deletedAt === null && layout.reviewStatus !== "archived",
        joinedAt: days.length === 0 ? null : new Date(Math.min(...days)),
        savedAt: layout.savedAt,
        sheets: own.map((sheet) => ({
          id: sheet.id,
          approvedAt: sheet.approvedAt,
          needs: needsOf(sheet.counts, sheet.note, sheet.pieceNotes),
          wordsElsewhere: [
            ...(sheet.specialInstructions ? ["special instructions"] : []),
            ...(sheet.accessNotes ? ["access notes"] : []),
            ...(sheet.seatNames ? ["names on seats"] : []),
          ],
        })),
        compiledId: compiled.find((pack) => pack.configId === layout.configId)?.sheetId ?? null,
        since: {
          needs: changed === undefined ? null : needsOf(changed.countsNow, changed.noteNow, []),
          words: [...(newest?.specialInstructionsSince === true ? ["special instructions"] : []), ...(newest?.accessNotesSince === true ? ["access notes"] : [])],
        },
        today: changed === undefined ? needsOf(newest?.counts ?? {}, newest?.note ?? null, newest?.pieceNotes ?? []) : needsOf(changed.countsNow, changed.noteNow, changed.pieceNotes),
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
 * The dietary line that a catering part brings, or null for none. A caterer's
 * is the plan's own, one with nothing filled in or that cannot be read among
 * them: it is held against the other plans like any other.
 * `asked`: the page has shown the needs by number. One from before them gets
 * the word that there are needs, and to ask.
 * `written`: needs stand in the event's details now, approved or not.
 */
export function dietaryLineFor(
  part: { readonly sourceRef: string | null },
  { asked, holder, facts, written }: { readonly asked: boolean; readonly holder: SupplierTrade; readonly facts: SupplierDietaryFacts | null; readonly written: boolean },
): WrittenLine | null {
  if (asked && holder !== "untold") return holder === "caterer" ? dietaryLine(facts) : null;
  // Counts that cannot be read are some.
  const inPlan = facts === null || facts.notes || supplierDietaryNeeds(facts.counts).length > 0;
  return part.sourceRef === DIETARY_NOTES_SOURCE || written || (asked && inPlan) ? DIETARY_LINE : null;
}

// -- What the other plans are to a pass ---------------------------------------

/** The sheet that a pass was made from, and its layout. */
export interface MadeFrom {
  readonly configId: string;
  readonly sheetId: string;
}

interface OtherPlan {
  readonly layout: LayoutPlan;
  readonly sheet: PlanSheet;
  readonly approvedAt: Date;
  /** Approved after the plan that the pass is from. */
  readonly newer: boolean;
  /** The last of its approval, its coming onto the event and its being saved. */
  readonly changedAt: number;
}

interface Reading {
  readonly own: LayoutPlan;
  readonly sheet: PlanSheet;
  /** Its layout was put away or deleted, and no plan of its room holds the same. */
  readonly takenOff: boolean;
  /** The other plans of the room that the caterer's page names, the newest first. */
  readonly told: readonly OtherPlan[];
  /** Of those after the pass's own, and of those before it, all but the four that changed last: every reader counts them, and none names one. */
  readonly counted: readonly OtherPlan[];
  /** A newer one with nothing under dietary needs: the office alone hears of it. */
  readonly silent: OtherPlan | null;
  /** Needs that were written in its own Event details since: "dietary needs", or "other dietary needs" where it had some. */
  readonly since: string | null;
  /** "The Saloon has its own plan", and whether that is one plan; null where no other room has any. */
  readonly rooms: { readonly have: string; readonly one: boolean } | null;
  /** The day of an approval, with the time where the room has another plan of that day. */
  readonly day: (at: Date, name?: string) => string;
}

/** Whether these needs give those: the same numbers, and no note that is new. */
const give = (these: PlanNeeds, those: PlanNeeds): boolean => these.numbers !== null && those.numbers !== null
  && needsInOneRow(these.numbers) === needsInOneRow(those.numbers) && those.notes.every((note) => these.notes.includes(note));
const nothingIn = ({ numbers, notes }: PlanNeeds): boolean => numbers?.length === 0 && notes.length === 0;

const MOST_NAMED = 4;

/** The one comparison. Null where the plan that the pass was made from is not to be found: then nobody can compare. */
function readingOf({ layouts, timeZone }: EventPlans, made: MadeFrom): Reading | null {
  const own = layouts.find((layout) => layout.configId === made.configId);
  const sheet = own?.sheets.find((entry) => entry.id === made.sheetId);
  if (own === undefined || sheet === undefined) return null;
  const ofTheRoom = layouts.flatMap((layout) => {
    const approved = layout.onTheEvent && layout.spaceId === own.spaceId ? layout.sheets.find((entry) => entry.approvedAt !== null) : undefined;
    return approved === undefined || approved.approvedAt === null ? [] : [{ layout, sheet: approved, approvedAt: approved.approvedAt }];
  }).sort((a, b) => b.approvedAt.getTime() - a.approvedAt.getTime());
  const others = ofTheRoom.filter((plan) => plan.sheet.id !== sheet.id).map((plan): OtherPlan => ({
    ...plan,
    newer: sheet.approvedAt === null || plan.approvedAt.getTime() > sheet.approvedAt.getTime(),
    changedAt: Math.max(plan.approvedAt.getTime(), plan.layout.joinedAt?.getTime() ?? 0, plan.layout.savedAt.getTime()),
  }));
  const unlike = others.filter(({ layout }) => !give(sheet.needs, layout.today));
  const told = unlike.filter(({ layout }) => !nothingIn(layout.today));
  const elsewhere = layouts.filter((layout) => layout.spaceId !== own.spaceId && layout.onTheEvent && layout.sheets.length > 0);
  const rooms = [...new Set(elsewhere.map((layout) => layout.room))].map(theRoom);
  const approvals = [sheet.approvedAt, ...others.map((plan) => plan.approvedAt)].flatMap((at) => at === null ? [] : [dayOf(at, timeZone)]);
  return {
    own, sheet, told,
    counted: [true, false].flatMap((newer) => told.filter((plan) => plan.newer === newer).sort((a, b) => b.changedAt - a.changedAt).slice(MOST_NAMED)),
    takenOff: !own.onTheEvent && unlike.length === others.length,
    silent: unlike.find(({ layout, newer }) => newer && nothingIn(layout.today)) ?? null,
    since: !own.onTheEvent || own.since.needs === null ? null : nothingIn(sheet.needs) ? "dietary needs" : "other dietary needs",
    rooms: rooms.length === 0 ? null : {
      have: `${capital(together(rooms))} ${rooms.length === 1 ? "has its own" : "have their own"} ${elsewhere.length === 1 ? "plan" : "plans"}`, one: elsewhere.length === 1,
    },
    day: (at, name) => {
      const day = dayOf(at, timeZone);
      if (approvals.filter((entry) => entry === day).length < 2) return day;
      return `${day} at ${clock(at, zoneOrVenueDefault(timeZone))}${name === undefined ? "" : ` (\u201c${venueWords(name, 60)}\u201d)`}`;
    },
  };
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
function fromPlan({ own: { room }, sheet: { approvedAt }, day }: Reading): string {
  const where = room === null ? "" : ` for ${theRoom(room)}`;
  return approvedAt === null ? `From the approved plan${where}.` : `From the plan${where}${room === null ? "" : ","} approved on ${day(approvedAt)}.`;
}

type Reader = "the caterer" | "the office";

/** What another plan of the room was approved with, as far as the pass does not give it, and whether more was written there since. */
function sentenceOf(reading: Reading, { layout, sheet, approvedAt, newer }: OtherPlan, reader: Reader): string {
  const plan = `${newer ? "A newer plan" : EARLIER_PLAN}${layout.room === null ? "" : ` for ${theRoom(layout.room)}`}, approved on ${reader === "the office" ? reading.day(approvedAt, layout.name) : reading.day(approvedAt)},`;
  const more = layout.since.needs === null ? "" : " The venue has written other needs since that plan was approved.";
  const { numbers, notes } = sheet.needs;
  const given = reading.sheet.needs;
  if (numbers === null) return `${plan} has dietary needs that could not be read.${more}`;
  if (nothingIn(sheet.needs)) return more === "" ? `${plan} has nothing filled in under dietary needs.` : `${plan} had nothing filled in under dietary needs, and the venue has written some since.`;
  if (numbers.length === 0 && (given.numbers?.length !== 0 || given.notes.length === 0)) return `${plan} has no numbers, but written notes, and they can be about allergies.${more}`;
  if (given.numbers === null || needsInOneRow(given.numbers) !== needsInOneRow(numbers)) {
    return `${plan} says: ${needsInOneRow(numbers)}.${notes.length === 0 ? "" : " It has written notes too, and they can be about allergies."}${more}`;
  }
  const same = give(given, sheet.needs) ? (notes.length === 0 && given.notes.length > 0 ? "the same numbers, and no written notes" : "the same needs")
    : numbers.length === 0 ? "other written notes, and they can be about allergies"
      : `the same numbers, and ${given.notes.length === 0 ? "written notes besides" : "other written notes"}: they can be about allergies`;
  return `${plan} has ${same}.${more}`;
}

/** The plans named one by one, and how many more there are. */
function named(reading: Reading, plans: readonly OtherPlan[], reader: Reader): readonly string[] {
  const one = plans.filter((plan) => !reading.counted.includes(plan));
  const more = plans.length - one.length;
  return [
    ...one.map((plan) => sentenceOf(reading, plan, reader)),
    ...(more === 0 ? [] : [`${String(more)} more ${more === 1 ? "plan" : "plans"} of the room ${more === 1 ? "has" : "have"} other dietary needs.`]),
  ];
}

// -- What each reader is told -------------------------------------------------

/** Said where nobody could compare: whether the needs still stand is not known. */
export const NOT_COMPARED = "Whether this has changed since could not be checked just now: ask the office before you order.";

interface DietaryItem {
  readonly detail: string;
  readonly sourceRef: string | null;
}

/** The dietary line of a pass as its holder reads it, and what the venue has approved since the plan it is from. `plans`: null where they could not be read. */
export function dietaryForTheHolder(
  item: DietaryItem, made: MadeFrom, trade: SupplierTrade, plans: EventPlans | null,
): { readonly detail: string; readonly now: string | null } {
  // Made before the numbers, or for somebody nobody had called the caterer: it says what it said, and to ask.
  if (!givesNeeds(item.sourceRef)) return { detail: item.detail, now: null };
  // The file has been put right since: the numbers are a caterer's.
  if (trade === "other") return { detail: DIETARY_LINE.detail, now: null };
  const reading = plans === null ? null : readingOf(plans, made);
  if (reading === null) return { detail: withPlanSaid(item.detail, [NOT_COMPARED]), now: null };

  const { takenOff, told, since, rooms } = reading;
  const before = takenOff ? [] : told.filter((plan) => !plan.newer);
  const now = [
    ...(takenOff ? ["The plan that this page was made from has been taken off the event."] : []),
    ...named(reading, told.filter((plan) => !before.includes(plan)), "the caterer"),
  ];
  return {
    detail: withPlanSaid(item.detail, [
      fromPlan(reading),
      ...(since === null ? [] : [`The venue has written ${since} since that plan was approved: ask the office for them.`]),
      ...(rooms === null ? [] : [`${rooms.have}: ask the office about ${rooms.one ? "it" : "them"}.`]),
      ...named(reading, before, "the caterer"),
      ...(before.length === 0 ? [] : [`Ask the office whether ${before.length === 1 ? "it counts" : "they count"} for you too.`]),
    ]),
    now: now.length === 0 ? null : now.join(" "),
  };
}

/** What to press, in the words that the Event Day board uses for it. */
const COMPILE = "open Ops in the planner and press \u201cCompile ops handoff pack\u201d";

/** What was written after an approval is in no pass, a fresh one among them. */
const TELL_THEM = "A pass gives what a plan was approved with, not what was written in it since: tell them that yourself.";
const UNTIL_APPROVED = "That stays so until a plan with those needs is approved and they have a pass from it.";

type PassDietary = NonNullable<NonNullable<SupplierPassSummary["eventLines"]>["dietary"]>;

/** The same for the office's list: what there is to look at. It is called to what changed after the pass was made, so a fresh pass ends each
 *  call and the next change calls again. What stood already is said beside the pass: the sheet said it before the press. */
export function dietaryForTheList(
  item: DietaryItem | null,
  made: MadeFrom & { /** When the pass was made. */ readonly passAt: Date },
  holder: { readonly onFile: string | null; readonly trade: SupplierTrade; /** The pass has the kitchen's part. */ readonly feeds: boolean },
  plans: EventPlans,
  now: { readonly guests: number | null; /** The layout that a pass made now comes from. */ readonly madeNowFrom: string | null },
): PassDietary {
  const next = plans.layouts.find((entry) => entry.configId === now.madeNowFrom && entry.onTheEvent);
  const nextSheet = next?.sheets.find((sheet) => sheet.id === next.compiledId);
  if (item === null || !givesNeeds(item.sourceRef)) {
    return {
      given: false, rooms: null, otherPlanNow: null,
      look: holder.trade === "other" || (nextSheet?.needs.numbers ?? []).length === 0 ? []
        : item !== null ? ["This pass says only that there are dietary needs. A fresh pass can give a caterer the numbers."]
          : holder.feeds && holder.trade === "caterer" ? ["This pass says nothing of dietary needs. A fresh pass can give a caterer the numbers."] : [],
    };
  }
  // Their page says only to ask (dietaryForTheHolder), so nothing that stands beside numbers is said of it.
  if (holder.trade === "other" && holder.onFile !== null) {
    return { given: true, rooms: null, otherPlanNow: null, look: [`They are on file as ${venueWords(holder.onFile, 80)}, so their page does not give the numbers.`] };
  }
  const reading = readingOf(plans, made);
  if (reading === null) return { given: true, rooms: null, otherPlanNow: null, look: [] };
  const { own: { room, spaceId }, takenOff, told, silent, since, rooms } = reading;
  const names = (of: readonly OtherPlan[]): readonly string[] => named(reading, of, "the office");
  const calls = told.filter((plan) => takenOff || plan.changedAt > made.passAt.getTime());
  const known = told.filter((plan) => !calls.includes(plan));
  const above = dietaryNeedsAboveGuests(reading.sheet.needs.numbers ?? [], now.guests);
  // A pass made now is made from the plan compiled last.
  const from = next === undefined || next.spaceId !== spaceId ? null : nextSheet?.approvedAt ?? null;
  const fresh = from === null ? `Make a fresh pass from the plan that is for them: ${COMPILE} on it first.`
    : `Make a fresh pass from the plan that is for them. One made now comes from the plan approved on ${reading.day(from, next?.name)}: for another, ${COMPILE} on that one first.`;
  return {
    given: true,
    rooms: rooms === null && known.length === 0 && silent === null ? null : [
      room === null ? "It gives the needs of one plan." : `Its dietary needs are for ${theRoom(room)}.`,
      ...(rooms === null ? [] : [`${rooms.have}.`]),
      ...names(known),
      ...(known.length === 0 ? [] : ["Their page says so too, and to ask you."]),
      ...(silent === null ? [] : [sentenceOf(reading, silent, "the office")]),
    ].join(" "),
    look: [
      ...(takenOff ? [`The plan that this pass was made from has been taken off the event.${calls.length === 0 ? ` ${fresh}` : ""}`] : []),
      ...(calls.length === 0 ? [] : [
        `${names(calls).join(" ")} Their page says so, and to ask you. ${calls.some(({ layout }) => layout.since.needs !== null) ? `${TELL_THEM} ` : ""}${fresh}`,
      ]),
      ...(since === null ? [] : [`The plan's Event details were given ${since} after it was approved. Their page does not give them: it tells them to ask you. ${UNTIL_APPROVED}`]),
      ...(above === null ? [] : [`${above} Check the plan, then make a fresh pass.`]),
    ],
    otherPlanNow: next === undefined || next.spaceId === spaceId || takenOff ? null
      : `Their earlier pass has the needs of ${theRoom(room)}, and this one gives those of ${theRoom(next.room)} in their place. To send ${theRoom(room)}'s, compile that room's handoff pack in the planner first.`,
  };
}

/** What the sheet that makes a pass has of the needs: the line with the plan it
 *  is from, and for the office alone what to look at before the press. What
 *  the caterer will read beside the line is there and not said twice.
 *  `noteChanged`: a line of the compiled plan's sheet was given another note since (noteChangedOn). */
export function dietaryForTheSheet(
  plans: EventPlans, configId: string, guests: number | null, noteChanged: boolean,
): { readonly line: (line: WrittenLine) => string; readonly look: NonNullable<SupplierPassEventLines["dietary"]>["look"] } {
  const reading = readingOf(plans, { configId, sheetId: plans.layouts.find((entry) => entry.configId === configId)?.compiledId ?? "" });
  if (reading === null) return { line: (line) => line.detail, look: [] };
  const { own, sheet, takenOff, told, silent, since, rooms } = reading;
  const above = dietaryNeedsAboveGuests(sheet.needs.numbers ?? [], guests);
  return {
    line: (line) => givesNeeds(line.sourceRef) ? withPlanSaid(line.detail, [fromPlan(reading)]) : line.detail,
    look: [
      ...(takenOff ? [`The plan that this pass is made from has been taken off the event. Make the pass from the plan that is for them: ${COMPILE} on it first.`] : []),
      ...(told.length === 0 ? [] : [`${named(reading, told, "the office").join(" ")} Their page will say so too, and to ask you.${takenOff ? "" : ` If ${told.length === 1 ? "that is the plan" : "one of those is the plan"} for them, ${COMPILE} on it first.`}`]),
      ...(silent === null ? [] : [`${sentenceOf(reading, silent, "the office")} Check which plan is for them before you make the pass.`]),
      ...(rooms === null ? [] : [`${rooms.have}. The pass does not give ${rooms.one ? "its" : "their"} dietary needs: it tells the caterer to ask you.`]),
      ...(since === null ? [] : [`The plan's Event details were given ${since} after it was approved. The pass does not give them: it tells the caterer to ask you.`]),
      ...(above === null ? [] : [`${above} The pass says it as the plan has it, so check the plan first.`]),
      ...(sheet.wordsElsewhere.length === 0 ? [] : [`Look at the plan's ${together(sheet.wordsElsewhere)} too: an allergy written there is not on the pass.`]),
      ...(own.since.words.length === 0 ? [] : [`The plan's Event details have other ${together(own.since.words)} since it was approved. Read them too: an allergy written there is not on the pass.`]),
      ...(noteChanged ? ["A note on this plan's sheet was changed after the plan was approved. Read it too: an allergy written there is not on the pass."] : []),
    ],
  };
}
