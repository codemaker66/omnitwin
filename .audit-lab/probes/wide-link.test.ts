import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { BatchObjectInput, PlacedObject } from "../../../api/configurations.js";
import type { EditorObject } from "../../../stores/editor-store.js";
import { signedInPlannerDraftKey } from "../../anonymous-planner-draft.js";
import {
  CONFIG, FIRST, Planner, ROUND_TABLE, SECOND, StandInServer, THIRD, loadPlannerPage, storedTable, until,
  type Commit, type PlannerModules, type SaveFate,
} from "./zz-stand-in-link.js";

// ---------------------------------------------------------------------------
// Generated sessions of two people on one layout, while answers are lost
// often, rooms drop, a page is reloaded and a question is answered either way.
// Both place, move, dress, take away, undo and redo, their own tables and each
// other's, on ground of their own or on one grid of spots.
//
// The judge keeps its own record and reads nothing of the planner's to know
// which table is which or whether two states are one. Every table has a name
// the generator gives it: its height above the floor in millimetres, set as it
// is placed, which the planner never changes. Two states are one when the
// table stands on the same spot with the same centrepiece. What each person
// did is what their own act changed on their own screen, read so, just after
// it; "Keep mine" is an act of the chooser's on every table, and "Show their
// version" gives up the chooser's acts not yet stored.
//
// First rule, for every save stored: each table it places, takes away or
// changes is one its person had an act on that no save had stored yet when the
// save was sent, or the save is "Keep mine". Acts are netted against the
// person's own reference for the table (how they had it before their first act
// on it not yet stored, then the table as a save of theirs stored it): a step
// back of an act not yet sent, or back and forward over one that was stored, is
// no act, while a removal their page gave up and they then make again is one,
// and so is a step back of an act that a save of theirs still out, or never
// answered, carried and has not stored: their page cannot tell that save will
// not store it. Until that save is refused: their page can tell then, and the
// step back is no act again, unless another save of theirs that carried the act
// may still store it, or the step put the table back from absence (a put-back is the
// person's act, and their planner keeps it). An act already stored explains no later save. A table changed
// by a save no act of its person's explains is wrong, whoever agrees with the
// ending.
//
// Second rule, at the end: a table is where the last person who touched it
// left it, once, or gone because someone took it away. A table only one person
// acted on is held to that, and no table may ever stand twice, whoever acted
// on it. Two people's acts on one table meet in the product's merge, which
// takes the later save, not the later act: such a table may end as either of
// them left it last, whole, and never in a way neither did (the first rule
// still holds every save that made it). Told beside it: the tables whose last
// act no save ever stored, and the tables that changed on a person's screen
// while a question waited for their answer. Now and then another layout takes
// the id of a table taken away here, so that bringing it back needs a new one.
//
// Third rule, at the end: a table a person put back, their last act on it, that
// came back with work of theirs from before they took it away, which no save had
// stored, does not end without that work unless a save of theirs has stored it
// since. The other's change of the table stands over it only where it reached
// that person's screen live, with both of them in the room, as it does over any
// work not stored yet: those are told apart, and not judged.
//
// Told too, and never judged: what else becomes of a put-back. A put-back is a
// person's act, not what their save did: a table comes back on their own screen
// with a step back or forward where, for all their page can tell, it may be gone
// from the layout, or comes back to the layout with "Keep mine". So one that
// lands on a table standing there already counts as one that places it. Told are
// the put-backs a save took away though the person who took the table away had
// not read them, the tables written over by a put-back whose person had done
// nothing else to them (nor brought them back with work of theirs that no save
// had stored, done before they took them away, unless a revision from then on
// stored the table as it came back), the tables written over by a
// step back or forward that came to put back one standing there already, the
// tables ever stored twice, and, among the last acts no save stored, the
// removals given up to the mark a put-back left on its table (none from a
// planner that leaves none) and the put-backs, nothing else done to them, that
// left the table as a colleague had it.
// Told as well: the work a person did on a table they had put back, in a save
// never answered and never stored, where the next copy they read held the table
// as a colleague had put it back meanwhile, and the colleague's stands. And the
// work on a put-back not stored yet that gave way on the person's screen to a
// colleague's live change of the same table, which the colleague then took away.
//
// Each session is played once more, on the same dice, with one of the two never
// admitted to the live room, as a client on their own layout is not: their page
// hears of a newer version only when a save of theirs is refused.
//
// Told as well, for every session of every family, by the moments of its story and
// not by how it ends: which of five orders it met, each one an order some planner
// has got wrong. A removal stored with its answer lost, a colleague's put-back of
// the table stored with no mark, and the person's page reading a copy two or more
// revisions on, the first such copy holding the table with no mark. A put-back
// taken away again, the colleague's put-back read, and then a step back that
// returns the table, nothing else of theirs between, with the colleague's row
// standing on the screen. The same without that step, the person's next save
// carrying the table and the colleague, who kept it, taking it away before reading
// that save (told again, as a fifth, where that save stored the table under a mark of
// its own). And, on one page, a removal sent, the table put back with a step and worked
// on, the page reloaded over it, the version kept, and a step pressed while a save is
// out that changes the kept table. The counts say how many sessions meet each and how many of those end losing
// the table or work (told, never judged), and how many of the others got as far as half of an order's steps, or all
// but its last, so that none can be told from a near miss. The first sessions with a removal given
// up to a change since are told whole, and the tag says what the change was.
//
// The wide family (LAB_WIDE_SESSIONS, none unless asked for) plays the same two
// people with the moves those orders are made of added, each on dice of its own so
// that the families above stay what they were: a step back or forward pressed
// while a save is out; a table a save took away put back with Undo, worked on,
// taken away again or reloaded over; a save that takes a table away stored with its
// answer lost more often than the dice give; a page whose link drops after a save
// whose answer was lost, while the other goes on; a page that reads a copy, or keeps
// its version, and then steps back and forward; and now and then a page of the
// previous release saving every row without the mark of a put-back.
//
// No save may name a row twice, by its id and by its identity: the API would
// take the last entry, and the planner reads every copy before it sends again.
// And every session ends settled: on both pages nothing waits to be saved,
// nobody is being asked, and the revision held is the one stored.
//
// A share of the moves go as a drag on the page goes: every piece the scene
// shows rebuilt through the bridge and handed to the store whole. They take
// dice of their own, and only while no live drawing is shown (the scene then
// holds the document's pieces in the document's order), so the sessions' choices
// stay as they were; at least one session in five makes one.
//
// Every save the stand-in refuses fails with one of three messages. Any other
// failure the planner reports, and any error thrown while a copy of the layout
// is taken in (the live room's reader catches those without a word), is a fault
// of the planner's own, and fails the sessions even when every table ends right.
//
// A page reloaded as its link drops cannot read the layout: it says "Layout
// could not be loaded" and shows no planner, so its person does nothing there
// but reload it once their link is up, and the work this device kept comes
// back then. Nobody presses that screen's one button, which starts another
// draft and leaves the layout: these sessions are about this one.
//
// Not here: a note, and a guest whose notes are hidden from their own browser.
// Those are named cases, in editor-store-guest-notes.test.ts and the suites
// beside it. And nobody presses "Show their version" while their own link is
// down: the newer version cannot be read then, and what the planner does
// about it is a named case too, in editor-store-conflict-choice.test.ts.
// ---------------------------------------------------------------------------

const SESSIONS = Number(process.env["LAB_SESSIONS"] ?? "40");
/** How many of the same seeds are played again with one of the two outside the live room. */
const OUTSIDE_SESSIONS = Number(process.env["LAB_OUTSIDE_SESSIONS"] ?? "10");
/** How many odd sessions are told whole in the notes, in order. */
const STORIES = Number(process.env["LAB_STORIES"] ?? "40");
/**
 * How many sessions with a removal given up to a change since are told whole, beside those, and how many of the wide
 * family's sessions that meet an order. The wide family is the moves of the later orders added, on dice of their own, in
 * a family of its own, so that the counts of the families above stay what they were: none unless asked for.
 */
const SINCE_STORIES = Number(process.env["LAB_SINCE_STORIES"] ?? "6");
const WIDE_SESSIONS = Number(process.env["LAB_WIDE_SESSIONS"] ?? "0");
const READ_PRESS = process.env["LAB_NO_READ_PRESS"] === "1" ? 0 : 0.15;
const seen = { newer: 0, readPress: 0, linkGoes: 0, acts: 0 };
const gaps: { person: number; own: number; read: number; storedAt: number; readAt: number }[] = [];
const storedAt = new Map<number, number>();
/** Write the script of every odd session, so that it can be played again on another planner. */
const RECORD = process.env["LAB_RECORD"] === "1";
/** Play again the sessions whose scripts this file holds (one JSON line each), in place of rolling new ones. */
const REPLAY = process.env["LAB_REPLAY"];
/** Only these sessions, when named ("589 own ground,1101 one grid"), each told whole whatever its ending. */
const ONLY: readonly { readonly seed: number; readonly ground: Ground }[] = (process.env["LAB_SEEDS"] ?? "").split(",")
  .map((named) => named.trim()).filter((named) => named.length > 0)
  .map((named) => ({ seed: Number(named.split(" ")[0]), ground: (named.slice(named.indexOf(" ") + 1) === "own ground" ? "own ground" : "one grid") as Ground }));
/**
 * Sessions that once ended wrong, run every time: two people each brought the same removed table back, one with Undo
 * and one with "Keep mine", and two stood (417); a save named by id and by identity a table taken away and brought back
 * while a colleague changed it (557); two people each brought back a removed table whose id another layout had taken,
 * each page gave the id up for a random one of its own, and two stood (398, 1761, 1882, 2629) or one stood where
 * neither had left it (5284). Once the planner sends a different number of saves their dice tell other stories, so
 * these seeds are no longer what guards those moments: named cases in piece-identity.test.ts are ("stands once when
 * one puts it back with Undo after the other kept their version with it", "stands once when two people each put it
 * back with Undo", "goes under the next replacement when the first is taken too"), and the rule that no save names a
 * row twice, over every session.
 */
const ONCE_WRONG: readonly { readonly seed: number; readonly ground: Ground }[] = [
  { seed: 417, ground: "one grid" }, { seed: 557, ground: "one grid" },
  { seed: 398, ground: "own ground" }, { seed: 1761, ground: "one grid" }, { seed: 1882, ground: "one grid" },
  { seed: 2629, ground: "one grid" }, { seed: 5284, ground: "one grid" },
];
/**
 * Sessions known to end oddly for a cause older than this change, each by seed and ground with its exact story: every
 * save no act of its person's explains, every failing table one person alone touched, and every table ending
 * as nobody left it. Such a session does not fail the run while it ends exactly so; any other line in it, a table
 * stored twice, a row named twice, a page left unsettled, or any other session, still fails it.
 */
type KnownOlder = { readonly story: readonly string[]; readonly cause: string };
const KNOWN_OLDER: ReadonlyMap<string, KnownOlder> = new Map<string, KnownOlder>([
  // B places t6; the save is stored and its answer lost. A, asked, keeps their version without it. B's page, which cannot
  // tell its save landed, sends t6 again. Today's planner, played the same way, sends it again too.
  ["29|own ground", {
    story: ["placed t6 by B (stored, answer lost)"],
    cause: "a piece placed whose save was stored unheard, which a colleague then took away, is sent again: work comes back rather than goes",
  }],
  // B, never admitted to the room, moves t2; the save is stored and its answer lost. A's older move of it is stored after.
  // B's page sends t2 again where B put it. Today's planner ends this seed so too.
  ["1|own ground|outside the room", {
    story: ["changed t2 by B (stored, answer lost)"],
    cause: "a piece moved whose save was stored unheard, which a colleague then moved, goes back to where the person put it, as today",
  }],
]);
const ACTIVE_MS = 25_000;
/** What a removal given up to a change since says of the first save, by someone else, that changed the table. */
const CHANGE_SINCE = {
  act: "by an act of the other's that no save had stored",
  kept: "by the other's kept version",
  none: "by no act of the other's",
  unrecorded: "by a save not on record",
} as const;
/** The writer that stands for a page of the previous release in the wide family: it is neither of the two people. */
const OLD_TAB = "planner-old-tab";
const VARIANT = process.env["LAB_VARIANT"] ?? "unnamed";
const OLD_API = process.env["LAB_OLD_API"] === "1";
const PEOPLE = [{ userId: "planner-a", name: "A" }, { userId: "planner-b", name: "B" }];
type Ground = "own ground" | "one grid";
const GRID = [10, 12, 14, 16].flatMap((x) => [10, 12].map((z) => ({ x, z })));
const OWN_GROUND = [GRID.filter((spot) => spot.x <= 12), GRID.filter((spot) => spot.x >= 14)];
let pages: PlannerModules[] = [];

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

// --- the judge's own record ----------------------------------------------------------------------------------------

/** How a table stands, as the judge reads it: its spot and its centrepiece. */
interface Seen {
  readonly x: number;
  readonly z: number;
  readonly centerpiece: string | null;
}

/** A table's name is its height above the floor in millimetres: one millimetre for each name the generator gives. */
const HEIGHT_PER_NAME = 0.001;

/** The stored detail a planner marks a put-back with, new each time, so that a removal made without knowing of it gives way. */
const PUT_BACK_MARK = "putBackAs";

function markOf(row: PlacedObject | undefined): string | null {
  const mark: unknown = Object.entries(row?.metadata ?? {}).find(([key]) => key === PUT_BACK_MARK)?.[1];
  return typeof mark === "string" ? mark : null;
}

function nameOf(positionY: number | string): string {
  return `t${String(Math.round(Number(positionY) / HEIGHT_PER_NAME))}`;
}

/** The layout's three tables as it opens with them, named t1, t2 and t3. */
const NAMED_ROWS: readonly PlacedObject[] = [FIRST, SECOND, THIRD]
  .map((id, index) => ({ ...storedTable(id, index + 1), positionY: (HEIGHT_PER_NAME * (index + 1)).toFixed(3) }));

function seenOnPage(object: EditorObject): Seen {
  return { x: object.positionX, z: object.positionZ, centerpiece: object.centerpiece ?? null };
}

function seenStored(row: PlacedObject): Seen {
  const centerpiece: unknown = row.metadata?.centerpiece;
  return { x: Number(row.positionX), z: Number(row.positionZ), centerpiece: typeof centerpiece === "string" ? centerpiece : null };
}

/** The same table, gone for both or standing alike. */
function sameSeen(one: Seen | null, other: Seen | null): boolean {
  if (one === null || other === null) return one === other;
  return Math.abs(one.x - other.x) < 0.001 && Math.abs(one.z - other.z) < 0.001 && one.centerpiece === other.centerpiece;
}

function seenKey(seen: Seen): string {
  return `${seen.x.toFixed(3)},${seen.z.toFixed(3)},${seen.centerpiece ?? "-"}`;
}

/** Each named table, every place it stands (more than one when it stands twice), in one order. */
function byName<T>(items: readonly T[], height: (item: T) => number | string, seen: (item: T) => Seen): Map<string, Seen[]> {
  const named = new Map<string, Seen[]>();
  for (const item of items) {
    const name = nameOf(height(item));
    named.set(name, [...(named.get(name) ?? []), seen(item)]);
  }
  for (const states of named.values()) states.sort((a, b) => seenKey(a).localeCompare(seenKey(b)));
  return named;
}

function pageByName(objects: readonly EditorObject[]): Map<string, Seen[]> {
  return byName(objects, (object) => object.positionY, seenOnPage);
}

function storedByName(rows: readonly PlacedObject[]): Map<string, Seen[]> {
  return byName(rows, (row) => row.positionY, seenStored);
}

/** Where one table stands; null where none does; undefined where it stands more than once. */
function single(states: readonly Seen[] | undefined): Seen | null | undefined {
  if (states === undefined || states.length === 0) return null;
  return states.length === 1 ? states[0] ?? null : undefined;
}

function sameStates(one: readonly Seen[], other: readonly Seen[]): boolean {
  return one.length === other.length && one.every((seen, index) => sameSeen(seen, other[index] ?? null));
}

/** An act no save has stored yet: how it left the table, and when. */
interface Unsent {
  readonly seen: Seen | null;
  readonly atMs: number;
  /** When the first of the acts on this table that no save has stored yet was made (a put-back's Undo, say). */
  readonly firstAtMs: number;
  /** The revision the person's page held as they acted: no later save was on their screen. */
  readonly heldRevision: number;
}

/** What the judge reads of a person's page as they act: what it shows, the revision it holds, and whether a save is out. */
interface Page {
  readonly objects: readonly EditorObject[];
  readonly configRevision: number | null;
  readonly isSaving: boolean;
}

/** A table a person's own act brought back on their own screen: when, how it stood then, and the revision their page held. */
interface BroughtBack {
  readonly atMs: number;
  readonly seen: Seen;
  readonly heldRevision: number;
  /** It came back otherwise than it stood stored when they took it away, with work of theirs that no save had stored: how it stood stored then. Null where it did not. */
  readonly ownWorkOver: Seen | null;
}

/** Whether this state holds the work a table came back with: each thing about it that was not as it stood stored is so here too. */
function holdsWork(state: Seen | null, { seen, ownWorkOver }: BroughtBack): boolean {
  if (state === null || ownWorkOver === null) return ownWorkOver === null;
  const same = (one: number, other: number): boolean => Math.abs(one - other) < 0.001;
  return (same(seen.x, ownWorkOver.x) || same(state.x, seen.x)) && (same(seen.z, ownWorkOver.z) || same(state.z, seen.z))
    && (seen.centerpiece === ownWorkOver.centerpiece || state.centerpiece === seen.centerpiece);
}

/** A put-back as it was stored: when its act was made, and the save that stored it. */
interface StoredPutBack {
  readonly actAt: number;
  readonly storedAt: number;
  readonly revision: number;
}

/**
 * What one save carried as it was sent: its person's acts not yet stored, the tables they had brought back that no save
 * had stored since, when they chose "Keep mine" (-1: not) and the revision their version was made from.
 */
interface Carried {
  readonly unsent: ReadonlyMap<string, Unsent>;
  readonly broughtBack: ReadonlyMap<string, BroughtBack>;
  readonly landed: ReadonlyMap<string, Seen>;
  readonly keepsAllAt: number;
  readonly keepsFrom: number;
}

/** A step back (Undo) or forward (Redo) a person pressed. */
type Pressed = "undo" | "redo";

