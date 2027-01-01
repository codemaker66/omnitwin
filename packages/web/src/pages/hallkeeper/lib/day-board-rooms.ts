import type { CalendarRoom } from "@omnitwin/types";
import { formatWallTime } from "../../diary/lib/board-time.js";
import {
  formatMinutes,
  type DayBoardLane,
  type DayBoardSlot,
  type DayBoardState,
  type DayBoardTone,
  type UnownedRequest,
} from "./day-board-state.js";
import { besideCertain, certain } from "./pictured-room.js";

// ---------------------------------------------------------------------------
// The rooms board (the Day Board in the desks' register, read room by room
// since 10 November 2026; the sentence first since 22 November 2026, T-753).
// Each room's slots fall into what has finished, what the room is doing or
// will do first, what comes next and what comes after; its card names the
// lead, what comes then and why the room is at risk, and keeps every other
// slot for All of today. One line counts the day and its counts filter the
// rooms; one sentence says what matters. Pure, like the state machine it
// reads: the page renders what this returns.
// ---------------------------------------------------------------------------

/** A room's day as the rooms board reads it. */
export interface RoomDay {
  readonly room: CalendarRoom;
  /** Every slot in the room on the day shown, in time order. */
  readonly slots: readonly DayBoardSlot[];
  /** What has finished, in time order. */
  readonly earlier: readonly DayBoardSlot[];
  /** What the room is doing now, or the first thing it will do. */
  readonly lead: DayBoardSlot | null;
  /** Everything else that is already under way, begun before the lead or
   *  after it and in whatever state (a talk inside a running exhibition, an
   *  option clearing down): "Also now", never "Next" or "Later". */
  readonly alsoNow: readonly DayBoardSlot[];
  /** The first function after the lead that is not yet under way. */
  readonly next: DayBoardSlot | null;
  /** Everything after the next. */
  readonly later: readonly DayBoardSlot[];
  /** Every slot but the lead, in time order: the card's All of today. */
  readonly others: readonly DayBoardSlot[];
  /** The first function still ahead that is at risk, whose reason the card
   *  gives, or null. */
  readonly atRisk: DayBoardSlot | null;
  /** The room's edge: red while anything still ahead of it is at risk, else
   *  its lead's tone, faded once the room's day is done. */
  readonly tone: DayBoardTone;
}

export function roomDay(lane: DayBoardLane): RoomDay {
  const earlier = lane.slots.filter((slot) => slot.state === "done");
  const ahead = lane.slots.filter((slot) => slot.state !== "done");
  // Bookings can lie over each other's hours, and of those under way the wall
  // names the lead alone. A confirmed one leads before an option beside it,
  // whichever began first, and one that runs before one being cleared away.
  const leading = ahead.filter((slot) => !besideCertain(slot, ahead));
  const lead = leading.find((slot) => slot.underWay && slot.state !== "clear-down") ?? leading[0] ?? null;
  const after = ahead.filter((slot) => slot !== lead);
  // A slot under way is happening now whatever comes after it in time order,
  // and whatever an exception lays over its state (a live talk held at
  // risk): it is never named "Next" or "Later".
  const alsoNow = after.filter((slot) => slot.underWay);
  const toCome = after.filter((slot) => !slot.underWay);
  const atRisk = ahead.find((slot) => slot.state === "exception") ?? null;
  return {
    room: lane.room,
    slots: lane.slots,
    earlier,
    lead,
    alsoNow,
    next: toCome[0] ?? null,
    later: toCome.slice(1),
    others: lane.slots.filter((slot) => slot !== lead),
    atRisk,
    tone: atRisk !== null ? "red" : lead?.tone ?? (earlier.length > 0 ? "faded" : "quiet"),
  };
}

/** What a room's card says comes next, by its doors: "then 18:30 ·
 *  Wedding dinner"; null when nothing does. */
export function thenLine(day: RoomDay, timeZone: string): string | null {
  return day.next === null ? null : `then ${formatWallTime(day.next.startsAtMs, timeZone)} · ${day.next.title}`;
}

// ---------------------------------------------------------------------------
// The line of counts: the day in counts, each count a filter on the rooms.
// ---------------------------------------------------------------------------

export type BoardFocus = "all" | "risk" | "live" | "setup" | "ahead";