/**
 * What happened in a session, in the order it happened, as the judge saw it: the story the orders below are recognised
 * by (never what became of the tables). `held` is the revision the person's page held then, and `person` -1 a writer
 * that is neither of the two (a page of the previous release).
 */
type Moment =
  | { readonly kind: "removed" | "put back" | "worked"; readonly person: number; readonly at: number; readonly held: number; readonly table: string }
  | {
    readonly kind: "pressed"; readonly person: number; readonly at: number; readonly held: number; readonly step: Pressed;
    /** A save of theirs was out as it was pressed. */
    readonly whileSaving: boolean;
    /** The tables their last act took away that stand on their screen as it is pressed. */
    readonly standing: readonly string[];
    /** The tables the step changed on their screen, filled once it has run: a step that returns nothing changes none. */
    readonly changes: readonly string[];
  }
  | {
    readonly kind: "sent"; readonly person: number; readonly at: number; readonly held: number;
    readonly carries: readonly string[]; readonly removes: readonly string[];
  }
  | { readonly kind: "refused"; readonly person: number; readonly at: number; readonly held: number }
  | { readonly kind: "reloaded" | "kept"; readonly person: number; readonly at: number }
  | {
    readonly kind: "stored"; readonly person: number; readonly at: number; readonly revision: number; readonly heard: boolean;
    /** "Keep mine" went with it. */
    readonly keptAll: boolean;
    readonly tookAway: readonly string[];
    /** Tables stored again that an earlier revision held and the one before this lacked. */
    readonly placed: readonly string[];
    /** Of those standing, the ones stored again with no mark, or that lost the mark they had. */
    readonly bare: readonly string[];
    /** Each table standing in it, and the mark of the put-back it stands by. */
    readonly marks: ReadonlyMap<string, string | null>;
  }
  | {
    readonly kind: "read"; readonly person: number; readonly at: number; readonly revision: number;
    /** Each table standing in the copy read, and the mark of the put-back it stands by (null for none). */
    readonly marks: ReadonlyMap<string, string | null>;
  };

/** One step of an order: the moment that comes next, and the moment that undoes what the steps so far stand for. */
interface OrderStep {
  /** Whether this moment is the step, given the moments that met the steps before it. */
  readonly is: (moment: Moment, met: readonly Moment[]) => boolean;
  /** A moment that sends the order back to its start. */
  readonly breaks?: (moment: Moment, met: readonly Moment[]) => boolean;
}

/**
 * An order some planner got wrong, told by its defining moments in the story, not by how a session ends: the steps, in
 * order, for one person and one table (`other` is the other person), and anything further the whole story must hold.
 */
interface Order {
  readonly name: string;
  readonly steps: (who: number, table: string, other: number) => readonly OrderStep[];
  readonly also?: (story: readonly Moment[], met: readonly Moment[], who: number, table: string) => boolean;
}

function revisionOf(moment: Moment | undefined): number {
  if (moment === undefined) return Number.NaN;
  return moment.kind === "stored" || moment.kind === "read" ? moment.revision : Number.NaN;
}

/** The moments, in order, that meet every step of an order (the first that can), or null. */
function meets(story: readonly Moment[], steps: readonly OrderStep[]): readonly Moment[] | null {
  const met: Moment[] = [];
  for (const moment of story) {
    if (met.length >= steps.length) break;
    if (steps[met.length]?.breaks?.(moment, met) === true) met.splice(0);
    if (steps[met.length]?.is(moment, met) === true) met.push(moment);
  }
  return met.length >= steps.length ? met : null;
}

/** How many steps of an order the story gets through, in order, at best (a step's break sends it back to the start): all of them where `meets` finds it. */
function reaches(story: readonly Moment[], steps: readonly OrderStep[]): number {
  const met: Moment[] = [];
  let furthest = 0;
  for (const moment of story) {
    if (met.length >= steps.length) break;
    if (steps[met.length]?.breaks?.(moment, met) === true) met.splice(0);
    if (steps[met.length]?.is(moment, met) === true) met.push(moment);
    furthest = Math.max(furthest, met.length);
  }
  return furthest;
}

/** What the first seven moments of two orders share: a put-back taken away again, read after the colleague's was stored. */
function colleaguePutBackSteps(who: number, table: string, other: number): readonly OrderStep[] {
  return [
    // The person's removal is stored, and the colleague then stores the table again.
    { is: (moment) => moment.kind === "stored" && moment.person === who && moment.tookAway.includes(table) },
    { is: (moment) => moment.kind === "stored" && moment.person === other && moment.placed.includes(table) },
    // The person, who has not read that, puts it back with a step, and takes it away again before any save of theirs goes.
    { is: (moment, met) => moment.kind === "put back" && moment.person === who && moment.table === table && moment.held < revisionOf(met[1]) },
    {
      is: (moment) => moment.kind === "removed" && moment.person === who && moment.table === table,
      breaks: (moment) => moment.kind === "sent" && moment.person === who,
    },
    // Their save is refused, goes again and is stored with its answer lost, and their page reads that copy.
    { is: (moment) => moment.kind === "refused" && moment.person === who },
    { is: (moment) => moment.kind === "stored" && moment.person === who && !moment.heard },
    { is: (moment, met) => moment.kind === "read" && moment.person === who && moment.revision >= revisionOf(met[5]) },
  ];
}

const ORDERS: readonly Order[] = [
  {
    // A removal stored with its answer lost; the colleague stores the table again with no mark (a page of the previous
    // release, or its mark dropped); the person's page reads a copy two or more revisions on, and has done nothing to the table since.
    // The first copy read from there on is the one that settles the removal, whatever a later one holds: it must hold the table with no mark.
    name: "removal read against a put-back left unmarked",
    steps: (who, table) => {
      const acts = (moment: Moment): boolean => (moment.kind === "worked" || moment.kind === "put back") && moment.person === who && moment.table === table;
      const settlesIt = (moment: Moment, met: readonly Moment[]): boolean => moment.kind === "read" && moment.person === who && moment.revision >= revisionOf(met[0]) + 2;
      const holdsItBare = (moment: Moment): boolean => moment.kind === "read" && moment.marks.has(table) && moment.marks.get(table) === null;
      return [
        { is: (moment) => moment.kind === "stored" && moment.person === who && !moment.heard && moment.tookAway.includes(table) },
        { is: (moment) => moment.kind === "stored" && moment.person !== who && moment.bare.includes(table), breaks: acts },
        { is: (moment, met) => settlesIt(moment, met) && holdsItBare(moment), breaks: (moment, met) => acts(moment) || (settlesIt(moment, met) && !holdsItBare(moment)) },
      ];
    },
  },
  {
    // The put-back taken away again, the copy read, and then a step back with the colleague's row standing on the screen.
    name: "step onto a row a colleague put back",
    steps: (who, table, other) => [
      ...colleaguePutBackSteps(who, table, other),
      { is: (moment) => moment.kind === "pressed" && moment.person === who && moment.step === "undo" && moment.standing.includes(table) },
    ],
    // An Undo takes back the person's last act: the step returns the table only if nothing else of theirs came after taking it away.
    also: (story, met, who) => {
      const from = story.indexOf(met[3] as Moment);
      const to = story.indexOf(met[met.length - 1] as Moment);
      return !story.slice(from + 1, to).some((moment) => (moment.kind === "worked" || moment.kind === "removed" || moment.kind === "put back") && moment.person === who);
    },
  },
  {
    // The same, but no step is pressed: the person's next save carries the table, and the colleague, who kept it, takes it away
    // before reading that save: their removal is stale. Whether that save changed the table's mark is told in the order below.
    name: "mark lent to a colleague's row",
    steps: (who, table, other) => [
      ...colleaguePutBackSteps(who, table, other),
      {
        is: (moment) => moment.kind === "stored" && moment.person === who && moment.marks.has(table),
        breaks: (moment) => moment.kind === "pressed" && moment.person === who,
      },
      { is: (moment, met) => moment.kind === "removed" && moment.person === other && moment.table === table && moment.held < revisionOf(met[7]) },
    ],
  },
  {
    // The order above where that save stored the table under a mark of the person's own, other than the colleague's.
    name: "mark lent to a colleague's row, the mark changed",
    steps: (who, table, other) => [
      ...colleaguePutBackSteps(who, table, other),
      {
        is: (moment, met) => {
          const theirs = met[1];
          return moment.kind === "stored" && moment.person === who && theirs?.kind === "stored"
            && (moment.marks.get(table) ?? null) !== null && moment.marks.get(table) !== theirs.marks.get(table);
        },
        breaks: (moment) => moment.kind === "pressed" && moment.person === who,
      },
      { is: (moment, met) => moment.kind === "removed" && moment.person === other && moment.table === table && moment.held < revisionOf(met[7]) },
    ],
  },
  {
    // One page: the removal is sent, the table comes back with a step and is worked on, the page reloads before that is
    // saved, the person keeps their version, and a step is pressed while a save is out (and the removal was stored, unheard).
    name: "kept work stepped over while a save is out",
    steps: (who, table) => [
      { is: (moment) => moment.kind === "sent" && moment.person === who && moment.removes.includes(table) },
      { is: (moment) => moment.kind === "put back" && moment.person === who && moment.table === table },
      { is: (moment) => moment.kind === "worked" && moment.person === who && moment.table === table },
      {
        is: (moment) => moment.kind === "reloaded" && moment.person === who,
        breaks: (moment) => moment.kind === "sent" && moment.person === who && moment.carries.includes(table),
      },
      { is: (moment) => moment.kind === "kept" && moment.person === who },
      { is: (moment) => moment.kind === "stored" && moment.person === who && moment.keptAll },
      // A step that returns nothing (a Redo with an empty future) or another entry (another table's move) does not traverse it.
      { is: (moment) => moment.kind === "pressed" && moment.person === who && moment.whileSaving && moment.changes.includes(table) },
    ],
    also: (story, met, who, table) => story.some((moment) => moment.kind === "stored" && moment.person === who && !moment.heard
      && moment.tookAway.includes(table) && moment.at >= (met[0]?.at ?? Number.POSITIVE_INFINITY)),
  },
];

/** Each table's mark in the rows of a layout: null where it stands by no put-back. */
function marksOf(rows: readonly PlacedObject[]): Map<string, string | null> {
  return new Map(rows.map((row): [string, string | null] => [nameOf(row.positionY), markOf(row)]));
}

/** For each order, how many of these sessions got at least half its steps, and how many got all but its last (a count of none is then told from a near miss). */
function reachedSummary(reached: readonly Readonly<Record<string, number>>[]): Record<string, { readonly halfway: number; readonly allButTheLast: number }> {
  return Object.fromEntries(ORDERS.map((order): [string, { readonly halfway: number; readonly allButTheLast: number }] => {
    const steps = order.steps(0, "t1", 1).length;
    return [order.name, {
      halfway: reached.filter((one) => (one[order.name] ?? 0) * 2 >= steps).length,
      allButTheLast: reached.filter((one) => (one[order.name] ?? 0) >= steps - 1).length,
    }];
  }));
}

/** A row as a page of the previous release saves it: the mark of a put-back is not among its details. */
function unmarked(row: PlacedObject): PlacedObject {
  if (row.metadata === null) return row;
  const { putBackAs, ...rest } = row.metadata;
  return putBackAs === undefined ? row : { ...row, metadata: rest };
}

/**
 * The judge's record: each person's latest act on each table that no save has stored yet, and when; what each save
 * carried as it was sent (by person and the revision it was sent against: the latest so far); every table as last
 * stored, and when the act it stands by was made. Every save stored is judged as it is stored, against what it carried.
 */
class ActsJudge {
  readonly unexplained: string[] = [];
  /**
   * Changes a save made that its person's act explains, though that act is older than the act the table stood by in
   * the stored layout: the product's merge takes the later save. Told, not judged: a table put back as the same row
   * meets this merge where it once stood beside the remover's act as a second row.
   */
  readonly olderActs: string[] = [];
  /** Each put-back a save stored: whether it placed the table, met it standing there already, or kept it with "Keep mine". Told, not judged. */
  readonly putBacks: string[] = [];
  /**
   * Tables a save took away though someone else had put them back, where the taker had not read that: "(after a
   * put-back)" when the removal is the older act, "(after a put-back it had not seen)" when it is the later one but was
   * made before the put-back was stored, or on a page that held an earlier revision; and "(a put-back, by no act of
   * theirs)" when no act of the saver's explains the save at all (it is among the unexplained too). Told, not judged.
   */
  readonly putBacksTaken: string[] = [];
  /**
   * Tables as someone else had stored them since, written over by a put-back of a person who had done nothing else to
   * them: how they had stood before went over a change that person never read. Told, not judged.
   */
  readonly writtenOverBare: string[] = [];
  /**
   * Tables written over by a step back or forward of a person who had taken them away: someone else had put the table
   * back, it stood on their own screen as that person had it, and the step put their older place over it. Told, not judged.
   */
  readonly writtenOverByAStep: string[] = [];
  /** Tables any save stored more than once, whatever became of them. */
  readonly storedTwice = new Set<string>();
  /** When the act each table stands by in the stored layout was made; none after a save no act explains. */
  readonly #storedActAt = new Map<string, number>();
  /** Tables ever stored; the tables each revision held; and who last changed each in the store, and in which revision. */
  readonly #everStored = new Set<string>();
  readonly #tablesAt = new Map<number, ReadonlySet<string>>();
  /** How each revision stored each table. */
  readonly #statesAt = new Map<number, ReadonlyMap<string, Seen[]>>();
  readonly #lastChanged = new Map<string, { readonly person: number; readonly revision: number }>();
  /** Each table as each person last put it back, while it has stood since: no removal of it stored after. */
  readonly #putBack = new Map<string, Map<number, StoredPutBack>>();
  /** The tables each person brought back on their own screen and no save of theirs has stored since. */
  readonly #broughtBack: Map<string, BroughtBack>[];
  /** The tables each person's last act put back, however it was stored since. */
  readonly #lastPutBack: Map<string, BroughtBack>[];
  /** Of those, the ones someone else has acted on since while both were in the live room, so that it reached that person's screen. */
  readonly #metLive: Set<string>[];
  /** The tables a step of each person's came to while they stood on their screen, and how it left them, until they act on them again. */
  readonly #landed: Map<string, Seen>[];
  /**
   * The piece each person's last put-back of a table is on their own page, until their page holds the revision that
   * stored it. Taken away and brought back again meanwhile, it is that same piece, put back once.
   */
  readonly #piecePutBack: Map<string, { readonly back: BroughtBack; readonly storedIn: number | null }>[];
  /** The tables each person's page has held as stored, at any act of theirs: a step returns only such a one as a put-back. */
  readonly #heldAsStored: Set<string>[];
  /** Each person's removals that stand as their last act on the table: the revision their page held. */
  readonly #tookAway: Map<string, number>[];
  /** Each person's saves that were never answered, so that they may have been stored: their revision, the tables they sent, and what they carried. */
  readonly #unanswered: { readonly revision: number; readonly tables: ReadonlySet<string>; readonly carried: Carried }[][];
  /** Attempts among those whose answer never came that cannot have been stored: another writer stored the next revision. */
  readonly #cannotLand = new WeakSet();
  /** Each save not answered yet, while it is out: whose, the revision it was sent on, and what it carried. */
  readonly #out = new Set<{ readonly person: number; readonly revision: number; readonly carried: Carried }>();
  /** Each person and revision a save of that person's was stored on, as "person|revision": no other save of theirs on it was. */
  readonly #storedFrom = new Set<string>();
  /** Each person's saves that were never answered, kept for good: when they went, and the put-backs in them worked on since, as each stood. */
  readonly #sentUnheard: { readonly revision: number; readonly atMs: number; readonly workedOn: ReadonlyMap<string, Seen> }[][];
  /** When each person last did anything to each table. */
  readonly #actedAt: Map<string, number>[];
  /** Each person's page, once open: read only to see whether a table still stands there as they left it. */
  #pages: readonly (() => Page)[] = [];
  /** Each person's work on a put-back, not stored yet, that someone else has changed the table over while both were in the live room. */
  readonly #changedLive: Map<string, Seen>[];
  /** Of that, the work that had given way on their page when the other then took the table away, and when they did. */
  readonly #goneLive: Map<string, { readonly seen: Seen; readonly atMs: number }>[];
  readonly #server: StandInServer;
  readonly #people: readonly { readonly userId: string; readonly name: string }[];
  readonly #say: (line: string) => void;
  readonly #unsent: Map<string, Unsent>[];
  /**
   * Each person's tables whose step back was taken for no act once a refusal said no save of theirs on that revision
   * could have stored the act it went over, until they act on the table again: told apart in the line of a save that then
   * changes it.
   */
  readonly #withdrawn: Set<string>[];
  readonly #keepsAllAt: number[];
  /** The revision each person's kept version was made from. */
  readonly #keepsFrom: number[];
  /**
   * Each person's own reference for each table: how it stood on their screen before their first act on it not yet
   * stored, and after a save of theirs that carried their act, how that save stored it. An act that leaves the table
   * there is no act.
   */
  readonly #reference: Map<string, Seen | null>[];
  readonly #carried = new Map<string, Carried>();
  #stored: Map<string, Seen[]>;
  /** Each person's acts a save of theirs stored, by table: its revision, whether its answer reached them, and when. */
  readonly #storedActs: Map<string, { readonly revision: number; readonly heard: boolean; readonly atMs: number }>[];
  /** The tables whose acts each person gave up with "Show their version", until they act on them again. */
  readonly #givenUp: Set<string>[];
  /** When each person's page last reloaded. */
  readonly #reloadedAt: number[];
  /** What happened, in order: the story the orders are recognised by. */
  readonly #story: Moment[] = [];
  /** Why each save that changed a table did: an act of its person's, their kept version, or nothing of theirs ("revision|table"). */
  readonly #why = new Map<string, "act" | "kept" | "none">();
  /** Each table's mark in the layout as last stored. */
  #marks: Map<string, string | null>;
  /**
   * Called as a person's save is about to leave (`removes`: the tables it takes away), just after it has gone, and as a
   * revision is stored: the moves of the wide family hang on these, and the other families leave them be.
   */
  beforeSend: ((person: number, removes: readonly string[]) => void) | null = null;
  afterSend: ((person: number, removes: readonly string[]) => void) | null = null;
  afterStored: ((commit: Commit) => void) | null = null;

  constructor(server: StandInServer, people: readonly { readonly userId: string; readonly name: string }[], say: (line: string) => void) {
    this.#server = server;
    this.#people = people;
    this.#say = say;
    this.#unsent = people.map(() => new Map<string, Unsent>());
    this.#withdrawn = people.map(() => new Set<string>());
    this.#keepsAllAt = people.map(() => -1);
    this.#keepsFrom = people.map(() => -1);
    this.#broughtBack = people.map(() => new Map<string, BroughtBack>());
    this.#lastPutBack = people.map(() => new Map<string, BroughtBack>());
    this.#metLive = people.map(() => new Set<string>());
    this.#landed = people.map(() => new Map<string, Seen>());
    this.#piecePutBack = people.map(() => new Map<string, { readonly back: BroughtBack; readonly storedIn: number | null }>());
    this.#heldAsStored = people.map(() => new Set<string>());
    this.#tookAway = people.map(() => new Map<string, number>());
    this.#unanswered = people.map(() => []);
    this.#sentUnheard = people.map(() => []);
    this.#actedAt = people.map(() => new Map<string, number>());
    this.#changedLive = people.map(() => new Map<string, Seen>());
    this.#goneLive = people.map(() => new Map<string, { readonly seen: Seen; readonly atMs: number }>());
    this.#reference = people.map(() => new Map<string, Seen | null>());
    this.#storedActs = people.map(() => new Map());
    this.#givenUp = people.map(() => new Set<string>());
    this.#reloadedAt = people.map(() => -1);
    this.#stored = storedByName(server.rows);
    this.#marks = marksOf(server.rows);
    this.#tablesAt.set(server.revision, new Set(this.#stored.keys()));
    this.#statesAt.set(server.revision, this.#stored);
    const commits = server.commits;
    const push = commits.push.bind(commits);
    commits.push = (...added: Commit[]): number => {
      const length = push(...added);
      for (const commit of added) {
        this.#judge(commit);
        this.afterStored?.(commit);
      }
      return length;
    };
  }

  /** The stand-in's fetch, noting what each save carries as it is sent. */
  readonly fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(href, "http://stand-in.invalid").pathname;
    if ((init?.method ?? "GET") !== "POST" || !/\/objects\/batch$/u.test(path) || typeof init?.body !== "string") {
      return this.#server.fetch(input, init);
    }
    const token = new Headers(init.headers).get("Authorization")?.replace(/^Bearer /u, "") ?? "";
    const person = this.#people.findIndex((one) => one.userId === token);
    const body = JSON.parse(init.body) as { readonly expectedRevision?: unknown; readonly objects?: readonly { readonly positionY: number }[] };
    if (person < 0 || typeof body.expectedRevision !== "number") return this.#server.fetch(input, init);
    const revision = body.expectedRevision;
    const carried: Carried = {
      unsent: new Map(this.#unsent[person]), broughtBack: new Map(this.#broughtBack[person]), landed: new Map(this.#landed[person]),
      keepsAllAt: this.#keepsAllAt[person] ?? -1, keepsFrom: this.#keepsFrom[person] ?? -1,
    };
    this.#carried.set(`${String(person)}|${String(revision)}`, carried);
    const out = { person, revision, carried };
    this.#out.add(out);
    const tables = new Set((body.objects ?? []).map((piece) => nameOf(piece.positionY)));
    const removes = [...carried.unsent].filter(([, act]) => act.seen === null).map(([name]) => name);
    this.#story.push({ kind: "sent", person, at: Date.now(), held: revision, carries: [...tables], removes });
    this.beforeSend?.(person, removes);
    const answering = this.#server.fetch(input, init);
    // Beside the answer, never in its way: whether the save was refused, or may have been stored for all its page can tell.
    const workedOn = this.#workOnPutBacks(person);
    const atMs = Date.now();
    const unanswered = (): void => {
      this.#unanswered[person]?.push({ revision, tables, carried });
      this.#sentUnheard[person]?.push({ revision, atMs, workedOn });
    };
    void answering.then((answer) => {
      this.#out.delete(out);
      const last = this.#server.commits.at(-1);
      const sentTwice = answer.status === 409 && last?.by === token && last.revision === revision + 1;
      if (answer.status >= 500 || sentTwice) unanswered();
      else if (answer.status >= 400) {
        this.#story.push({ kind: "refused", person, at: Date.now(), held: revision });
        // Another writer stored the revision after this one: no save of this person's on this revision can have been stored,
        // not even one of their earlier attempts whose answer never came, and their page can tell (the refusal names that writer).
        const next = this.#server.commits.find((commit) => commit.revision === revision + 1);
        if (answer.status === 409 && next !== undefined && next.by !== token) this.#settleAttemptsOn(person, revision);
        this.#withdrawStepBacks(person, carried);
      }
    }, () => {
      this.#out.delete(out);
      unanswered();
    });
    this.afterSend?.(person, removes);
    return answering;
  };

  /** The person's own act (`step`: a step back or forward, and which): what it changed on their own screen, table by table. */
  act(person: number, page: () => Page, run: () => void, step: Pressed | false = false): readonly (readonly [string, Seen | null])[] {
    const held = page();
    const before = pageByName(held.objects);
    for (const name of this.#tablesAt.get(held.configRevision ?? -1) ?? []) this.#heldAsStored[person]?.add(name);
    const changes: string[] = [];
    if (step !== false) {
      this.#story.push({
        kind: "pressed", person, at: Date.now(), held: held.configRevision ?? -1, step, whileSaving: held.isSaving,
        standing: [...this.#tookAway[person]?.keys() ?? []].filter((name) => before.has(name)), changes,
      });
    }
    run();
    const after = pageByName(page().objects);
    const changed: [string, Seen | null][] = [];
    for (const name of new Set([...before.keys(), ...after.keys()])) {
      const was = before.get(name) ?? [];
      const now = after.get(name) ?? [];
      if (sameStates(was, now)) continue;
      const seen = now[0] ?? null;
      changed.push([name, seen]);
      changes.push(name);
      this.#actedAt[person]?.set(name, Date.now());
      this.#reachesOthers(person, name, seen);
      // Taken away by them last, standing again by someone else's doing, and changed by their step: it came to put it back.
      const landed = step !== false && was.length === 1 && now.length === 1 && this.#tookAway[person]?.has(name) === true;
      this.#bringsBack(person, name, was.length === 0, seen, held);
      if (seen === null) this.#story.push({ kind: "removed", person, at: Date.now(), held: held.configRevision ?? -1, table: name });
      else if (step === false) this.#story.push({ kind: "worked", person, at: Date.now(), held: held.configRevision ?? -1, table: name });
      if (landed && seen !== null) this.#landed[person]?.set(name, seen);
      else this.#landed[person]?.delete(name);
      const act = this.#note(person, name, was[0] ?? null, seen, held.configRevision ?? -1);
      this.#say(`judge: ${this.#people[person]?.name ?? ""}'s act leaves ${name} ${seen === null ? "gone" : seenKey(seen)}${act ? "" : " (as they had it: no act)"}`);
    }
    return changed;
  }

  /** The person's page reloads: what it sends after is told apart from what it sent before. */
  reloads(person: number): void {
    this.#story.push({ kind: "reloaded", person, at: Date.now() });
    this.#reloadedAt[person] = Date.now();
    this.#unanswered[person]?.splice(0);
  }

  /** "Keep mine": the chooser's next save is their act on every table. Their version was made from `fromRevision`. */
  keepsAll(person: number, fromRevision: number): void {
    this.#story.push({ kind: "kept", person, at: Date.now() });
    const waiting = (this.#keepsAllAt[person] ?? -1) >= 0;
    this.#keepsFrom[person] = waiting ? Math.min(this.#keepsFrom[person] ?? fromRevision, fromRevision) : fromRevision;
    this.#keepsAllAt[person] = Date.now();
  }

  /**
   * Whether this person's last act on the table, a removal no save stored, was given up to a put-back's mark: someone
   * else's save left the table under a mark that the revision their page held then did not have.
   */
  givenUpToAMark(person: number, name: string): boolean {
    const held = this.#tookAway[person]?.get(name);
    if (held === undefined) return false;
    const marked = (rows: readonly PlacedObject[] | undefined): string | null => markOf(rows?.find((row) => nameOf(row.positionY) === name));
    const known = marked(this.#server.commits.find((commit) => commit.revision === held)?.rows);
    return this.#server.commits.some((commit) => {
      const mark = commit.revision > held && commit.by !== this.#people[person]?.userId ? marked(commit.rows) : null;
      return mark !== null && mark !== known;
    });
  }