/** The states between the organisers being due and the doors opening. */
const GETTING_READY: ReadonlySet<DayBoardState> = new Set<DayBoardState>(["organisers-due", "guests-due", "imminent"]);

function slotInFocus(slot: DayBoardSlot, focus: BoardFocus): boolean {
  switch (focus) {
    case "all": return true;
    case "risk": return slot.state === "exception";
    case "live": return slot.state === "live";
    case "setup": return GETTING_READY.has(slot.state);
    case "ahead": return slot.state === "scheduled";
    default: {
      const exhausted: never = focus;
      return exhausted;
    }
  }
}

/** Whether a room has anything the focus asks about. */
export function roomInFocus(day: RoomDay, focus: BoardFocus): boolean {
  return day.slots.some((slot) => slotInFocus(slot, focus));
}

/** One count on the line: the functions in a state, in words. */
export interface DayCount {
  readonly focus: Exclude<BoardFocus, "all">;
  readonly count: number;
  /** "2 at risk", "3 live", "1 setting up", "7 still to come". */
  readonly words: string;
}

const COUNT_WORDS: readonly (readonly [Exclude<BoardFocus, "all">, string])[] = [
  ["risk", "at risk"], ["live", "live"], ["setup", "setting up"], ["ahead", "still to come"],
];

/** The day's counts of functions, in the order a day asks for attention.
 *  No total of bookings, which invited a sum that does not add up, and no
 *  requests: the panel's heading counts those. */
export function dayCounts(lanes: readonly DayBoardLane[]): readonly DayCount[] {
  const slots = lanes.flatMap((lane) => lane.slots);
  return COUNT_WORDS.map(([focus, words]) => {
    const count = slots.filter((slot) => slotInFocus(slot, focus)).length;
    return { focus, count, words: `${String(count)} ${words}` };
  });
}

const NUMBER_WORDS: readonly string[] = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];

/** A count to begin a sentence with: "Three", or "13" past ten. */
export function countWord(count: number): string {
  return NUMBER_WORDS[count] ?? String(count);
}

function plural(count: number, one: string, many: string): string {
  return count === 1 ? one : many;
}

/** "A, B and C". */
export function listed(names: readonly string[]): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1] ?? ""}`;
}

/** "Six rooms in use", "One room in use". */
function roomsInUse(count: number): string {
  return `${countWord(count)} ${plural(count, "room", "rooms")} in use`;
}

/** What the list of rooms shows under the counts. It names the rooms (the
 *  counts are of functions, so a second count here would only disagree):
 *  "Six rooms in use", "Live now in Saloon and North Gallery". */
export function showingLine(rooms: readonly string[], focus: BoardFocus): string {
  const where = rooms.length > 3 ? `${countWord(rooms.length).toLowerCase()} rooms` : listed(rooms);
  const none = rooms.length === 0;
  switch (focus) {
    case "all": return roomsInUse(rooms.length);
    case "risk": return none ? "Nothing is at risk" : `At risk in ${where}`;
    case "live": return none ? "Nothing is live" : `Live now in ${where}`;
    case "setup": return none ? "Nothing is setting up" : `Setting up in ${where}`;
    case "ahead": return none ? "Nothing still to come" : `Still to come in ${where}`;
    default: {
      const exhausted: never = focus;
      return exhausted;
    }
  }
}

// ---------------------------------------------------------------------------
// The day's sentence, the board's headline: what matters, from the board alone.
// ---------------------------------------------------------------------------

/** A run of the sentence: plain words; a strong run, which may carry the
 *  tone of what it names and the room it is; or a room named in passing.
 *  A run that is a room carries its id, so a phone can take the reader to
 *  that room's card. */
export type SummaryPart =
  | string
  | { readonly strong: string; readonly tone?: "risk" | "copper"; readonly roomId?: string }
  | { readonly room: string; readonly roomId: string };

/** Rooms with a phase and no booking of its event there: how many, and in how many one is not over yet. */
export interface LooseRooms {
  readonly rooms: number;
  readonly open: number;
}
const NO_LOOSE_ROOMS: LooseRooms = { rooms: 0, open: 0 };

/** A day with no booking on it. Nothing is scheduled only when nobody needs a
 *  room either: one set up for another day's event is said to be in use. */
export function nothingBooked(today: boolean, loose: LooseRooms): string {
  if (loose.rooms === 0) return today ? "Nothing scheduled today." : "Nothing scheduled on this day.";
  if (today && loose.open === 0) return "Nothing is booked today, and no room is needed any more.";
  return `Nothing is booked ${today ? "today" : "on this day"}. ${roomsInUse(loose.rooms)}.`;
}

/** The rooms as runs of the sentence: "A, B and C". */
function listedRooms(rooms: readonly CalendarRoom[]): readonly SummaryPart[] {
  return rooms.flatMap((room, index): readonly SummaryPart[] => {
    const part: SummaryPart = { room: room.name, roomId: room.id };
    if (index === 0) return [part];
    return [index === rooms.length - 1 ? " and " : ", ", part];
  });
}

function riskParts(lanes: readonly DayBoardLane[], today: boolean): readonly SummaryPart[] {
  const rooms = lanes.filter((lane) => lane.slots.some((slot) => slot.state === "exception"));
  const only = rooms[0];
  if (only === undefined) return [];
  if (rooms.length > 1) {
    // "Now" only of today: another day's changeover is at risk, not urgent.
    // The names are rooms, so the count is of rooms.
    return [
      { strong: `${countWord(rooms.length)} rooms`, tone: "risk" },
      today ? " need you now: " : " have a changeover at risk: ",
      ...listedRooms(rooms.map((lane) => lane.room)),
      ".",
    ];
  }
  const overrun = only.slots.some((slot) => slot.exception === "overrun");
  const named: SummaryPart = { strong: only.room.name, tone: "risk", roomId: only.room.id };
  return overrun ? [named, " is running over."] : [named, "’s changeover is at risk."];
}

/** What clients wrote that nobody has opened: said apart from the requests
 *  nobody has, which it is not one of. */
function messageParts(wrote: readonly UnownedRequest[], nowMs: number): readonly SummaryPart[] {
  if (wrote.length === 0) return [];
  const oldest = Math.min(...wrote.map((request) => request.waitingSinceMs));
  const waited = formatMinutes(Math.max(0, Math.floor((nowMs - oldest) / 60_000)));
  return wrote.length === 1
    ? [{ strong: "A client’s message", tone: "copper" }, " has not been opened yet, waiting ", { strong: waited }, "."]
    : [{ strong: `Messages about ${countWord(wrote.length).toLowerCase()} requests`, tone: "copper" }, " have not been opened yet; the longest has waited ", { strong: waited }, "."];
}

function requestParts(lanes: readonly DayBoardLane[], waiting: readonly UnownedRequest[], nowMs: number, unread: boolean): readonly SummaryPart[] {
  const unowned = waiting.filter((request) => (request.wrote ?? null) === null);
  const messages = messageParts(waiting.filter((request) => (request.wrote ?? null) !== null), nowMs);
  if (messages.length > 0) return sentences([unowned.length === 0 ? [] : requestParts(lanes, unowned, nowMs, unread), messages]);
  if (unowned.length === 0) {
    const anyOpen = lanes.some((lane) => lane.slots.some((slot) => slot.attention !== null));
    // An old list with nobody waiting does not say that nobody waits now.
    return anyOpen ? [unread ? "Every request was in hand." : "Every request is in hand."] : [];
  }
  const oldest = Math.min(...unowned.map((request) => request.waitingSinceMs));
  const waited = formatMinutes(Math.max(0, Math.floor((nowMs - oldest) / 60_000)));
  // Handed on and not taken yet is somebody's to take: never "no one on it".
  const handedOn = unowned.some((request) => request.state === "handed-over");
  if (unowned.length === 1) {
    return [
      { strong: "One request", tone: "copper" },
      handedOn ? " was handed on and is not taken yet, waiting " : " has no one on it, waiting ",
      { strong: waited }, ".",
    ];
  }
  return [
    { strong: `${countWord(unowned.length)} requests`, tone: "copper" },
    handedOn ? " are not taken yet; the longest has waited " : " have no one on them; the longest has waited ",
    { strong: waited }, ".",
  ];
}

/** A room with changes nobody on the floor has acknowledged yet (an event
 *  edit, a phase or a booking moved since anyone looked), and how many. */
export interface ChangedRoom {
  readonly room: string;
  readonly count: number;
}

function changedParts(rooms: readonly ChangedRoom[]): readonly SummaryPart[] {
  const only = rooms[0];
  if (only === undefined) return [];
  if (rooms.length === 1) return [{ strong: only.room, tone: "copper" }, only.count > 1 ? " has changes to read." : " has a change to read."];
  const names = rooms.length > 3 ? "" : `: ${listed(rooms.map((entry) => entry.room))}`;
  return [{ strong: `${countWord(rooms.length)} rooms`, tone: "copper" }, ` have changes to read${names}.`];
}

/** Turn-rounds the rota plans setup around but puts nobody on: one by its
 *  room, more counted with their rooms. */
function crewParts(rooms: readonly string[]): readonly SummaryPart[] {
  const only = rooms[0];
  if (only === undefined) return [];
  if (rooms.length === 1) return [{ strong: only, tone: "copper" }, "’s turn-round has nobody on setup."];
  return [{ strong: `${countWord(rooms.length)} turn-rounds`, tone: "copper" }, ` have nobody on setup: ${listed([...new Set(rooms)])}.`];
}

/** What the sentence calls a slot that is not a confirmed booking. */
const NOT_BOOKED: readonly (readonly [Exclude<DayBoardSlot["kind"], "ink">, string, string])[] = [
  ["hold", "option", "options"], ["viewing", "viewing", "viewings"],
  ["internal_block", "house block", "house blocks"], ["prospect", "enquiry", "enquiries"],
];

/** What has its time now and is no function: "One option is down for this
 *  time." The clock alone does not say that anyone came. */
function downForNow(slots: readonly DayBoardSlot[]): readonly SummaryPart[] {
  const now = slots.filter((slot) => slot.state === "live" && !certain(slot));
  if (now.length === 0) return [];
  const named = NOT_BOOKED.flatMap(([kind, one, many]) => {
    const count = now.filter((slot) => slot.kind === kind).length;
    return count === 0 ? [] : [`${countWord(count)} ${plural(count, one, many)}`];
  });
  const [first = "", ...rest] = named;
  return [`${listed([first, ...rest.map((name) => name.toLowerCase())])} ${plural(now.length, "is", "are")} down for this time.`];
}

/** Functions, as the rooms hold them: a room can have a live function and the
 *  next one getting ready, and both are said. Only a confirmed booking, or a
 *  room seen in use, is a function: an option may never be taken up. */
function activityParts(lanes: readonly DayBoardLane[], loose: LooseRooms): readonly SummaryPart[] {
  const slots = lanes.flatMap((lane) => lane.slots);
  const functions = slots.filter(certain);
  const live = functions.filter((slot) => slot.state === "live").length;
  const ready = functions.filter((slot) => GETTING_READY.has(slot.state)).length;
  const others = downForNow(slots);
  if (live > 0 && ready > 0) {
    return sentences([[`${countWord(live)} ${plural(live, "function is", "functions are")} live and ${countWord(ready).toLowerCase()} ${plural(ready, "is", "are")} getting ready.`], others]);
  }
  if (live > 0) return sentences([[`${countWord(live)} ${plural(live, "function is", "functions are")} live.`], others]);
  if (ready > 0) return sentences([[`${countWord(ready)} ${plural(ready, "function is", "functions are")} getting ready.`], others]);
  // An option's setup hour is not a function getting ready: it is still to come.
  const ahead = slots.filter((slot) => slot.state === "scheduled" || GETTING_READY.has(slot.state)).length;
  if (ahead > 0) return sentences([others, [`${countWord(ahead)} ${plural(ahead, "booking is", "bookings are")} still to come.`]]);
  const clearing = lanes.filter((lane) => lane.slots.some((slot) => slot.state === "clear-down" && certain(slot))).length;
  if (clearing > 0) return sentences([others, [`${countWord(clearing)} ${plural(clearing, "room is", "rooms are")} clearing down.`]]);
  // Nobody clears down after an option that was not taken up.
  const busy = slots.some((slot) => slot.state !== "done" && (slot.state !== "clear-down" || certain(slot)));
  if (busy) return others;
  // The bookings are done, and a room may still be wanted by a phase of an event booked elsewhere.
  return [loose.open === 0
    ? "Nothing more is booked today."
    : `Every booking is over for today; ${countWord(loose.open).toLowerCase()} ${plural(loose.open, "room is", "rooms are")} still needed.`];
}

/** Clauses one after another, a space between each. */
function sentences(clauses: readonly (readonly SummaryPart[])[]): readonly SummaryPart[] {
  return clauses.filter((clause) => clause.length > 0).flatMap((clause, index) => (index === 0 ? clause : [" ", ...clause]));
}

/**
 * One sentence of what matters on the day shown, or null when nothing is
 * booked (the board says that in its own words) and nobody waits. Today it
 * names the rooms at risk, the rooms with a change to read, the requests
 * nobody has and how many rooms are live or getting ready; another day says
 * how much is booked, anything already at risk and any change to read.
 */
export function boardSummary(input: {
  readonly lanes: readonly DayBoardLane[];
  readonly unowned: readonly UnownedRequest[];
  readonly today: boolean;
  readonly nowMs: number;
  /** Rooms with a change to read, in the board's order. */
  readonly changed?: readonly ChangedRoom[];
  /** The room of each turn-round not yet over with nobody on setup, in the board's order. */
  readonly unstaffed?: readonly string[];
  /** Today's suppliers: who is late, and who is due within the hour (supplier-notices.ts). */
  readonly arrivals?: { readonly late: readonly SummaryPart[]; readonly soon: readonly SummaryPart[] };
  /** Rooms wanted by a phase whose event has no booking in them today. */
  readonly loose?: LooseRooms;
  /** The requests could not be read when last asked for: these are from before. */
  readonly requestsUnread?: boolean;
}): readonly SummaryPart[] | null {
  const { lanes, unowned, today, nowMs, loose = NO_LOOSE_ROOMS, requestsUnread = false } = input;
  const changed = changedParts(input.changed ?? []);
  const crew = crewParts(input.unstaffed ?? []);
  const late = input.arrivals?.late ?? [];
  const soon = input.arrivals?.soon ?? [];
  const bookings = lanes.reduce((sum, lane) => sum + lane.slots.length, 0);
  // A request can wait on a day with nothing booked, and is said first there too.
  if (bookings === 0) return today && unowned.length > 0 ? sentences([requestParts(lanes, unowned, nowMs, requestsUnread), [nothingBooked(true, loose)]]) : null;
  const risk = riskParts(lanes, today);
  if (!today) {
    const rooms = lanes.filter((lane) => lane.slots.length > 0).length;
    return sentences([
      [{ strong: `${countWord(bookings)} ${plural(bookings, "booking", "bookings")}` }, ` across ${countWord(rooms).toLowerCase()} ${plural(rooms, "room", "rooms")}.`],
      risk,
      changed,
      crew,
    ]);
  }
  const parts = sentences([risk, changed, late, crew, requestParts(lanes, unowned, nowMs, requestsUnread), soon, activityParts(lanes, loose)]);
  return parts.length === 0 ? null : parts;
}

/** Whether the last read of what the sentence is worded by landed. */
export interface SentenceReads {
  readonly suppliers: boolean;
  readonly requests: boolean;
}

export interface BoardHeadline {
  /** The day's sentence as it is said now. */
  readonly said: readonly SummaryPart[];
  /** Every other wording of it, once each. */
  readonly otherwise: readonly (readonly SummaryPart[])[];
}

/** The day's sentence as `say` words it for the reads as they stand, and as it would for each other way they can: "is late: due at"
 *  is "was due at" once the suppliers cannot be read again. Such a change can take a line from the page or add one, and the
 *  connection comes and goes by itself, so the page keeps room for every wording and nothing under it moves. */
export function boardHeadline(
  say: (stands: SentenceReads) => readonly SummaryPart[] | null,
  now: SentenceReads,
): BoardHeadline | null {
  const said = say(now);
  if (said === null) return null;
  const met = new Set([summaryText(said)]);
  const otherwise = [true, false].flatMap((suppliers) => [true, false].flatMap((requests) => {
    const parts = say({ suppliers, requests });
    if (parts === null || met.has(summaryText(parts))) return [];
    met.add(summaryText(parts));
    return [parts];
  }));
  return { said, otherwise };
}

/** The sentence as plain text, for a label or a test. */
export function summaryText(parts: readonly SummaryPart[]): string {
  return parts.map((part) => (typeof part === "string" ? part : "room" in part ? part.room : part.strong)).join("");
}