  /**
   * Whether this person's last act on the table, a removal no save stored, was given up to a change made since: it went
   * in a save never answered, on the revision their page held, and someone else's save stored the table otherwise than
   * that revision had it, the layout coming to two or more revisions past it. Says what the first save that changed the
   * table was: made by an act of its person's, by their kept version, or by nothing of theirs (a save no act explains);
   * "unrecorded" where no save that changed it is on record; null where it was not given up so.
   */
  givenUpToAChange(person: number, name: string): "act" | "kept" | "none" | "unrecorded" | null {
    const held = this.#tookAway[person]?.get(name);
    if (held === undefined || this.#server.revision < held + 2) return null;
    if (this.#unanswered[person]?.some((save) => save.revision === held && !save.tables.has(name)) !== true) return null;
    const then = single(this.#statesAt.get(held)?.get(name));
    if (then === undefined || then === null) return null;
    const otherwise = (commit: Commit): boolean => commit.revision > held && commit.by !== this.#people[person]?.userId
      && !sameSeen(single(storedByName(commit.rows).get(name)) ?? null, then);
    if (!this.#server.commits.some(otherwise)) return null;
    const changing = this.#server.commits.find((commit) => otherwise(commit) && this.#why.has(`${String(commit.revision)}|${name}`));
    return changing === undefined ? "unrecorded" : this.#why.get(`${String(changing.revision)}|${name}`) ?? "none";
  }

  /** Whether this person's step just now put the table back (it may be taken away again, or worked on, from here). */
  putBackJustNow(person: number, name: string): boolean {
    return this.#lastPutBack[person]?.has(name) === true;
  }

  /**
   * The orders this session met, each as "table by person (order)", told by the moments of its story with the copies each
   * person's page came to read (`held`, as the planner records them) among them: how the session ends is told elsewhere.
   */
  orders(held: readonly (readonly { readonly atMs: number; readonly revision: number }[])[]): string[] {
    const { story, tables } = this.#told(held);
    const found: string[] = [];
    for (const order of ORDERS) {
      for (const [who, person] of this.#people.entries()) {
        for (const table of tables) {
          const met = meets(story, order.steps(who, table, 1 - who));
          if (met !== null && (order.also?.(story, met, who, table) ?? true)) found.push(`${table} by ${person.name} (${order.name})`);
        }
      }
    }
    return found;
  }

  /**
   * How far each order's moments got in this session, at best, for either person and any table: the number of its steps
   * met in order, all of them where the order was met. A count of none is then told from one that came close.
   */
  ordersReached(held: readonly (readonly { readonly atMs: number; readonly revision: number }[])[]): Record<string, number> {
    const { story, tables } = this.#told(held);
    return Object.fromEntries(ORDERS.map((order) => [order.name, Math.max(0, ...this.#people.flatMap((_, who) => [...tables]
      .map((table) => reaches(story, order.steps(who, table, 1 - who)))))]));
  }

  /** The story with the copies each page came to read among its moments, in order, and every table it names. */
  #told(held: readonly (readonly { readonly atMs: number; readonly revision: number }[])[]): { readonly story: readonly Moment[]; readonly tables: ReadonlySet<string> } {
    const marksAt = new Map(this.#story.flatMap((moment): [number, ReadonlyMap<string, string | null>][] => (moment.kind === "stored" ? [[moment.revision, moment.marks]] : [])));
    const reads = held.flatMap((own, person) => own.map((read): Moment => ({
      kind: "read", person, at: read.atMs, revision: read.revision, marks: marksAt.get(read.revision) ?? new Map(),
    })));
    const story = [...this.#story, ...reads].sort((a, b) => a.at - b.at);
    const tables = new Set([...this.#everStored, ...this.#stored.keys(), ...story.flatMap((moment) => ("table" in moment ? [moment.table] : []))]);
    return { story, tables };
  }

  /** Whether this person's last act on the table put it back, and left it so: nothing else of theirs was done to it since. */
  lastPutBackSo(person: number, name: string, state: Seen | null): boolean {
    const back = this.#lastPutBack[person]?.get(name);
    return back !== undefined && sameSeen(back.seen, state);
  }

  /**
   * Whether this person's last act on the table put it back with work of theirs from before they took it away, which no
   * save had stored, and the work is gone: the table ends (`ended`) without it, and no save of theirs has stored it since.
   * "live" where the other changed the table on their screen meanwhile. `state`: how that last act left the table.
   */
  ownWorkGone(person: number, name: string, state: Seen | null, ended: Seen | null): "gave way" | "live" | null {
    const back = this.#lastPutBack[person]?.get(name);
    if (back === undefined || back.ownWorkOver === null || !sameSeen(back.seen, state) || holdsWork(ended, back)) return null;
    const { userId } = this.#people[person] ?? { userId: "" };
    if (this.#server.commits.some((commit) => commit.by === userId && commit.atMs >= back.atMs
      && (storedByName(commit.rows).get(name) ?? []).some((one) => holdsWork(one, back)))) return null;
    return this.#metLive[person]?.has(name) === true ? "live" : "gave way";
  }

  /** The pages are open, in the people's order. */
  opened(pages: readonly (() => Page)[]): void {
    this.#pages = pages;
  }

  /** The tables this person has put back, not stored yet, and has worked on since: how they left each. */
  #workOnPutBacks(person: number): Map<string, Seen> {
    return new Map([...this.#broughtBack[person] ?? []].flatMap(([name, back]): [string, Seen][] => {
      const seen = this.#unsent[person]?.get(name)?.seen ?? null;
      return seen === null || sameSeen(seen, back.seen) ? [] : [[name, seen]];
    }));
  }

  /** What this act on a table, which leaves it so, does to the other's work on a put-back of it; the person's own work starts afresh. */
  #reachesOthers(person: number, name: string, seen: Seen | null): void {
    this.#changedLive[person]?.delete(name);
    this.#goneLive[person]?.delete(name);
    const inRoom = this.#people.every((one) => this.#server.inRoom(one.userId));
    this.#people.forEach((_, other) => {
      if (other !== person && inRoom && this.#lastPutBack[other]?.has(name) === true) this.#metLive[other]?.add(name);
      const work = other === person ? undefined : this.#workOnPutBacks(other).get(name);
      if (work === undefined) return;
      if (seen !== null) {
        if (inRoom) this.#changedLive[other]?.set(name, work);
        return;
      }
      const onTheirs = pageByName(this.#pages[other]?.().objects ?? []).get(name) ?? [];
      const gaveWay = this.#changedLive[other]?.has(name) === true && !onTheirs.some((one) => sameSeen(one, work));
      if (gaveWay) this.#goneLive[other]?.set(name, { seen: work, atMs: Date.now() });
    });
  }

  /**
   * The tables this person had put back and worked on, not stored yet, where that work gave way to the other's live
   * change and the other then took the table away, in a save that was stored: gone, with work no save ever stored.
   */
  workGoneLive(person: number): string[] {
    const { userId, name: who } = this.#people[person] ?? { userId: "", name: "" };
    const has = (commit: Commit, name: string): readonly Seen[] => storedByName(commit.rows).get(name) ?? [];
    return [...this.#goneLive[person] ?? []].filter(([name, { seen, atMs }]) => this.#givenUp[person]?.has(name) !== true
      && this.#server.commits.some((commit) => commit.by !== userId && commit.atMs >= atMs && has(commit, name).length === 0)
      && !this.#server.commits.some((commit) => commit.by === userId && has(commit, name).some((one) => sameSeen(one, seen))))
      .map(([name]) => `${name} by ${who}`);
  }

  /**
   * The tables this person had put back and worked on, in a save never answered nor stored, that the next copy they read
   * (`held`: the revisions their page came to hold) had standing by someone else's doing, and that no save of theirs has
   * stored as they left them since: the other's stands. Not where they did more to the table, or took the other version.
   */
  workGivenWay(person: number, held: readonly { readonly atMs: number; readonly revision: number }[]): string[] {
    const { userId, name: who } = this.#people[person] ?? { userId: "", name: "" };
    const commits = this.#server.commits;
    const tableIn = (commit: Commit | undefined, name: string): Seen | null | undefined => single(storedByName(commit?.rows ?? []).get(name));
    const told = new Map<string, string>();
    for (const { revision, atMs, workedOn } of this.#sentUnheard[person] ?? []) {
      const read = held.find((one) => one.atMs > atMs && one.revision > revision)?.revision;
      if (read === undefined || commits.some((commit) => commit.revision === revision + 1 && commit.by === userId)) continue;
      for (const [name, seen] of workedOn) {
        const standing = tableIn(commits.find((commit) => commit.revision === read), name) ?? null;
        if (standing === null || (this.#actedAt[person]?.get(name) ?? -1) > atMs || this.#givenUp[person]?.has(name) === true) continue;
        if (commits.some((commit) => commit.by === userId && commit.revision > revision && sameSeen(tableIn(commit, name) ?? null, seen))) continue;
        told.set(name, `${name} by ${who} (read ${read === revision + 1 ? "one revision" : "two or more revisions"} on)`);
      }
    }
    return [...told.values()];
  }

  /** "Show their version": the chooser's acts not yet stored are given up. */
  givesUp(person: number): void {
    for (const name of this.#unsent[person]?.keys() ?? []) {
      this.#givenUp[person]?.add(name);
      this.#reference[person]?.delete(name);
    }
    this.#unsent[person]?.clear();
    this.#broughtBack[person]?.clear();
    this.#lastPutBack[person]?.clear();
    this.#landed[person]?.clear();
    this.#piecePutBack[person]?.clear();
    this.#tookAway[person]?.clear();
    this.#keepsAllAt[person] = -1;
  }

  /**
   * A table an act took off the person's screen, or brought back on it. It is a put-back only where a planner cannot
   * tell the table is still stored: the revision their page holds has no such table, a save of theirs is out, or one
   * that went without it on that revision was never answered. Otherwise the step returns the row itself, as it was: nobody
   * had taken the table away. A table their page never held as stored is a new one of theirs, not a put-back.
   */
  #bringsBack(person: number, name: string, wasGone: boolean, seen: Seen | null, held: Page): void {
    const broughtBack = this.#broughtBack[person];
    const pieces = this.#piecePutBack[person];
    if (broughtBack === undefined || pieces === undefined) return;
    this.#lastPutBack[person]?.delete(name);
    this.#metLive[person]?.delete(name);
    const heldRevision = held.configRevision ?? -1;
    const piece = pieces.get(name);
    const samePiece = piece !== undefined && (piece.storedIn === null || heldRevision < piece.storedIn);
    if (seen === null) {
      broughtBack.delete(name);
      if (!samePiece) pieces.delete(name);
      this.#tookAway[person]?.set(name, heldRevision);
      return;
    }
    const tookAwayOn = this.#tookAway[person]?.get(name);
    this.#tookAway[person]?.delete(name);
    if (!wasGone) return;
    if (samePiece) {
      if (piece.storedIn === null) broughtBack.set(name, piece.back);
      this.#lastPutBack[person]?.set(name, piece.back);
      this.#story.push({ kind: "put back", person, at: Date.now(), held: heldRevision, table: name });
      return;
    }
    if (this.#heldAsStored[person]?.has(name) !== true) return;
    const mayBeGone = held.isSaving || this.#tablesAt.get(heldRevision)?.has(name) !== true
      || this.#unanswered[person]?.some((save) => save.revision === heldRevision && !save.tables.has(name)) === true;
    if (!mayBeGone) return;
    // As the revision their page held when they took it away stored it: anything else on it is work of theirs no save stored,
    // unless some revision from that one on stored the table as it came back (a save of theirs whose answer was lost).
    const storedThen = tookAwayOn === undefined ? undefined : single(this.#statesAt.get(tookAwayOn)?.get(name));
    const storedAsItCame = (): boolean => [...this.#statesAt].some(([revision, states]) => revision >= (tookAwayOn ?? -1)
      && sameSeen(single(states.get(name)) ?? null, seen));
    const ownWorkOver = storedThen !== undefined && storedThen !== null && !sameSeen(seen, storedThen) && !storedAsItCame() ? storedThen : null;
    const back: BroughtBack = { atMs: Date.now(), seen, heldRevision, ownWorkOver };
    broughtBack.set(name, back);
    this.#lastPutBack[person]?.set(name, back);
    pieces.set(name, { back, storedIn: null });
    this.#story.push({ kind: "put back", person, at: Date.now(), held: heldRevision, table: name });
  }

  /**
   * The person's act on a table, kept until a save of theirs stores it, unless it leaves the table as their own
   * reference has it: a step back of an act not yet sent, or back and forward over one a save of theirs stored.
   */
  #note(person: number, name: string, before: Seen | null, seen: Seen | null, heldRevision: number): boolean {
    this.#givenUp[person]?.delete(name);
    this.#withdrawn[person]?.delete(name);
    const reference = this.#reference[person];
    const unsent = this.#unsent[person];
    if (reference === undefined || unsent === undefined) return false;
    // With no act of theirs waiting, what is on their screen is what they have: a colleague's change their page has
    // taken in since is part of it, so taking away a table somebody put back is an act, however they left it last.
    if (!reference.has(name) || !unsent.has(name)) reference.set(name, before);
    // Back where their reference has it, it is no act, unless a save of theirs that carried the act it takes back, and
    // has not stored it, is out or went unanswered: for all their page can tell, that save stores it, and this takes it back.
    if (sameSeen(seen, reference.get(name) ?? null) && !this.#carriedMayBeStored(person, name, heldRevision)) {
      unsent.delete(name);
      return false;
    }
    unsent.set(name, { seen, atMs: Date.now(), firstAtMs: unsent.get(name)?.firstAtMs ?? Date.now(), heldRevision });
    return true;
  }

  /** The attempts of this person's on this revision whose answer never came can no longer be stored: another writer stored the next one. */
  #settleAttemptsOn(person: number, revision: number): void {
    for (const attempt of this.#unanswered[person] ?? []) {
      if (attempt.revision === revision) this.#cannotLand.add(attempt);
    }
  }

  /**
   * A save of this person's was refused: nothing it carried was stored, and their page can tell. A step back made while
   * it was out, which leaves a table it carried as their own reference has it, was counted as an act because that save
   * might yet have stored what the step takes back; it is no act now, unless another save of theirs that carried the act
   * may still store it. Their next save changing that table is then one no act of theirs explains. A table the step
   * brought back from absence stays an act whatever became of the removal it took back: a put-back is the person's act
   * (the second rule, too, holds the table to where its last person left it), and their planner keeps it over a
   * colleague's removal made without knowing of it.
   */
  #withdrawStepBacks(person: number, carried: Carried): void {
    for (const [name, act] of [...this.#unsent[person] ?? []]) {
      if (!carried.unsent.has(name) || !sameSeen(act.seen, this.#reference[person]?.get(name) ?? null)) continue;
      if (this.#broughtBack[person]?.has(name) === true) continue;
      if (this.#carriedMayBeStored(person, name, act.heldRevision)) continue;
      this.#unsent[person]?.delete(name);
      this.#withdrawn[person]?.add(name);
    }
  }

  /**
   * Whether a save of this person's that carried an act on this table may yet be storing it, as far as their page can
   * tell, though it has not: it is still out, or it went unanswered on the revision their page holds, and no save of
   * theirs was stored on its revision. One that was stored has made their reference that table as it stored it.
   */
  #carriedMayBeStored(person: number, name: string, heldRevision: number): boolean {
    const notStored = (revision: number): boolean => !this.#storedFrom.has(`${String(person)}|${String(revision)}`);
    return [...this.#out].some((out) => out.person === person && notStored(out.revision) && out.carried.unsent.has(name))
      || (this.#unanswered[person] ?? []).some((save) => save.revision === heldRevision && notStored(save.revision) && !this.#cannotLand.has(save)
        && save.carried.unsent.has(name));
  }

  /**
   * What a change no act of the saver's explains repeats, for sorting by cause (never to excuse one): an act they gave
   * up with the other version, a step back of theirs taken for no act once a refusal said the save it was pressed over
   * could not have stored the act, an act a save of theirs stored already (its answer lost or heard, and whether the
   * page reloaded since), or nothing of theirs at all.
   */
  #repeats(person: number, name: string): string {
    if (this.#givenUp[person]?.has(name) === true) return "given up";
    if (this.#withdrawn[person]?.has(name) === true) return "step back over a refused save";
    const stored = this.#storedActs[person]?.get(name);
    if (stored === undefined) return "never acted on";
    if ((this.#reloadedAt[person] ?? -1) > stored.atMs) return "stored, then reloaded";
    return stored.heard ? "stored, answered" : "stored, answer lost";
  }

  /** How a save by this person took away a table someone else had put back unread by them; empty when it did not. */
  #unreadPutBack(person: number, name: string, removal: { readonly atMs: number; readonly heldRevision: number }): string {
    const others = [...this.#putBack.get(name) ?? []].filter(([who]) => who !== person).map(([, putBack]) => putBack);
    const last = others.sort((a, b) => a.revision - b.revision).at(-1);
    if (last === undefined) return "";
    if (removal.atMs < last.actAt) return " (after a put-back)";
    return removal.atMs < last.storedAt || removal.heldRevision < last.revision ? " (after a put-back it had not seen)" : "";
  }

  /**
   * Whether this save wrote over a table someone else had stored since its person brought it back, as they brought it
   * back: a put-back that came with work of theirs no save had stored, done before they took it away, is not bare.
   */
  #bareOver(person: number, name: string, carried: Carried | undefined, was: readonly Seen[], now: readonly Seen[]): boolean {
    const back = carried?.broughtBack.get(name);
    if (carried === undefined || back === undefined || back.ownWorkOver !== null || carried.keepsAllAt >= 0 || was.length !== 1 || now.length !== 1) return false;
    const left = carried.unsent.get(name);
    const last = this.#lastChanged.get(name);
    return sameSeen(now[0] ?? null, back.seen) && (left === undefined || sameSeen(left.seen, back.seen))
      && last !== undefined && last.person !== person && last.revision > back.heldRevision;
  }

  /** What became of each table's put-backs in this save: those it took away are over, and those it stores stand from now. */
  #settlePutBacks(commit: Commit, person: number, before: ReadonlyMap<string, Seen[]>, after: ReadonlyMap<string, Seen[]>, carried: Carried | undefined): void {
    for (const name of new Set([...before.keys(), ...after.keys()])) {
      const was = before.get(name) ?? [];
      const now = after.get(name) ?? [];
      if (now.length > 1) this.storedTwice.add(name);
      if (!sameStates(was, now)) this.#lastChanged.set(name, { person, revision: commit.revision });
      if (now.length === 0) {
        this.#putBack.delete(name);
        continue;
      }
      if (carried === undefined || !this.#everStored.has(name)) continue;
      const back = carried.broughtBack.get(name);
      const act = carried.unsent.get(name);
      // "Keep mine" puts back a table the version it was chosen over lacked, or had only because someone put it back since.
      const others = [...this.#putBack.get(name) ?? []].some(([who, putBack]) => who !== person && putBack.revision > carried.keepsFrom);
      const kept = carried.keepsAllAt >= 0 && (was.length === 0 || others);
      const placedAgain = was.length === 0 && act !== undefined;
      const actAt = kept ? Math.max(carried.keepsAllAt, back?.atMs ?? -1) : back?.atMs ?? (placedAgain ? act.firstAtMs : undefined);
      if (actAt === undefined) continue;
      this.putBacks.push(`${kept ? "kept" : was.length === 0 ? "placed" : "met standing"} ${name} by ${this.#people[person]?.name ?? ""}`);
      const putBack = this.#putBack.get(name) ?? new Map<number, StoredPutBack>();
      this.#putBack.set(name, putBack.set(person, { actAt, storedAt: Date.now(), revision: commit.revision }));
    }
  }

  #judge(commit: Commit): void {
    const person = this.#people.findIndex((one) => one.userId === commit.by);
    const before = this.#stored;
    const after = storedByName(commit.rows);
    this.#stored = after;
    this.#tablesAt.set(commit.revision, new Set(after.keys()));
    this.#statesAt.set(commit.revision, after);
    for (const name of before.keys()) this.#everStored.add(name);
    const carried = this.#carried.get(`${String(person)}|${String(commit.revision - 1)}`);
    if (person >= 0) this.#storedFrom.add(`${String(person)}|${String(commit.revision - 1)}`);
    const who = this.#people[person]?.name ?? commit.by;
    const changes: string[] = [];
    const tookAway: string[] = [];
    const placed: string[] = [];
    for (const name of new Set([...before.keys(), ...after.keys()])) {
      const was = before.get(name) ?? [];
      const now = after.get(name) ?? [];
      if (sameStates(was, now)) continue;
      const what = now.length === 0 ? "took away" : was.length === 0 ? "placed" : now.length > was.length ? "placed again" : "changed";
      changes.push(`${what} ${name}`);
      if (what === "took away") tookAway.push(name);
      else if (what === "placed" && this.#everStored.has(name)) placed.push(name);
      const bareOver = what === "changed" && this.#bareOver(person, name, carried, was, now);
      if (bareOver) this.writtenOverBare.push(`${what} ${name} by ${who}`);
      const landed = carried?.landed.get(name);
      if (what === "changed" && landed !== undefined && now.length === 1 && sameSeen(now[0] ?? null, landed) && this.#lastChanged.get(name)?.person !== person) {
        this.writtenOverByAStep.push(`${what} ${name} by ${who}`);
      }
      // Explained by an act of the saver's that no save had stored when this one was sent, or by "Keep mine" (an act on
      // every table): two people's acts on one table meet in the product's merge, which takes the later save.
      if (carried !== undefined && (carried.keepsAllAt >= 0 || carried.unsent.has(name))) {
        const act = carried.unsent.get(name);
        const by = Math.max(act?.atMs ?? -1, carried.keepsAllAt);
        // Who keeps their version was shown the other first: everything in that one was read.
        const heldRevision = act !== undefined && act.atMs > carried.keepsAllAt ? act.heldRevision : commit.revision;
        const taken = what === "took away" ? this.#unreadPutBack(person, name, { atMs: by, heldRevision }) : "";
        if (taken !== "") this.putBacksTaken.push(`${name} by ${who}${taken}`);
        if (by < (this.#storedActAt.get(name) ?? -1)) {
          const shape = what !== "changed" ? taken : bareOver ? " (a put-back, nothing else done to it)"
            : carried.keepsAllAt >= 0 ? " (their version kept)" : carried.broughtBack.has(name) ? " (a put-back, and more done to it)" : "";
          this.olderActs.push(`${what} ${name} by ${who}${shape}`);
          this.#say(`judge: ${who}'s save ${what} ${name} by an act older than the one it stood by (the merge takes the later save)`);
        }
        this.#storedActAt.set(name, Math.max(by, this.#storedActAt.get(name) ?? -1));
        this.#why.set(`${String(commit.revision)}|${name}`, carried.unsent.has(name) ? "act" : "kept");
        continue;
      }
      // A save nothing explains stamps nothing: an older act is counted only against an act of a person's.
      this.#storedActAt.delete(name);
      const repeats = this.#repeats(person, name);
      if (what === "took away" && [...this.#putBack.get(name)?.keys() ?? []].some((one) => one !== person)) {
        this.putBacksTaken.push(`${name} by ${who} (a put-back, by no act of theirs)`);
      }
      this.unexplained.push(`${what} ${name} by ${who} (${repeats})`);
      this.#why.set(`${String(commit.revision)}|${name}`, "none");
      this.#say(`judge: ${who}'s save ${what} ${name}, which no act of theirs not yet stored did (${repeats})`);
    }
    // A table stored again with no mark, or that lost the one it had: a put-back as a page of the previous release leaves it.
    const marks = marksOf(commit.rows);
    const bare = [...marks].filter(([name, mark]) => mark === null
      && ((this.#marks.get(name) ?? null) !== null || (!this.#marks.has(name) && this.#everStored.has(name)))).map(([name]) => name);
    this.#marks = marks;
    this.#story.push({
      kind: "stored", person, at: Date.now(), revision: commit.revision, heard: commit.heard,
      keptAll: carried !== undefined && carried.keepsAllAt >= 0, tookAway, placed, bare, marks,
    });
    this.#settlePutBacks(commit, person, before, after, carried);
    this.#say(`judge: revision ${String(commit.revision)} by ${who}${commit.heard ? "" : ", its answer lost"}: ${changes.join(", ") || "no change"}`);
    if (carried === undefined || person < 0) return;
    // A table this save carried back is stored as brought back once; brought back again since, it waits for the next.
    for (const [name, back] of carried.broughtBack) {
      if (this.#broughtBack[person]?.get(name) === back) this.#broughtBack[person]?.delete(name);
      if (this.#piecePutBack[person]?.get(name)?.back === back) this.#piecePutBack[person]?.set(name, { back, storedIn: commit.revision });
    }
    for (const [name, seen] of carried.landed) if (this.#landed[person]?.get(name) === seen) this.#landed[person]?.delete(name);
    const unsent = this.#unsent[person];
    for (const [name, act] of carried.unsent) {
      // The person's reference is now the table as this save stored it: their act, or, where their page gave the act up
      // to what a colleague had done, the table as it stands. A later act that leaves the table so is no act.
      const standing = single(after.get(name));
      const reference = standing === undefined ? act.seen : standing;
      this.#reference[person]?.set(name, reference);
      const later = unsent?.get(name);
      if (unsent === undefined || later === undefined || (later !== act && !sameSeen(later.seen, reference))) continue;
      unsent.delete(name);
      this.#storedActs[person]?.set(name, { revision: commit.revision, heard: commit.heard, atMs: Date.now() });
    }
    if (carried.keepsAllAt >= 0 && this.#keepsAllAt[person] === carried.keepsAllAt) this.#keepsAllAt[person] = -1;
  }
}

// --- the generated sessions ----------------------------------------------------------------------------------------

/** How one person left a table last, and when: null when they took it away. */
interface Left {
  readonly state: Seen | null;
  readonly atMs: number;
}

/** What a table is expected to be at the end, and who acted on it. */
interface Expected {
  state: Seen | null;
  readonly actors: Set<number>;
  last: number;
  /** When the last act on it was. */
  atMs: number;
  /** How each person who acted on it left it last. */
  readonly lefts: Map<number, Left>;
}

type Failure = "gone" | "back" | "twice" | "elsewhere" | "stray";

interface Outcome {
  readonly seed: number;
  readonly ground: Ground;
  /** Whether one of the two was never admitted to the live room. */
  readonly outside: boolean;
  readonly asked: boolean;
  readonly reloaded: boolean;
  readonly storedUnheard: number;
  /** Saves refused for an id another layout has taken. */
  readonly refusedIdentities: number;
  /** Rows a save named more than once. */
  readonly namedTwice: number;
  /** Changes a save made by an act of its person's older than the act the table stood by: told, not judged. */
  readonly olderActs: readonly string[];
  /** Put-backs stored, those a save took away unread, tables written over by one nothing else was done to or by a step that came to one standing, and tables ever stored twice: told. */
  readonly putBacks: readonly string[];
  readonly putBacksTaken: readonly string[];
  readonly writtenOverBare: readonly string[];
  readonly writtenOverByAStep: readonly string[];
  readonly storedTwice: readonly string[];
  /** Work on a put-back, sent in a save never answered nor stored, that gave way to a colleague's put-back of the same table: told. */
  readonly workGivenWay: readonly string[];
  /** Work on a put-back, not stored yet, that gave way to a colleague's live change of the table they then took away: told. */
  readonly workGoneLive: readonly string[];
  /** Tables a save placed, took away or changed that its person had no act on not yet stored. */
  readonly unexplained: readonly string[];
  /** Failures on tables only one person acted on, and every table stored twice, whoever acted on it. */
  readonly own: readonly string[];
  /** Tables both acted on that did not end as the last act left them. */
  readonly shared: readonly string[];
  /** Of those, the ones that ended as neither of them had left it. */
  readonly nobodys: readonly string[];
  /**
   * Of those, the ones whose last act no save stored after it was made; a removal given up to a put-back's mark says so,
   * so does one given up to a change somebody made since, and so does a put-back that left the table as a colleague had it.
   */
  readonly neverSaved: readonly string[];
  /**
   * Tables put back with work of their person's from before they took them away, never stored, that end without it, by
   * the third rule; "(live)" where the other changed the table on their screen meanwhile, which is told and not judged.
   */
  readonly ownWorkGone: readonly string[];
  /** Tables that changed on the screen of a person who was being asked which version to keep. */
  readonly changedWhileAsked: readonly string[];
  /** Rows no table of anyone's accounts for. */
  readonly strays: number;
  readonly unsettled: boolean;
  /** Moves made as a drag on the page makes them: every piece rebuilt through the scene bridge. */
  readonly sceneMoves: number;
  /** Whether it is a session of the wide family. */
  readonly wide: boolean;
  /**
   * The orders it met, told by the moments of its story ("table by person (order)"), and those of them whose table ends
   * losing it or work: gone, or elsewhere, though somebody left it standing there, stored twice, changed by a save no act
   * explains, a put-back taken away unread or written over, or work on one given way. Told, not judged.
   */
  readonly orders: readonly string[];
  readonly ordersLosing: readonly string[];
  /** How far each order's moments got, at best: its steps met in order, all of them where it was met. */
  readonly ordersReached: Readonly<Record<string, number>>;
  /** A session played again from another planner's script: where it could not do what the script says. */
  readonly diverged?: readonly string[];
}

/** One person's turn as it was decided: what they did, to which named table, where. */
interface Turn {
  readonly person: number;
  readonly at: number;
  readonly what: "answer" | "place" | "move" | "dress" | "take away" | "undo" | "redo" | "reload" | "nothing";
  readonly keep?: boolean;
  readonly name?: string;
  readonly x?: number;
  readonly z?: number;
  readonly viaScene?: boolean;
  /** The exact piece the dice chose, acted on in an ordinary run; a played-again session finds its table by name. */
  readonly id?: string;
}

/**
 * A session as it was played, to be played again on another planner: every turn, every save's fate by person and
 * time, and the names of the tables whose ids another layout took.
 */
interface Script {
  readonly seed: number;
  readonly ground: Ground;
  /** Set for a session with one of the two never admitted to the live room. */
  readonly outside?: boolean;
  readonly turns: Turn[];
  readonly fates: { readonly person: string; readonly at: number; readonly how: SaveFate }[];
  readonly elsewhere: string[];
  /** The settling rounds' answers, drawn in order, whether or not a question stood. */
  readonly settles: boolean[];
}

/** `outside`: the second person is never admitted to the live room; the dice, and all else, are the same seed's. */
async function session(
  seed: number, ground: Ground, outside: boolean, replay?: Script, wide = false,
): Promise<{ readonly outcome: Outcome; readonly story: readonly string[]; readonly script: Script }> {
  const script: Script = { seed, ground, ...(outside ? { outside } : {}), turns: [], fates: [], elsewhere: [], settles: [] };
  /** The person the room never admits, by their place among the two; -1: both are admitted. */
  const outsider = outside ? 1 : -1;
  /** Where a played-again session could not do what the script says. */
  const diverged: string[] = [];
  const usedFates = new Set<number>();
  const random = seeded(seed * 7 + (ground === "one grid" ? 1 : 0));
  const between = (low: number, high: number): number => Math.round(low + random() * (high - low));
  // Whether a move goes as the page's drags go, through the scene: dice of its own, so the session's choices stay as they were.
  const sceneDice = seeded(seed * 17 + (ground === "one grid" ? 9 : 4));
  let sceneMoves = 0;
  // The wide family's moves each take dice of their own, drawn only when the move is made, and a fate it forces: the other
  // families' sessions stay what they were.
  gaps.length = 0; storedAt.clear();
  seen.newer = 0; seen.readPress = 0; seen.linkGoes = 0; seen.acts = 0;
  const wideDice = seeded(seed * 29 + (ground === "one grid" ? 7 : 2) + (outside ? 100_003 : 0));
  const forcedFate = new Map<string, SaveFate>();
  const server = new StandInServer({
    knowsIdentities: !OLD_API,
    rows: NAMED_ROWS,
    timing: { commitMs: between(20, 120), answerMs: between(1, 60), announceMs: 0, readMs: between(40, 250) },
  });
  const down = new Set<string>();
  let settling = false;
  let startMs = Date.now();
  const story: string[] = [];
  const say = (line: string): void => { story.push(`${((Date.now() - startMs) / 1000).toFixed(2)} s ${line}`); };
  /** A played-again save takes the fate of the script's save of that person nearest in time, within 1.5 s; else as its link is. */
  const fateAgain = (person: string): SaveFate => {
    const now = Date.now() - startMs;
    let best = -1;
    (replay?.fates ?? []).forEach((one, index) => {
      if (one.person !== person || usedFates.has(index) || Math.abs(one.at - now) > 1_500) return;
      if (best < 0 || Math.abs(one.at - now) < Math.abs((replay?.fates[best]?.at ?? 0) - now)) best = index;
    });
    if (best >= 0) {
      usedFates.add(best);
      return replay?.fates[best]?.how ?? "answered";
    }
    diverged.push(`${String(now)} ${person}: a save with no scripted fate`);
    return settling || !down.has(person) ? "answered" : "dropped-before-commit";
  };
  server.fate = (person): SaveFate => {
    let how: SaveFate;
    const forced = forcedFate.get(person);
    forcedFate.delete(person);
    if (forced !== undefined && !settling) {
      how = forced;
    } else if (replay === undefined) {
      const roll = random();
      how = settling ? "answered"
        : down.has(person) ? (roll < 0.5 ? "dropped-before-commit" : "dropped-after-commit")
          : roll < 0.7 ? "answered" : roll < 0.8 ? "dropped-after-commit" : roll < 0.85 ? "gateway-after-commit"
            : roll < 0.9 ? "sent-twice-after-commit" : roll < 0.95 ? "unavailable" : "dropped-before-commit";
    } else {
      how = fateAgain(person);
    }
    script.fates.push({ person, at: Date.now() - startMs, how });
    say(`${person} saves on ${String(server.revision)}: ${how}`);
    return how;
  };
  server.readFails = (person) => down.has(person);
  server.admits = (person) => person !== PEOPLE[outsider]?.userId;
  const judge = new ActsJudge(server, PEOPLE, say);
  vi.stubGlobal("fetch", judge.fetch);
  const desks = PEOPLE.map((person, index) => new Planner(pages[index] ?? pages[0] as PlannerModules, person, server));
  for (const desk of desks) desk.open();
  judge.opened(desks.map((desk) => () => desk.state));
  await vi.advanceTimersByTimeAsync(3_000);
  startMs = Date.now();

  // Ids of tables taken away that another layout takes: rolled apart from the session's own dice, which stay as they were.
  const elsewhere = seeded(seed * 13 + (ground === "one grid" ? 5 : 2));
  const considered = new Set<string>();
  const othersTakeIds = (): void => {
    const standing = new Set(server.rows.map((row) => row.id));
    for (const id of server.commits.flatMap((commit) => commit.removed)) {
      if (considered.has(id) || standing.has(id)) continue;
      considered.add(id);
      const row = [...server.commits].reverse().flatMap((commit) => commit.rows).find((one) => one.id === id)
        ?? NAMED_ROWS.find((one) => one.id === id);
      const name = row === undefined ? "" : nameOf(row.positionY);
      if (replay === undefined ? elsewhere() >= 0.4 : !replay.elsewhere.includes(name)) continue;
      server.takenElsewhere.add(id);
      script.elsewhere.push(name);
      say(`another layout takes the id ${id} (${name})`);
    }
  };

  // What each person saw as they began to be asked which version to keep, until they answer.
  const seenWhenAsked = new Map<number, readonly EditorObject[]>();
  const watching = desks.map((desk, person) => desk.page.store.useEditorStore.subscribe((state, previous) => {
    if (state.configRevision !== previous.configRevision) {
      for (const commit of server.commits) if (!storedAt.has(commit.revision)) storedAt.set(commit.revision, Date.now());
      const from = previous.configRevision ?? 0; const to = state.configRevision ?? 0;
      const own = server.commits.filter((commit) => commit.by === PEOPLE[person]?.userId && !commit.heard && commit.revision > from && commit.revision <= to).at(-1);
      if (own !== undefined && previous.configRevision !== null) gaps.push({ person, own: own.revision, read: to, storedAt: 0, readAt: Date.now() });
    }
    if (state.saveConflict !== null && previous.saveConflict === null) seenWhenAsked.set(person, state.objects);
    else if (state.saveConflict === null) seenWhenAsked.delete(person);
    // Wide family: a page that has read a newer copy, now and then, is followed by a step back.
    if (wide && !settling && state.configRevision !== null && state.configRevision !== previous.configRevision && ((seen.newer += 1), wideDice() < READ_PRESS)) {
      seen.readPress += 1;
      const after = 50 + wideDice() * 600;
      soon(after, () => { press(person, "undo"); });
    }
  }));
  const changedWhileAsked: string[] = [];
  /** Wide family moves, given below: nothing else calls them. */
  let afterKeeping: (person: number) => void = () => undefined;
  let followPutBack: (person: number, name: string) => void = () => undefined;
  let press: (person: number, what: Pressed) => void = () => undefined;
  /** In `ms`, as the session's clock goes. */
  const soon = (ms: number, run: () => void): void => { setTimeout(run, Math.max(1, Math.round(ms))); };
  /** The turns a person's page can be made to do, by the person's place, and where they can put a table. */
  const performers: ((step: Turn) => void)[] = [];
  const spotsFor: ((dice?: () => number) => { readonly x: number; readonly z: number } | undefined)[] = [];

  // Every table by its name: what it is expected to be at the end, and who acted on it.
  const tables = new Map<string, Expected>();
  for (const [name, states] of storedByName(server.rows)) {
    tables.set(name, { state: states[0] ?? null, actors: new Set(), last: -1, atMs: -1, lefts: new Map() });
  }
  let named = NAMED_ROWS.length;
  const nextHeight = (): number => {
    named += 1;
    return HEIGHT_PER_NAME * named;
  };
  /** Records what the person's own act did on their own screen. */
  const act = (person: number, run: () => void, step: Pressed | false = false): void => {
    const desk = desks[person];
    if (desk === undefined) return;
    const changed = judge.act(person, () => desk.state, run, step);
    for (const [name, state] of changed) {
      let expected = tables.get(name);
      if (expected === undefined) {
        expected = { state: null, actors: new Set(), last: person, atMs: Date.now(), lefts: new Map() };
        tables.set(name, expected);
      }
      expected.state = state;
      expected.actors.add(person);
      expected.last = person;
      expected.atMs = Date.now();
      expected.lefts.set(person, { state, atMs: Date.now() });
    }
    // Wide family: a table a step back has just put back is, now and then, worked on, taken away again or the page reloaded over it.
    if (wide && step === "undo") for (const [name, state] of changed) if (state !== null && judge.putBackJustNow(person, name)) followPutBack(person, name);
  };
  /** "Keep mine": the chooser's screen is their act on every table; "Show their version" gives up their unsaved acts. */
  const answer = (person: number, keep: boolean): void => {
    const desk = desks[person];
    if (desk === undefined || desk.state.saveConflict === null) return;
    asked = true;
    const seen = seenWhenAsked.get(person);
    // Counted once a question: an answer that fails leaves the same question standing.
    seenWhenAsked.delete(person);
    if (seen !== undefined) {
      const then = pageByName(seen);
      const now = pageByName(desk.state.objects);
      for (const name of new Set([...then.keys(), ...now.keys()])) {
        if (!sameStates(then.get(name) ?? [], now.get(name) ?? [])) changedWhileAsked.push(name);
      }
    }
    if (keep) {
      const mine = pageByName(desk.state.objects);
      for (const [name, expected] of tables) {
        const state = single(mine.get(name)) ?? mine.get(name)?.[0] ?? null;
        expected.lefts.set(person, { state, atMs: Date.now() });
        if (sameSeen(state, expected.state)) continue;
        expected.state = state;
        expected.actors.add(person);
        expected.last = person;
        expected.atMs = Date.now();
      }
      say(`${PEOPLE[person]?.name ?? ""} keeps theirs`);
      judge.keepsAll(person, desk.state.saveConflict.expectedRevision);
      void desk.state.keepMine(true);
      if (wide) afterKeeping(person);
    } else {
      const stored = storedByName(server.rows);
      for (const [name, expected] of tables) {
        const state = stored.get(name)?.[0] ?? null;
        if (expected.lefts.has(person)) expected.lefts.set(person, { state, atMs: Date.now() });
        if (expected.last !== person) continue;
        expected.state = state;
      }
      say(`${PEOPLE[person]?.name ?? ""} takes their version`);
      judge.givesUp(person);
      void desk.state.showTheirVersion(true);
    }
  };

  let asked = false;
  let reloaded = false;
  const reopening = new Set<number>();
  /** A page that could not load the layout shows no planner: its person reloads it, once their link is up. */
  const reloadAgain = (person: number): void => {
    const desk = desks[person];
    if (desk === undefined || reopening.has(person) || desk.state.configId !== null || down.has(desk.person.userId)) return;
    // The stand-in refuses a read only while the person's link is down: any other reason is the planner's own fault.
    if (desk.state.error !== PLANNED_READ_FAILURE) console.error(`the layout could not be loaded: ${desk.state.error ?? "no reason given"}`);
    say(`${desk.person.name}'s page could not load the layout, and is reloaded again`);
    judge.reloads(person);
    reopening.add(person);
    void desk.reopen().finally(() => { reopening.delete(person); });
  };
  const steps: { readonly at: number; readonly order: number; readonly run: () => void }[] = [];
  const schedule = (at: number, run: () => void): void => { steps.push({ at, order: steps.length, run }); };
  desks.forEach((desk, person) => {
    const spots = ground === "one grid" ? GRID : OWN_GROUND[person] ?? GRID;
    const free = (dice: () => number = random): { readonly x: number; readonly z: number } | undefined => {
      const taken = new Set(desk.shown().map((object) => `${object.positionX.toFixed(0)},${object.positionZ.toFixed(0)}`));
      const open = spots.filter((spot) => !taken.has(`${String(spot.x)},${String(spot.z)}`));
      return open[Math.floor(dice() * open.length)];
    };
    /** What this person does now, from the session's dice. */
    const decide = (at: number): Turn => {
      if (desk.state.saveConflict !== null) {
        const keep = random() < 0.7;
        return { person, at, what: "answer", keep: keep || down.has(desk.person.userId) };
      }
      const roll = random();
      const onScreen = desk.state.objects.filter((object) => object.assetDefinitionId === ROUND_TABLE);
      const chosen = onScreen[Math.floor(random() * onScreen.length)];
      const spot = free();
      const name = chosen === undefined ? undefined : nameOf(chosen.positionY);
      if (roll < 0.3 && spot !== undefined) return { person, at, what: "place", name: nameOf(nextHeight()), x: spot.x, z: spot.z };
      if (roll < 0.5 && name !== undefined && spot !== undefined) {
        // Through the scene when no live drawing is shown: then the scene holds the document's pieces in its order.
        const viaScene = sceneDice() < 0.4 && desk.page.liveStore.useLayoutLiveStore.getState().overlay.size === 0;
        return { person, at, what: "move", name, id: chosen?.id, x: spot.x, z: spot.z, viaScene };
      }
      if (roll < 0.6 && name !== undefined) return { person, at, what: "dress", name, id: chosen?.id };
      if (roll < 0.72 && name !== undefined) return { person, at, what: "take away", name, id: chosen?.id };
      if (roll < 0.86) return { person, at, what: "undo" };
      if (roll < 0.97) return { person, at, what: "redo" };
      if (!reloaded && !down.has(desk.person.userId)) return { person, at, what: "reload" };
      return { person, at, what: "nothing" };
    };
    /** Does what was decided, on the table its name names; a played-again session notes where it cannot. */
    const perform = (step: Turn): void => {
      const who = PEOPLE[person]?.name ?? "";
      if (step.what === "answer") {
        if (desk.state.saveConflict === null) diverged.push(`${String(step.at)} ${who}: asked in the script only`);
        else answer(person, step.keep === true || down.has(desk.person.userId));
        return;
      }
      if (desk.state.saveConflict !== null) {
        diverged.push(`${String(step.at)} ${who}: asked here only`);
        answer(person, true);
        return;
      }
      const chosen = step.what === "place" || step.name === undefined ? undefined
        : desk.state.objects.find((object) => (replay === undefined ? object.id === step.id : nameOf(object.positionY) === step.name));
      if (step.what !== "place" && step.name !== undefined && chosen === undefined) {
        diverged.push(`${String(step.at)} ${who}: no ${step.name} to ${step.what}`);
        return;
      }
      const x = step.x ?? 0;
      const z = step.z ?? 0;
      if (step.what === "place") {
        const height = Number((step.name ?? "t0").slice(1)) * HEIGHT_PER_NAME;
        named = Math.max(named, Number((step.name ?? "t0").slice(1)));
        say(`${who} places ${step.name ?? ""} at ${String(x)},${String(z)}`);
        act(person, () => { desk.place(ROUND_TABLE, x, z, height); });
      } else if (step.what === "move" && chosen !== undefined) {
        say(`${who} moves ${step.name ?? ""} (${chosen.id}) to ${String(x)},${String(z)}`);
        act(person, () => {
          if (step.viaScene === true) {
            sceneMoves += 1;
            desk.moveThroughScene(chosen.id, { positionX: x, positionZ: z });
            return;
          }
          desk.state.bumpHistoryEpoch();
          desk.state.updateObject(chosen.id, { positionX: x, positionZ: z });
          desk.page.bridge.scheduleAutoSave(true);
        });
      } else if (step.what === "dress" && chosen !== undefined) {
        say(`${who} dresses ${step.name ?? ""} (${chosen.id})`);
        act(person, () => {
          desk.state.bumpHistoryEpoch();
          desk.state.setObjectDressing(chosen.id, { centerpiece: chosen.centerpiece === null ? "Candles" : null });
          desk.page.bridge.scheduleAutoSave(true);
        });
      } else if (step.what === "take away" && chosen !== undefined) {
        say(`${who} takes ${step.name ?? ""} (${chosen.id}) away`);
        act(person, () => { desk.takeAway(chosen.id); });
      } else if (step.what === "undo") {
        say(`${who} undoes`);
        act(person, () => { desk.state.undo(); }, "undo");
      } else if (step.what === "redo") {
        say(`${who} redoes`);
        act(person, () => { desk.state.redo(); }, "redo");
      } else if (step.what === "reload") {
        if (reloaded || down.has(desk.person.userId)) {
          diverged.push(`${String(step.at)} ${who}: cannot reload here`);
          return;
        }
        reloaded = true;
        say(`${who}'s page reloads`);
        judge.reloads(person);
        reopening.add(person);
        void desk.reopen().finally(() => { reopening.delete(person); });
      }
    };
    performers[person] = perform;
    spotsFor[person] = free;
    const turn = (at: number): void => {
      const scripted = replay?.turns.some((one) => one.person === person && one.at === at) === true;
      const who = PEOPLE[person]?.name ?? "";
      if (reopening.has(person)) {
        if (scripted) diverged.push(`${String(at)} ${who}: a scripted turn while the page reloads`);
        return;
      }
      if (desk.state.configId === null) {
        if (scripted) diverged.push(`${String(at)} ${who}: a scripted turn with no layout open`);
        reloadAgain(person);
        return;
      }
      const decided = replay === undefined ? decide(at) : replay.turns.find((one) => one.person === person && one.at === at);
      if (decided === undefined) {
        if (desk.state.saveConflict !== null) {
          diverged.push(`${String(at)} ${PEOPLE[person]?.name ?? ""}: asked here only`);
          answer(person, true);
        }
        return;
      }
      script.turns.push(decided);
      perform(decided);
    };
    let at = between(0, 2_000);
    while (at < ACTIVE_MS) {
      const when = at;
      schedule(at, () => { turn(when); });
      at += between(400, 3_500);
    }
    let dropAt = between(1_000, 8_000);
    while (dropAt < ACTIVE_MS) {
      const backAt = dropAt + between(2_000, 9_000);
      schedule(dropAt, () => { say(`${desk.person.name}'s link goes down`); down.add(desk.person.userId); server.dropRoom(desk.person.userId); });
      schedule(backAt, () => { say(`${desk.person.name}'s link is back`); down.delete(desk.person.userId); server.restoreRoom(desk.person.userId); });
      dropAt = backAt + between(3_000, 12_000);
    }
  });
  if (wide) {
    // The moves the later orders are made of, each on `wideDice`: presses while a save is out, a table put back and worked
    // on, taken away again or reloaded over, a page that read a copy or kept its version and then steps back, a page whose
    // link drops after a save whose answer was lost while the other goes on, and now and then a page of the previous release.
    const canAct = (person: number): boolean => {
      const desk = desks[person];
      return desk !== undefined && !settling && !reopening.has(person) && desk.state.configId !== null && desk.state.saveConflict === null;
    };
    press = (person, what) => { if (canAct(person)) seen.acts += 1; if (canAct(person)) performers[person]?.({ person, at: -1, what }); };
    const roundTables = (person: number): readonly EditorObject[] =>
      desks[person]?.state.objects.filter((object) => object.assetDefinitionId === ROUND_TABLE) ?? [];
    const moveSomething = (person: number, only?: string): void => {
      if (!canAct(person)) return;
      const onScreen = roundTables(person).filter((object) => only === undefined || nameOf(object.positionY) === only);
      const chosen = onScreen[Math.floor(wideDice() * onScreen.length)];
      const spot = spotsFor[person]?.(wideDice);
      if (chosen === undefined || spot === undefined) return;
      performers[person]?.({ person, at: -1, what: "move", name: nameOf(chosen.positionY), id: chosen.id, x: spot.x, z: spot.z, viaScene: false });
    };
    const workOn = (person: number, name: string): void => {
      if (!canAct(person)) return;
      const chosen = roundTables(person).find((object) => nameOf(object.positionY) === name);
      if (chosen === undefined) return;
      if (wideDice() < 0.5) moveSomething(person, name);
      else performers[person]?.({ person, at: -1, what: "dress", name, id: chosen.id });
    };
    const takeAwayAgain = (person: number, name: string): void => {
      if (!canAct(person)) return;
      const chosen = roundTables(person).find((object) => nameOf(object.positionY) === name);
      if (chosen !== undefined) performers[person]?.({ person, at: -1, what: "take away", name, id: chosen.id });
    };
    const reloadNow = (person: number): void => {
      if (canAct(person) && !reloaded) performers[person]?.({ person, at: -1, what: "reload" });
    };
    // A save that takes a table away is stored, its answer lost, more often than the dice give it.
    judge.beforeSend = (person, removes) => {
      const user = PEOPLE[person]?.userId;
      if (user !== undefined && removes.length > 0 && !settling && wideDice() < 0.5) forcedFate.set(user, "dropped-after-commit");
    };
    // A table a save took away comes back with Undo, while that save is out or once its answer should have come; and now and
    // then a step back or forward is pressed while any save is out.
    judge.afterSend = (person, removes) => {
      if (settling) return;
      const whileOut = 1 + wideDice() * Math.max(1, server.timing.commitMs - 2);
      const afterwards = 150 + wideDice() * 1_500;
      const which: Pressed = wideDice() < 0.5 ? "undo" : "redo";
      const takes = removes.length > 0 && wideDice() < 0.45;
      const presses = wideDice() < 0.25;
      if (takes) soon(wideDice() < 0.5 ? whileOut : afterwards, () => { press(person, "undo"); });
      else if (presses) soon(whileOut, () => { press(person, which); });
    };
    judge.afterStored = (commit) => {
      if (settling) return;
      const person = PEOPLE.findIndex((one) => one.userId === commit.by);
      const user = PEOPLE[person]?.userId;
      const linkGoes = wideDice() < 0.4;
      const linkBack = 1_500 + wideDice() * 2_500;
      const others = [300 + wideDice() * 900, 1_500 + wideDice() * 1_200];
      const olderPage = wideDice() < 0.1;
      const olderPageAfter = 60 + wideDice() * 500;
      // A save stored with its answer lost: its page's link drops for a while and the other moves a table or two meanwhile,
      // so that the next copy the page reads is two or more revisions on from its own save.
      if (user !== undefined && !commit.heard && linkGoes && !down.has(user)) {
        soon(1, () => {
          if (settling) return;
          seen.linkGoes += 1;
          say(`${PEOPLE[person]?.name ?? ""}'s link goes down after a save whose answer was lost`);
          down.add(user);
          server.dropRoom(user);
        });
        soon(linkBack, () => { down.delete(user); server.restoreRoom(user); });
        for (const ms of others) soon(ms, () => { moveSomething(1 - person); });
      }
      // A page of the previous release saves every row without the mark of a put-back, soon after one is stored.
      if (olderPage && commit.by !== OLD_TAB && commit.rows.some((row) => markOf(row) !== null)) {
        soon(olderPageAfter, () => {
          if (settling) return;
          say("a page of the previous release saves every row, without a mark");
          server.commitAs(OLD_TAB, (rows) => rows.map(unmarked));
        });
      }
    };
    followPutBack = (person, name) => {
      const first = 100 + wideDice() * 500;
      const works = wideDice() < 0.55;
      const another = wideDice() < 0.5;
      const again = wideDice() < 0.35;
      const againAt = first + 120 + wideDice() * 300;
      const reloads = wideDice() < 0.25;
      const reloadAt = first + 300 + wideDice() * 600;
      if (works) soon(first, () => { workOn(person, name); });
      if (works && another) soon(first + 80, () => { moveSomething(person); });
      if (again) soon(againAt, () => { takeAwayAgain(person, name); });
      if (reloads) soon(reloadAt, () => { reloadNow(person); });
    };
    afterKeeping = (person) => {
      const presses = wideDice() < 0.6;
      const first = 100 + wideDice() * 800;
      const forward = wideDice() < 0.6;
      const forwardAt = first + 150 + wideDice() * 900;
      const again = wideDice() < 0.3;
      const againAt = first + 1_200 + wideDice() * 1_500;
      if (!presses) return;
      soon(first, () => { press(person, "undo"); });
      if (forward) soon(forwardAt, () => { press(person, "redo"); });
      if (again) soon(againAt, () => { press(person, "undo"); });
    };
  }
  for (const step of [...steps].sort((a, b) => a.at - b.at || a.order - b.order)) {
    await until(startMs, step.at);
    othersTakeIds();
    step.run();
  }
  // Every link healthy; each question answered; the work goes.
  settling = true;
  down.clear();
  const from = Math.max(ACTIVE_MS, Date.now() - startMs);
  for (const desk of desks) server.dropRoom(desk.person.userId);
  await until(startMs, from + 100);
  for (const desk of desks) server.restoreRoom(desk.person.userId);
  desks.forEach((_, person) => { reloadAgain(person); });
  for (let round = 0; round < 4; round += 1) {
    await until(startMs, from + 8_000 + round * 15_000);
    desks.forEach((_, person) => {
      const keep = replay === undefined ? random() < 0.7 : replay.settles[script.settles.length] ?? true;
      script.settles.push(keep);
      answer(person, keep);
    });
    for (const [person, desk] of desks.entries()) {
      await until(startMs, from + 12_000 + person * 2_000 + round * 15_000);
      void desk.page.bridge.flushAutoSave();
    }
  }
  // Nobody tells a page outside the room of a newer version: once its work is stored its person opens the layout again.
  const alone = desks[outsider];
  if (alone !== undefined) {
    await until(startMs, from + 70_000);
    if (alone.state.configId !== null && !alone.state.isDirty && alone.state.saveConflict === null) {
      judge.reloads(outsider);
      void alone.reopen();
    }
  }
  await until(startMs, from + 90_000);

  // The verdict, table by table.
  const rowsOf = storedByName(server.rows);
  let strays = 0;
  for (const [name, rows] of rowsOf) if (!tables.has(name)) strays += rows.length;
  const own: string[] = [];
  const shared: string[] = [];
  const nobodys: string[] = [];
  const neverSaved: string[] = [];
  /** Whether a save made after this moment stored the table just so. */
  const storedSo = (name: string, state: Seen | null, sinceMs: number): boolean => server.commits.some((commit) => {
    if (commit.atMs < sinceMs) return false;
    const states = storedByName(commit.rows).get(name) ?? [];
    return states.length <= 1 && sameSeen(states[0] ?? null, state);
  });
  const ownWorkGone: string[] = [];
  for (const [name, expected] of tables) {
    const rows = rowsOf.get(name) ?? [];
    for (const [person, left] of expected.lefts) {
      const gone = judge.ownWorkGone(person, name, left.state, rows[0] ?? null);
      if (gone !== null) ownWorkGone.push(`${name} by ${desks[person]?.person.name ?? ""}${gone === "live" ? " (live)" : ""}`);
    }
    let failure: Failure | null = null;
    if (rows.length > 1) failure = "twice";
    else if (expected.state === null) failure = rows.length > 0 ? "back" : null;
    else if (rows.length === 0) failure = "gone";
    else if (!sameSeen(rows[0] ?? null, expected.state)) failure = "elsewhere";
    if (failure === null) continue;
    if (failure === "twice" || expected.actors.size < 2) {
      own.push(`${failure} ${name}`);
      continue;
    }
    shared.push(`${failure} ${name}`);
    if (![...expected.lefts.values()].some((left) => sameSeen(rows[0] ?? null, left.state))) nobodys.push(`${failure} ${name}`);
    if (!storedSo(name, expected.state, expected.atMs)) {
      const givenUp = expected.state === null && judge.givenUpToAMark(expected.last, name);
      const changedSince = expected.state === null && !givenUp ? judge.givenUpToAChange(expected.last, name) : null;
      const gaveWay = failure === "elsewhere" && judge.lastPutBackSo(expected.last, name, expected.state);
      const tag = givenUp ? " (given up to a put-back's mark)" : changedSince !== null ? ` (given up to a change since, ${CHANGE_SINCE[changedSince]})`
        : gaveWay ? " (a put-back that left it as it stood)" : "";
      neverSaved.push(`${failure} ${name}${tag}`);
    }
  }
  if (strays > 0) own.push(`stray x${String(strays)}`);
  const workGivenWay = desks.flatMap((desk, person) => judge.workGivenWay(person, desk.held));
  const workGoneLive = desks.flatMap((_, person) => judge.workGoneLive(person));
  // The orders it met, and among them those whose table ends losing it or work: not a table that stands though its last act
  // was to take it away (that act given way), nor one placed again.
  const held = desks.map((desk) => desk.held);
  const orders = judge.orders(held);
  const losses = [
    ...judge.unexplained.filter((line) => !line.startsWith("placed")), ...[...own, ...shared].filter((line) => !line.startsWith("back ")),
    ...nobodys, ...judge.putBacksTaken, ...judge.writtenOverBare, ...judge.writtenOverByAStep, ...workGivenWay, ...workGoneLive, ...judge.storedTwice,
  ];
  const ordersLosing = orders.filter((line) => losses.some((loss) => loss.split(" ").includes(line.split(" ")[0] ?? "")));
  const outcome: Outcome = {
    ...({ exposure: { ...seen, commits: server.commits.length, gaps: [...gaps] } } as object),
    seed, ground, outside, asked, reloaded,
    storedUnheard: server.commits.filter((commit) => !commit.heard).length,
    refusedIdentities: server.refusedIdentities.length, namedTwice: server.namedTwice.length,
    unexplained: [...judge.unexplained], olderActs: [...judge.olderActs],
    putBacks: [...judge.putBacks], putBacksTaken: [...judge.putBacksTaken], writtenOverBare: [...judge.writtenOverBare],
    writtenOverByAStep: [...judge.writtenOverByAStep], storedTwice: [...judge.storedTwice],
    workGivenWay, workGoneLive,
    own, shared, nobodys, neverSaved, ownWorkGone, changedWhileAsked, strays,
    unsettled: desks.some((desk) => desk.state.isDirty || desk.state.saveConflict !== null || desk.state.configRevision !== server.revision),
    sceneMoves, wide, orders, ordersLosing, ordersReached: judge.ordersReached(held),
    ...(replay === undefined ? {} : {
      diverged: [...diverged, ...(replay.fates.length > usedFates.size ? [`${String(replay.fates.length - usedFates.size)} scripted fates unused`] : [])],
    }),
  };
  say(`verdict ${JSON.stringify({
    unexplained: outcome.unexplained, own, shared, nobodys, neverSaved, ownWorkGone, changedWhileAsked,
    putBacksTaken: outcome.putBacksTaken, writtenOverBare: outcome.writtenOverBare, writtenOverByAStep: outcome.writtenOverByAStep, storedTwice: outcome.storedTwice,
    workGivenWay: outcome.workGivenWay, workGoneLive: outcome.workGoneLive,
  })}`);
  for (const stop of watching) stop();
  for (const desk of desks) desk.close();
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  return { outcome, story, script };
}

beforeAll(async () => { pages = [await loadPlannerPage(), await loadPlannerPage()]; }, 180_000);
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

/** What a load says when the stand-in refuses its read, the only way it refuses one. */
const PLANNED_READ_FAILURE = "Service unavailable";

/** What the planner says of a save the stand-in refused, cut off or answered for a gateway (the only ways it fails one). */
const PLANNED_FAILURE = /save failed: (Network error|Service unavailable|Request failed \(HTTP 502\))/u;

/**
 * Counts every error the planner reports that is not one of the stand-in's planned refusals, and every error thrown
 * taking a copy in, until stopped.
 */
function countUnplanned(): { readonly unplanned: Map<string, number>; readonly stop: () => void } {
  const unplanned = new Map<string, number>();
  const restore: (() => void)[] = [];
  vi.spyOn(console, "error").mockImplementation((...said: readonly unknown[]) => {
    const line = said.map((one) => (one instanceof Error ? `${one.name}: ${one.message}` : typeof one === "string" ? one : "")).join(" ").trim();
    if (!PLANNED_FAILURE.test(line)) unplanned.set(line, (unplanned.get(line) ?? 0) + 1);
  });
  for (const page of pages) {
    const { useEditorStore } = page.store;
    const takeIn = useEditorStore.getState().adoptServerConfiguration;
    restore.push(() => { useEditorStore.setState({ adoptServerConfiguration: takeIn }); });
    useEditorStore.setState({
      adoptServerConfiguration: (config, options) => {
        try {
          return takeIn(config, options);
        } catch (error) {
          const line = `taking a copy in: ${error instanceof Error ? `${error.name}: ${error.message}` : "not an Error"}`;
          unplanned.set(line, (unplanned.get(line) ?? 0) + 1);
          throw error;
        }
      },
    });
  }
  return { unplanned, stop: () => { for (const undo of restore) undo(); } };
}

const FAMILIES = [
  { name: `two people on one layout while answers are lost, on ${VARIANT}`, variant: VARIANT, outside: false, wide: false, seeds: SESSIONS },
  { name: `two people on one layout, one of them never admitted to the live room, on ${VARIANT}`, variant: `${VARIANT}-outside-the-room`, outside: true, wide: false, seeds: OUTSIDE_SESSIONS },
  { name: `two people on one layout, with the moves of the later orders added, on ${VARIANT}`, variant: `${VARIANT}-wide`, outside: false, wide: true, seeds: WIDE_SESSIONS },
] as const;

// Each name given as it stands: a run picks a family by words of its name, and a title filled in from "$name" is cut short.
for (const { name, variant, outside, wide, seeds } of FAMILIES) describe(name, () => {
  it("stores no change a person did not make, and leaves every table where the last person who touched it left it, once, or gone", async () => {
    vi.useFakeTimers();
    localStorage.clear();
    const { unplanned, stop } = countUnplanned();
    const outcomes: Outcome[] = [];
    const stories: string[] = [];
    const besides: string[] = [];
    const replays: readonly Script[] = REPLAY === undefined || wide ? []
      : readFileSync(REPLAY, "utf8").split("\n").filter((line) => line.trim().length > 0).map((line) => JSON.parse(line) as Script)
        .filter((script) => (script.outside === true) === outside);
    const runs: readonly { readonly seed: number; readonly ground: Ground; readonly script?: Script }[] = replays.length > 0
      ? replays.map((script) => ({ seed: script.seed, ground: script.ground, script }))
      : ONLY.length > 0 ? ONLY : [
      ...Array.from({ length: seeds }, (_, index) => index + 1)
        .flatMap((seed) => (["own ground", "one grid"] as const).map((ground) => ({ seed, ground }))),
      ...(outside || wide ? [] : ONCE_WRONG.filter(({ seed }) => seed > SESSIONS)),
    ];
    const scripts: string[] = [];
    const since: string[] = [];
    const meeting: string[] = [];
    for (const { seed, ground, script: played } of runs) {
      localStorage.clear();
      const { outcome, story, script } = await session(seed, ground, outside, played, wide);
      outcomes.push(outcome);
      const told = `${JSON.stringify(outcome)}\n${story.join("\n")}`;
      const odd = outcome.unexplained.length + outcome.own.length + outcome.nobodys.length + outcome.strays + outcome.namedTwice > 0;
      if (RECORD && odd && !wide) scripts.push(JSON.stringify(script));
      if (ONLY.length > 0 || replays.length > 0 || odd) {
        if (stories.length < STORIES) stories.push(told);
      } else if (outcome.neverSaved.length + outcome.changedWhileAsked.length > 0 && besides.length < 10) besides.push(told);
      // Told whole beside those: the first sessions with a removal given up to a change since, and the first of the wide family to meet an order.
      if (since.length < SINCE_STORIES && outcome.neverSaved.some((line) => line.includes("given up to a change since"))) since.push(told);
      if (wide && meeting.length < STORIES && outcome.orders.length > 0) meeting.push(told);
    }
    /** Every line of an odd ending a known older session is allowed by, in one order. */
    const storyOf = (outcome: Outcome): string[] => [...outcome.unexplained, ...outcome.own, ...outcome.nobodys.map((line) => `nobody's ${line}`)].sort();
    const knownOlder = (outcome: Outcome): boolean => {
      const known = outcome.wide ? undefined : KNOWN_OLDER.get(`${String(outcome.seed)}|${outcome.ground}${outcome.outside ? "|outside the room" : ""}`);
      const story = storyOf(outcome);
      return known !== undefined && outcome.strays + outcome.namedTwice === 0 && !outcome.unsettled
        && !outcome.own.some((line) => line.startsWith("twice"))
        && known.story.length === story.length && [...known.story].sort().every((line, index) => line === story[index]);
    };
    const judged = outcomes.filter((outcome) => !knownOlder(outcome));
    const count = (found: (outcome: Outcome) => boolean): { count: number; firstSeeds: string[] } => {
      const hits = outcomes.filter(found);
      return { count: hits.length, firstSeeds: hits.slice(0, 10).map((outcome) => `${String(outcome.seed)} ${outcome.ground}`) };
    };
    const kinds = (list: (outcome: Outcome) => readonly string[]): Record<string, number> => {
      const tally: Record<string, number> = {};
      for (const outcome of outcomes) for (const line of list(outcome)) {
        const kind = line.replace(/ (t\d+|x\d+)\b.*$/u, "");
        tally[kind] = (tally[kind] ?? 0) + 1;
      }
      return tally;
    };
    /** Each line told without its table and its person, tallied: the kind of change and the tag beside it. */
    const tagged = (list: (outcome: Outcome) => readonly string[]): Record<string, number> => {
      const tally: Record<string, number> = {};
      for (const line of outcomes.flatMap(list)) {
        const tag = line.replace(/\b(t\d+)\b( by \S+)?/u, "").replace(/ {2,}/gu, " ").trim();
        tally[tag] = (tally[tag] ?? 0) + 1;
      }
      return tally;
    };
    /** For each order, the sessions that met it (by their lines of `list`, each ending in the order's name). */
    const metBy = (list: (outcome: Outcome) => readonly string[]): Record<string, number> => Object.fromEntries(ORDERS.map((order) => [
      order.name, outcomes.filter((one) => list(one).some((line) => line.endsWith(`(${order.name})`))).length,
    ]));
    const summary = {
      variant, sessions: outcomes.length,
      ordersMet: metBy((one) => one.orders), ordersMetLosing: metBy((one) => one.ordersLosing),
      ordersReached: reachedSummary(outcomes.map((one) => one.ordersReached)),
      asked: count((one) => one.asked).count, reloaded: count((one) => one.reloaded).count,
      storingUnheard: count((one) => one.storedUnheard > 0).count,
      refusedAnIdentity: count((one) => one.refusedIdentities > 0).count,
      sessionsWithAnUnexplainedSave: count((one) => one.unexplained.length > 0), unexplainedByKind: kinds((one) => one.unexplained),
      sessionsWithAnOlderActSaved: count((one) => one.olderActs.length > 0), olderActsByKind: kinds((one) => one.olderActs),
      olderActsByTag: tagged((one) => one.olderActs), putBacksByKind: kinds((one) => one.putBacks),
      sessionsTakingAwayAPutBack: count((one) => one.putBacksTaken.some((line) => line.endsWith("(after a put-back)"))),
      sessionsTakingAwayAnUnseenPutBack: count((one) => one.putBacksTaken.some((line) => line.endsWith("(after a put-back it had not seen)"))),
      putBacksTakenByTag: tagged((one) => one.putBacksTaken),
      sessionsWrittenOverByABarePutBack: count((one) => one.writtenOverBare.length > 0), writtenOverByABarePutBack: tagged((one) => one.writtenOverBare),
      sessionsWrittenOverByAStep: count((one) => one.writtenOverByAStep.length > 0), writtenOverByAStep: tagged((one) => one.writtenOverByAStep),
      sessionsWhereWorkGaveWay: count((one) => one.workGivenWay.length > 0), workGivenWayByTag: tagged((one) => one.workGivenWay),
      sessionsWhereWorkWentLive: count((one) => one.workGoneLive.length > 0), tablesWhereWorkWentLive: outcomes.reduce((total, one) => total + one.workGoneLive.length, 0),
      sessionsLosingWorkAPutBackCameWith: count((one) => one.ownWorkGone.some((line) => !line.endsWith("(live)"))), workAPutBackCameWithGone: tagged((one) => one.ownWorkGone),
      sessionsStoringATableTwice: count((one) => one.storedTwice.length > 0),
      sessionsEndingWithATableTwice: count((one) => one.own.some((line) => line.startsWith("twice"))),
      unexplainedByRepeat: Object.fromEntries([...outcomes.flatMap((one) => one.unexplained.map((line) => line.replace(/ t\d+ by \S+/u, "")))
        .reduce((tally, line) => tally.set(line, (tally.get(line) ?? 0) + 1), new Map<string, number>())]),
      sessionsNamingARowTwice: count((one) => one.namedTwice > 0),
      sessionsFailingOwnTables: count((one) => one.own.length > 0),
      sessionsWithAStray: count((one) => one.strays > 0),
      sessionsFailingSharedTables: count((one) => one.shared.length > 0),
      sessionsEndingAsNobodyLeftIt: count((one) => one.nobodys.length > 0),
      ownByKind: kinds((one) => one.own), sharedByKind: kinds((one) => one.shared), nobodysByKind: kinds((one) => one.nobodys),
      sessionsWithAnActNeverSaved: count((one) => one.neverSaved.length > 0), neverSavedByKind: tagged((one) => one.neverSaved),
      sessionsWithAnActNeverSavedNorGivenUpToAMark: count((one) => one.neverSaved.some((line) => !line.includes("given up to a put-back's mark"))).count,
      sessionsWithAnActNeverSavedNorGivenWay: count((one) => one.neverSaved.some((line) => !line.includes("given up to a put-back's mark")
        && !line.includes("left it as it stood"))).count,
      sessionsWithAnActNeverSavedNorGivenUpNorGivenWay: count((one) => one.neverSaved.some((line) => !line.includes("given up")
        && !line.includes("left it as it stood"))).count,
      sessionsChangedWhileAsked: count((one) => one.changedWhileAsked.length > 0),
      sessionsWithASceneMove: count((one) => one.sceneMoves > 0).count,
      unsettled: count((one) => one.unsettled).count,
      unplannedFailures: Object.fromEntries([...unplanned].slice(0, 10)),
    };
    stop();
    process.stdout.write(`${JSON.stringify(summary)}\n`);
    const out = process.env["LAB_OUT"];
    if (out !== undefined) {
      mkdirSync(`${out}/notes`, { recursive: true });
      appendFileSync(`${out}/notes/identity-sessions-${variant}.jsonl`, outcomes.map((outcome) => `${JSON.stringify(outcome)}\n`).join(""));
      appendFileSync(`${out}/notes/identity-stories-${variant}.txt`, `${[...stories, ...besides, ...since, ...meeting].join("\n\n")}\n`);
      if (scripts.length > 0) appendFileSync(`${out}/notes/identity-scripts-${variant}.jsonl`, scripts.map((line) => `${line}\n`).join(""));
    }
    process.stdout.write(`${JSON.stringify({ knownOlder: outcomes.filter(knownOlder).map((one) => `${String(one.seed)} ${one.ground}`) })}\n`);
    expect({
      unexplained: judged.filter((one) => one.unexplained.length > 0).length,
      own: judged.filter((one) => one.own.length > 0).length, strays: summary.sessionsWithAStray.count,
      nobodys: judged.filter((one) => one.nobodys.length > 0).length,
      ownWorkGone: summary.sessionsLosingWorkAPutBackCameWith.count, namedTwice: summary.sessionsNamingARowTwice.count,
      unsettled: summary.unsettled, unplanned: [...unplanned.keys()],
      // At least one session in five moves a table through the scene, in a run long enough to say so.
      sceneMovesEnough: outcomes.length < 50 || summary.sessionsWithASceneMove >= Math.floor(outcomes.length / 5),
    }).toEqual({ unexplained: 0, own: 0, strays: 0, nobodys: 0, ownWorkGone: 0, namedTwice: 0, unsettled: 0, unplanned: [], sceneMovesEnough: true });
  }, 2_400_000);
});

// ---------------------------------------------------------------------------
// Generated sessions of a moment the sessions above almost never meet, since
// their people act in single strokes and a colleague takes in a stored
// removal within one read of it: one person holds a table and moves it, while
// the other takes it away and puts it back with Undo as that removal is being
// saved, its answer coming or lost. A held table's page takes in nothing
// while it is held, so its person goes on moving a table that may be gone.
// Now and then the taker moves the table they put back, before or after the
// holder lets go, and drags another table meanwhile; the taker's drags go
// through the scene, every piece rebuilt, as the page's do, in at least one
// session in four. The table must stand once, where one of them left it last
// (a move of the taker's made after the holder's save was stored is the
// last; where the taker put it back, only if the holder was told it was
// removed), held once by each page's document throughout, the others as they
// were, and both pages must end settled. At least one session in ten
// must meet the moment itself: the putting-back page gives the table up live
// to its holder while the piece it put back stands for that row.
// ---------------------------------------------------------------------------

const HELD_SESSIONS = Number(process.env["LAB_HELD_SESSIONS"] ?? "20");

describe("one person holding a table while the other takes it away and puts it back", () => {
  it("leaves the table once, where one of them left it last, and both pages settled", async () => {
    vi.useFakeTimers();
    const [takerPage, holderPage] = pages;
    const [taking, holding] = PEOPLE;
    if (takerPage === undefined || holderPage === undefined || taking === undefined || holding === undefined) throw new Error("two pages");
    const failures: string[] = [];
    let met = 0;
    let metHere = false;
    let throughScene = 0;
    const giveUp = takerPage.store.useEditorStore.getState().yieldObjectsToRemote;
    takerPage.store.useEditorStore.setState({
      yieldObjectsToRemote: (ids) => {
        const kept: unknown = JSON.parse(localStorage.getItem(signedInPlannerDraftKey(taking.userId, CONFIG)) ?? "null");
        const pairs: unknown = typeof kept === "object" && kept !== null ? (kept as { identities?: unknown }).identities : undefined;
        const standing = new Set(takerPage.store.useEditorStore.getState().objects.map((object) => object.id));
        if (Array.isArray(pairs) && pairs.some((pair) => Array.isArray(pair) && typeof pair[0] === "string" && typeof pair[1] === "string"
          && standing.has(pair[0]) && ids.includes(pair[1]))) metHere = true;
        giveUp(ids);
      },
    });
    try {
      for (let seed = 1; seed <= HELD_SESSIONS; seed += 1) {
        localStorage.clear();
        metHere = false;
        const random = seeded(seed * 31 + 3);
        const between = (low: number, high: number): number => Math.round(low + random() * (high - low));
        const server = new StandInServer({ timing: { commitMs: between(20, 120), answerMs: between(1, 60), announceMs: 0, readMs: between(40, 250) } });
        server.fate = (person): SaveFate => {
          const roll = random();
          if (person !== taking.userId) return "answered";
          return roll < 0.5 ? "answered" : roll < 0.7 ? "dropped-after-commit" : roll < 0.85 ? "gateway-after-commit" : "sent-twice-after-commit";
        };
        vi.stubGlobal("fetch", server.fetch);
        const taker = new Planner(takerPage, taking, server);
        const holder = new Planner(holderPage, holding, server);
        taker.open();
        holder.open();
        await vi.advanceTimersByTimeAsync(3_000);
        const startMs = Date.now();
        const held = server.rows[Math.floor(random() * server.rows.length)];
        const table = held?.id ?? "";
        const another = server.rows.find((row) => row.id !== table)?.id ?? "";
        let sceneMoves = 0;
        const across = Number(held?.positionX);
        // How many pieces either page's document held at once on the table's spot, and whether the holder was told it was removed.
        let mostOnOnePage = 0;
        let holderTold = false;
        const watching = [
          ...[taker, holder].map((desk) => desk.page.store.useEditorStore.subscribe((state) => {
            mostOnOnePage = Math.max(mostOnOnePage, state.objects.filter((object) => Math.abs(object.positionX - across) < 1e-6).length);
          })),
          holder.page.liveStore.useLayoutLiveStore.subscribe((state) => {
            if (state.notice?.text.startsWith("Someone else removed") === true) holderTold = true;
          }),
        ];
        let at = between(200, 1_000);
        await until(startMs, at);
        const token = holder.state.beginHistoryGesture();
        holder.state.updateObject(table, { positionZ: 3 });
        at += between(100, 600);
        await until(startMs, at);
        taker.takeAway(table);
        // The removal goes at the room's pace; the table comes back with Undo at about that moment.
        at += taker.page.live.CO_EDITING_AUTOSAVE_MS + between(-50, 150);
        await until(startMs, at);
        taker.state.undo();
        at += between(20, 300);
        await until(startMs, at);
        holder.state.updateObject(table, { positionZ: 5 });
        // The holder lets go a while later; now and then the taker moves the table they put back, before or after that,
        // and now and then drags another table meanwhile. The taker's drags go through the scene, as the page's do,
        // on dice of their own.
        const releaseAt = at + between(1_500, 3_000);
        const takerMoveAt = random() < 0.5 ? at + between(100, 4_500) : null;
        const sceneDice = seeded(seed * 37 + 11);
        const anotherAt = sceneDice() < 0.5 ? at + Math.round(50 + sceneDice() * 600) : null;
        const copyThroughScene = sceneDice() < 0.5;
        let takerMovedAt: number | null = null;
        let anotherMoved = false;
        const steps = [
          { at: releaseAt, kind: "release" as const },
          ...(takerMoveAt === null ? [] : [{ at: takerMoveAt, kind: "move the copy" as const }]),
          ...(anotherAt === null ? [] : [{ at: anotherAt, kind: "drag another" as const }]),
        ].sort((a, b) => a.at - b.at);
        for (const step of steps) {
          await until(startMs, step.at);
          if (step.kind === "release") {
            if (token !== null) holder.state.endHistoryGesture(token);
          } else if (step.kind === "drag another") {
            sceneMoves += 1;
            anotherMoved = true;
            taker.moveThroughScene(another, { positionZ: 7 });
          } else {
            const copy = taker.state.objects.find((object) => Math.abs(object.positionX - across) < 1e-6);
            if (copy === undefined) continue;
            takerMovedAt = Date.now();
            if (copyThroughScene) {
              sceneMoves += 1;
              taker.moveThroughScene(copy.id, { positionZ: 6 });
            } else {
              taker.move(copy.id, 6);
            }
          }
        }
        await until(startMs, Math.max(releaseAt, takerMoveAt ?? 0, anotherAt ?? 0) + 40_000);
        if (sceneMoves > 0) throughScene += 1;
        if (metHere) met += 1;
        const where = server.rows.filter((row) => row.id === table).map((row) => Number(row.positionZ));
        const others = server.rows.filter((row) => row.id !== table).map((row) => Number(row.positionZ));
        // The other tables as they were, but the one the taker dragged, where they left it.
        const othersRight = server.rows.filter((row) => row.id !== table)
          .every((row) => Number(row.positionZ) === (row.id === another && anotherMoved ? 7 : 1));
        const settled = [taker, holder].every((desk) => !desk.state.isDirty && desk.state.saveConflict === null && desk.state.configRevision === server.revision);
        const onEachPage = [taker, holder].map((desk) => desk.state.objects.filter((object) => object.id === table).length);
        // Where one of them left it last: the taker's move, made after the holder's save was stored, is the last; made
        // before, either may stand. The table where the taker put it back is right only if the holder was told it was removed.
        const holderSavedAt = server.commits.find((commit) => commit.by === holding.userId)?.atMs ?? null;
        const allowed = takerMovedAt !== null
          ? (holderSavedAt !== null && takerMovedAt > holderSavedAt ? [6] : [5, 6])
          : (holderTold ? [1, 5] : [5]);
        if (where.length !== 1 || !allowed.includes(where[0] ?? -1) || others.length !== 2 || !othersRight || !settled
          || onEachPage.some((count) => count !== 1) || mostOnOnePage > 1) {
          failures.push(`seed ${String(seed)}: ${JSON.stringify({ table, where, allowed, others, settled, onEachPage, mostOnOnePage, holderTold, takerMovedAt, holderSavedAt, met: metHere })}`);
        }
        for (const stop of watching.splice(0)) stop();
        taker.close();
        holder.close();
        await vi.advanceTimersByTimeAsync(1_000);
        vi.clearAllTimers();
      }
    } finally {
      takerPage.store.useEditorStore.setState({ yieldObjectsToRemote: giveUp });
    }
    process.stdout.write(`${JSON.stringify({ variant: VARIANT, heldSessions: HELD_SESSIONS, met, throughScene, failures: failures.length })}\n`);
    expect({ failures, metEnough: met >= Math.ceil(HELD_SESSIONS / 10), sceneEnough: throughScene >= Math.ceil(HELD_SESSIONS / 4) })
      .toEqual({ failures: [], metEnough: true, sceneEnough: true });
  }, 600_000);
});

// ---------------------------------------------------------------------------
// Generated sessions of one order of events the sessions above meet only by
// chance: a colleague is away with work kept on their device, having moved or
// dressed a table there; the person takes a table away, and while or after its
// removal is saved (its answer coming or lost) steps back and forward over it
// two to four times inside one autosave pause, so that no save sends it; now
// and then another layout takes the table's id; the colleague comes back,
// reloads, is asked which version to keep, and keeps theirs, which still has
// that table; afterwards the person now and then steps back once more or moves
// another table. Judged by the same record as above: no save may place, take
// away or change a table its person had no act on not yet stored ("Keep mine"
// is the chooser's act on every table), no table may stand twice, no save may
// name a row twice, and both pages must end settled. At least half the
// sessions must meet the order itself: the colleague's kept version stores
// the table again after the person's removal was stored.
// ---------------------------------------------------------------------------

/** Enough of them in an ordinary run for the share that meets the order to be told from chance: it is a little over half. */
const KEPT_SESSIONS = Number(process.env["LAB_KEPT_SESSIONS"] ?? "300");

describe("a colleague away with kept work keeps their version with a table the other had brought back and taken away again", () => {
  it("stores no change a person did not make, every table once, and both pages settled", async () => {
    vi.useFakeTimers();
    const { unplanned, stop } = countUnplanned();
    const [herePage, therePage] = pages;
    const [person, colleague] = PEOPLE;
    if (herePage === undefined || therePage === undefined || person === undefined || colleague === undefined) throw new Error("two pages");
    const failures: string[] = [];
    const outcomes: string[] = [];
    const reached: Record<string, number>[] = [];
    let met = 0;
    for (let seed = 1; seed <= KEPT_SESSIONS; seed += 1) {
      localStorage.clear();
      const random = seeded(seed * 41 + 7);
      const between = (low: number, high: number): number => Math.round(low + random() * (high - low));
      const server = new StandInServer({
        knowsIdentities: !OLD_API,
        rows: NAMED_ROWS,
        timing: { commitMs: between(20, 120), answerMs: between(1, 60), announceMs: 0, readMs: between(40, 250) },
      });
      let startMs = Date.now();
      const story: string[] = [];
      const say = (line: string): void => { story.push(`${((Date.now() - startMs) / 1000).toFixed(2)} s ${line}`); };
      let away = true;
      let settling = false;
      server.fate = (who): SaveFate => {
        const roll = random();
        const how: SaveFate = settling ? "answered"
          : who === colleague.userId && away ? "dropped-before-commit"
            : roll < 0.6 ? "answered" : roll < 0.8 ? "dropped-after-commit" : "gateway-after-commit";
        say(`${who} saves on ${String(server.revision)}: ${how}`);
        return how;
      };
      server.readFails = (who) => who === colleague.userId && away;
      const judge = new ActsJudge(server, PEOPLE, say);
      vi.stubGlobal("fetch", judge.fetch);
      server.dropRoom(colleague.userId);
      const here = new Planner(herePage, person, server);
      const there = new Planner(therePage, colleague, server);
      here.open();
      there.open();
      await vi.advanceTimersByTimeAsync(3_000);
      startMs = Date.now();
      const act = (who: 0 | 1, run: () => void, step: Pressed | false = false): void => {
        const desk = who === 0 ? here : there;
        judge.act(who, () => desk.state, run, step);
      };
      const table = NAMED_ROWS[Math.floor(random() * NAMED_ROWS.length)]?.id ?? FIRST;
      const another = NAMED_ROWS.find((row) => row.id !== table)?.id ?? SECOND;
      const name = nameOf(NAMED_ROWS.find((row) => row.id === table)?.positionY ?? 0);
      // The colleague, away, moves or dresses a table on their device: now and then the very table.
      let at = between(100, 1_500);
      await until(startMs, at);
      const theirs = random() < 0.3 ? table : another;
      if (random() < 0.5) {
        say(`the colleague, away, moves ${theirs}`);
        act(1, () => { there.move(theirs, between(4, 6)); });
      } else {
        say(`the colleague, away, dresses ${theirs}`);
        act(1, () => {
          there.state.bumpHistoryEpoch();
          there.state.setObjectDressing(theirs, { centerpiece: "Candles" });
          there.page.bridge.scheduleAutoSave(true);
        });
      }
      // The person takes the table away; at the autosave's pace its removal goes, its answer coming or lost.
      at += between(100, 1_000);
      await until(startMs, at);
      say(`the person takes ${name} away`);
      act(0, () => { here.takeAway(table); });
      at += between(1_500, 4_500);
      await until(startMs, at);
      if (random() < 0.4) {
        server.takenElsewhere.add(table);
        say(`another layout takes the id ${table}`);
      }
      // Back and forward, two to four steps, inside one autosave pause.
      const strokes = 2 + Math.floor(random() * 3);
      for (let stroke = 0; stroke < strokes; stroke += 1) {
        at += between(50, 700);
        await until(startMs, at);
        say(`the person ${stroke % 2 === 0 ? "undoes" : "redoes"}`);
        act(0, () => { if (stroke % 2 === 0) here.state.undo(); else here.state.redo(); }, stroke % 2 === 0 ? "undo" : "redo");
      }
      // The colleague comes back, reloads, is asked which version to keep, and keeps theirs; their room comes back first or after.
      at += between(200, 2_500);
      await until(startMs, at);
      away = false;
      const roomFirst = random() < 0.5;
      if (roomFirst) server.restoreRoom(colleague.userId);
      say("the colleague is back, and reloads");
      judge.reloads(1);
      const reopening = there.reopen();
      at += 600;
      await until(startMs, at);
      await reopening;
      const storedBefore = server.commits.length;
      if (there.state.saveConflict !== null) {
        say("the colleague keeps theirs");
        judge.keepsAll(1, there.state.saveConflict.expectedRevision);
        void there.state.keepMine(true);
      }
      at += between(1_500, 3_000);
      await until(startMs, at);
      if (!roomFirst) server.restoreRoom(colleague.userId);
      const keptBack = server.commits.slice(storedBefore).some((commit) => commit.by === colleague.userId
        && commit.rows.some((row) => nameOf(row.positionY) === name));
      if (keptBack) met += 1;
      // Afterwards, now and then, the person steps back once more, or moves another table.
      const after = random();
      at += between(500, 3_000);
      await until(startMs, at);
      if (after < 0.35) {
        say("the person undoes");
        act(0, () => { here.state.undo(); }, "undo");
      } else if (after < 0.55) {
        say(`the person moves ${another}`);
        act(0, () => { here.move(another, 7); });
      }
      // Every link healthy; any question kept; the work goes.
      settling = true;
      for (let round = 0; round < 3; round += 1) {
        await until(startMs, at + 6_000 + round * 12_000);
        for (const [who, desk] of [here, there].entries()) {
          if (desk.state.saveConflict === null) continue;
          judge.keepsAll(who, desk.state.saveConflict.expectedRevision);
          void desk.state.keepMine(true);
        }
        await until(startMs, at + 9_000 + round * 12_000);
        void here.page.bridge.flushAutoSave();
        void there.page.bridge.flushAutoSave();
      }
      await until(startMs, at + 60_000);
      const twice = [...storedByName(server.rows)].filter(([, states]) => states.length > 1).map(([stored]) => stored);
      const settled = [here, there].every((desk) => !desk.state.isDirty && desk.state.saveConflict === null && desk.state.configRevision === server.revision);
      const orders = judge.orders([here.held, there.held]);
      const ordersReached = judge.ordersReached([here.held, there.held]);
      reached.push(ordersReached);
      const outcome = {
        seed, table: name, keptBack, orders, ordersReached, ordersLosing: orders.filter((line) => [...judge.unexplained, ...twice, ...judge.putBacksTaken, ...judge.writtenOverBare,
          ...judge.writtenOverByAStep, ...judge.storedTwice].some((loss) => loss.split(" ").includes(line.split(" ")[0] ?? ""))),
        unexplained: [...judge.unexplained], olderActs: [...judge.olderActs],
        putBacksTaken: [...judge.putBacksTaken], writtenOverBare: [...judge.writtenOverBare], writtenOverByAStep: [...judge.writtenOverByAStep],
        storedTwice: [...judge.storedTwice], twice, namedTwice: server.namedTwice.length, settled,
      };
      outcomes.push(JSON.stringify(outcome));
      if (outcome.unexplained.length > 0 || twice.length > 0 || outcome.namedTwice > 0 || !settled) {
        failures.push(`${JSON.stringify(outcome)}\n${story.join("\n")}`);
      }
      here.close();
      there.close();
      await vi.advanceTimersByTimeAsync(1_000);
      vi.clearAllTimers();
    }
    stop();
    const out = process.env["LAB_OUT"];
    if (out !== undefined) {
      mkdirSync(`${out}/notes`, { recursive: true });
      appendFileSync(`${out}/notes/kept-sessions-${VARIANT}.jsonl`, outcomes.map((line) => `${line}\n`).join(""));
      appendFileSync(`${out}/notes/kept-stories-${VARIANT}.txt`, `${failures.slice(0, 40).join("\n\n")}\n`);
    }
    const olderActSessions = outcomes.filter((line) => !line.includes("\"olderActs\":[]")).length;
    const sessionsTakingAwayAPutBack = outcomes.filter((line) => line.includes("(after a put-back")).length;
    const sessionsWrittenOverByABarePutBack = outcomes.filter((line) => !line.includes("\"writtenOverBare\":[]")).length;
    const sessionsWrittenOverByAStep = outcomes.filter((line) => !line.includes("\"writtenOverByAStep\":[]")).length;
    const sessionsStoringATableTwice = outcomes.filter((line) => !line.includes("\"storedTwice\":[]")).length;
    const ordersMet = Object.fromEntries(ORDERS.map((order) => [order.name, outcomes.filter((line) => line.includes(`(${order.name})"`)).length]));
    process.stdout.write(`${JSON.stringify({ variant: VARIANT, keptSessions: KEPT_SESSIONS, met, failures: failures.length, ordersMet, ordersReached: reachedSummary(reached), olderActSessions,
      sessionsTakingAwayAPutBack, sessionsWrittenOverByABarePutBack, sessionsWrittenOverByAStep, sessionsStoringATableTwice,
      firstFailing: failures.slice(0, 10).map((failure) => failure.split("\n")[0] ?? "") })}\n`);
    expect({ failures: failures.length, unplanned: [...unplanned.keys()], metEnough: met >= Math.ceil(KEPT_SESSIONS / 2) })
      .toEqual({ failures: 0, unplanned: [], metEnough: true });
  }, 2_400_000);
});

// ---------------------------------------------------------------------------
// The judge's own record of a step back over a save that never answered, played by hand with no planner: two people's
// saves go to the stand-in as their pages would send them, one is dropped before it is stored or stored with its answer
// lost, and the judge says which of the changes stored an act of its person's explains. They hold what no generated
// session is sure to reach: a step back pressed over a save that never answered is no act once a refusal says another
// writer stored the revision first (so the next save that changes that table is one no act explains), and what that
// must leave alone: a table the step put back, and an attempt of the person's own that was stored.
// ---------------------------------------------------------------------------

const BATCH = `http://stand-in.invalid/configurations/${CONFIG}/objects/batch`;

/** A row as a page sends it: by its id, or, as a table put back is sent again, as a new piece under that identity. */
function asSent(row: PlacedObject, again: boolean): BatchObjectInput {
  return {
    ...(again ? { newId: row.id } : { id: row.id }),
    assetDefinitionId: row.assetDefinitionId, positionX: Number(row.positionX), positionY: Number(row.positionY),
    positionZ: Number(row.positionZ), rotationX: Number(row.rotationX), rotationY: Number(row.rotationY),
    rotationZ: Number(row.rotationZ), scale: Number(row.scale), sortOrder: row.sortOrder, metadata: row.metadata,
  };
}

/** The rows with the table named so standing at this x. */
function placeAt(rows: readonly PlacedObject[], name: string, x: number): PlacedObject[] {
  return rows.map((row) => (nameOf(row.positionY) === name ? { ...row, positionX: x.toFixed(3) } : row));
}

function without(rows: readonly PlacedObject[], name: string): PlacedObject[] {
  return rows.filter((row) => nameOf(row.positionY) !== name);
}

/**
 * Two pages played by hand against the stand-in, the judge between: `act` shows a person these rows on their screen (a step
 * back when `step` says so); `send` sends them as that person's page would, against the revision it names, and says how
 * the stand-in answered (0: no answer came). `fates` lists how the next saves end, the rest being answered.
 */
function byHand(toEditor: (row: PlacedObject) => EditorObject): {
  readonly judge: ActsJudge;
  readonly first: number;
  readonly fates: SaveFate[];
  readonly act: (person: number, rows: readonly PlacedObject[], step?: Pressed) => void;
  readonly send: (person: number, revision: number, rows: readonly PlacedObject[], again?: ReadonlySet<string>) => Promise<number>;
} {
  const server = new StandInServer({ rows: NAMED_ROWS });
  const judge = new ActsJudge(server, PEOPLE, () => undefined);
  const first = server.revision;
  const fates: SaveFate[] = [];
  server.fate = (): SaveFate => fates.shift() ?? "answered";
  const shown: PlacedObject[][] = PEOPLE.map(() => [...NAMED_ROWS]);
  const page = (person: number): Page => ({ objects: (shown[person] ?? []).map((row) => toEditor(row)), configRevision: first, isSaving: false });
  const act = (person: number, rows: readonly PlacedObject[], step?: Pressed): void => {
    judge.act(person, () => page(person), () => { shown[person] = [...rows]; }, step ?? false);
  };
  const send = async (person: number, revision: number, rows: readonly PlacedObject[], again: ReadonlySet<string> = new Set()): Promise<number> => {
    const sent = judge.fetch(BATCH, {
      method: "POST",
      headers: { Authorization: `Bearer ${PEOPLE[person]?.userId ?? ""}` },
      body: JSON.stringify({ expectedRevision: revision, objects: rows.map((row) => asSent(row, again.has(row.id))) }),
    }).then((answer) => answer.status, () => 0);
    await vi.advanceTimersByTimeAsync(300);
    return sent;
  };
  return { judge, first, fates, act, send };
}

describe("the judge's record of a step back over a save that never answered", () => {
  function opened(): ReturnType<typeof byHand> {
    vi.useFakeTimers();
    const page = pages[0];
    if (page === undefined) throw new Error("a page");
    return byHand((row) => page.store.placedObjectToEditor(row));
  }

  it("takes the step back for no act once another writer stored the revision first, so the next save that changes that table is one no act explains", async () => {
    const hand = opened();
    const r = hand.first;
    const moved = placeAt(placeAt(NAMED_ROWS, "t3", 7), "t2", 6);
    // A moves the third and the second table; the save that carries both never reaches the store.
    hand.act(0, moved);
    hand.fates.push("dropped-before-commit");
    expect(await hand.send(0, r, moved)).toBe(0);
    // A steps back over the third: for all their page can tell that save stores both, so the step back is an act.
    hand.act(0, placeAt(moved, "t3", 3), "undo");
    // B moves the third and is stored first.
    const theirs = placeAt(NAMED_ROWS, "t3", 9);
    hand.act(1, theirs);
    expect(await hand.send(1, r, theirs)).toBe(200);
    // A's save goes again on the revision it held and is refused: the refusal names B's revision, so no save of A's on that
    // revision can have been stored, and the step back is no act. Their next save puts the third back as their page has it,
    // over B's: a change nothing of theirs explains, said so in its own words.
    expect(await hand.send(0, r, placeAt(moved, "t3", 3))).toBe(409);
    expect(await hand.send(0, r + 1, placeAt(moved, "t3", 3))).toBe(200);
    expect(hand.judge.unexplained).toEqual(["changed t3 by A (step back over a refused save)"]);
  });

  it("keeps the step back an act when the earlier attempt was the person's own and was stored with its answer lost", async () => {
    const hand = opened();
    const r = hand.first;
    const moved = placeAt(placeAt(NAMED_ROWS, "t3", 7), "t2", 6);
    // A moves the third and the second table; that save is stored and its answer is lost: A's page cannot tell.
    hand.act(0, moved);
    hand.fates.push("dropped-after-commit");
    expect(await hand.send(0, r, moved)).toBe(0);
    // A steps back over the third. B, who read A's save, moves the third and is stored after it.
    hand.act(0, placeAt(moved, "t3", 3), "undo");
    const theirs = placeAt(moved, "t3", 9);
    hand.act(1, theirs);
    expect(await hand.send(1, r + 1, theirs)).toBe(200);
    // A's retry on the revision it held is refused, but the revision after it is A's own: nothing is taken back, and the
    // next save of A's that puts the third where the step back left it is explained by that step.
    expect(await hand.send(0, r, placeAt(moved, "t3", 3))).toBe(409);
    expect(await hand.send(0, r + 2, placeAt(moved, "t3", 3))).toBe(200);
    expect(hand.judge.unexplained).toEqual([]);
  });

  it("keeps a table the step put back an act, though the save that took it away is refused and a colleague took it away first", async () => {
    const hand = opened();
    const r = hand.first;
    // A takes the third table away; the save that carries that never reaches the store.
    hand.act(0, without(NAMED_ROWS, "t3"));
    hand.fates.push("dropped-before-commit");
    expect(await hand.send(0, r, without(NAMED_ROWS, "t3"))).toBe(0);
    // A presses Undo: the table is back on their screen, and their page cannot tell whether it is gone from the layout.
    hand.act(0, NAMED_ROWS, "undo");
    // B takes the third away and is stored first. A's save goes again and is refused.
    hand.act(1, without(NAMED_ROWS, "t3"));
    expect(await hand.send(1, r, without(NAMED_ROWS, "t3"))).toBe(200);
    expect(await hand.send(0, r, NAMED_ROWS)).toBe(409);
    // A's next save sends the table again as the new piece it is: A brought it back, and their planner keeps it.
    expect(await hand.send(0, r + 1, NAMED_ROWS, new Set([THIRD]))).toBe(200);
    expect(hand.judge.unexplained).toEqual([]);
    expect(hand.judge.putBacks).toEqual(["placed t3 by A"]);
  });
});
