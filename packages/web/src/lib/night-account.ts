import type { Night, NightItemKind } from "@omnitwin/types";
import { formatInlineDay, formatWallTime, msToWallInput } from "../pages/diary/lib/board-time.js";
import { nightNoonMs, roomsOfNight, type RoomState } from "./night-rooms.js";

// ---------------------------------------------------------------------------
// night-account: a night in sentences.
//
// The Day Board shows them while the night is being written, and the office
// reads the same ones in the morning. They are made here and nowhere else.
//
//   - Only what is recorded is said. Nothing was damaged only as far as
//     anybody wrote, so of damage nobody wrote, nothing is said. What a night
//     should hold and does not is said as not recorded, and is `missing`.
//   - People's own words stand as they typed them.
//   - What waits on this device says so, in the same line: the venue does not
//     have it yet.
//
// Pure: no React and no clock. Every moment is one that somebody recorded.
// ---------------------------------------------------------------------------

export type NightLineKind = "guest" | "room" | NightItemKind | "supplier" | "lockup" | "close";

export interface NightLine {
  /** The same for as long as the line is about the same thing. */
  readonly key: string;
  readonly kind: NightLineKind;
  readonly words: string;
  /** A night holds this and it is not recorded, or not finished: a press completes it. */
  readonly missing: boolean;
  /** Some of what it says is on this device only. */
  readonly waiting: boolean;
  /** What it is about, by id: the booking of each room, the thing, the supplier's arrival, or each check not ticked. */
  readonly refs: readonly string[];
}

/** One thing used, damaged or noted, as this device will send it. */
export interface WaitingThing {
  readonly id: string;
  readonly kind: NightItemKind;
  readonly words: string;
  readonly quantity: number | null;
  readonly bookingId: string | null;
  readonly spaceId: string | null;
  /** How many photographs go with it. */
  readonly photos: number;
  readonly writtenAt: string;
}

/** What the person signed in has pressed on this night and the venue does not have yet. */
export interface NightWaiting {
  /** New things, and things changed: each as it will stand. */
  readonly things: readonly WaitingThing[];
  readonly takenAway: readonly string[];
  /** When the last guest left, or with a null moment that it is taken back. */
  readonly lastGuest: { readonly leftAt: string | null } | null;
  /** The night is closed here, after `reopenedAt` where both wait. */
  readonly closedAt: string | null;
  readonly reopenedAt: string | null;
}

export const NOTHING_WAITS: NightWaiting = { things: [], takenAway: [], lastGuest: null, closedAt: null, reopenedAt: null };

export interface NightAccountInput {
  readonly night: Night;
  readonly timeZone: string;
  /** Names of rooms that nothing was booked in, by id: something can be damaged there too. */
  readonly roomNames?: ReadonlyMap<string, string>;
  /** Who of that night is still marked in, where the page has them by name; without it the night's own count is said. */
  readonly stillIn?: readonly { readonly id: string; readonly name: string }[] | null;
  /** That night's lock-up checks, where the page has them; without them the night's own count is said. */
  readonly lockup?: readonly { readonly id: string; readonly label: string; readonly ticked: boolean }[] | null;
  readonly waiting?: NightWaiting;
  /** The bookings whose Done or Cleaned, as `night` says it, is on this device only. */
  readonly roomsWaiting?: ReadonlySet<string>;
}

const WAITS = "waiting to send";
/** Before this hour a time after midnight belongs to the night in every reader's mind; from it on, it could be either morning's. */
const MORNING_HOUR = 6;
const DAY_MS = 24 * 3_600_000;
/** More unticked checks than this are counted, not named. */
const CHECKS_NAMED = 3;

const ITEM_LABEL: Readonly<Record<NightItemKind, string>> = { used: "Used", damage: "Damaged", building: "The building" };
const ITEM_ORDER: readonly NightItemKind[] = ["used", "damage", "building"];

function capital(words: string): string {
  return `${words.charAt(0).toLocaleUpperCase("en-GB")}${words.slice(1)}`;
}

/** Whether somebody's words already end as a sentence does. */
function ends(words: string): boolean {
  return /[.!?…]["'”’)]*\s*$/u.test(words);
}

function sentence(words: string): string {
  return ends(words) ? words : `${words}.`;
}

/** "the Grand Hall", and "Room 3" as it stands: a name with a number is a name already. */
export function roomWords(name: string): string {
  const room = name.trim();
  if (/^the\s/iu.test(room)) return `the ${room.slice(4).trimStart()}`;
  return /\s\d+\p{L}?$/u.test(room) ? room : `the ${room}`;
}

/** "a", "a and b", "a, b and c". */
function listed(words: readonly string[], last: "and" | "or" = "and"): string {
  const end = words[words.length - 1] ?? "";
  return words.length < 2 ? end : `${words.slice(0, -1).join(", ")} ${last} ${end}`;
}

interface NightClock {
  readonly timeZone: string;
  readonly day: string;
  /** Midday of the night's own date: only for the year a date is written against. */
  readonly noonMs: number;
}

function clockOf(night: Pick<Night, "day">, timeZone: string): NightClock {
  return { timeZone, day: night.day, noonMs: nightNoonMs(night.day, timeZone) };
}

/** The calendar day after the night's own, as the clock's wall shows it. */
function morningAfter(clock: NightClock): string {
  return msToWallInput(clock.noonMs + DAY_MS, clock.timeZone).slice(0, 10);
}

/** "23:50" and "00:40", and "08:30 on Sun 6 Jun" where the time alone could be another day's. */
function timeWords(iso: string, clock: NightClock): string {
  const ms = Date.parse(iso);
  const wall = msToWallInput(ms, clock.timeZone);
  const date = wall.slice(0, 10);
  const that = date === clock.day || (date === morningAfter(clock) && Number(wall.slice(11, 13)) < MORNING_HOUR);
  const time = formatWallTime(ms, clock.timeZone);
  return that ? time : `${time} on ${formatInlineDay(ms, clock.noonMs, clock.timeZone)}`;
}

// ---------------------------------------------------------------------------
// The rooms
// ---------------------------------------------------------------------------

interface RoomRead {
  readonly room: string;
  readonly spaceId: string;
  readonly bookingId: string;
  readonly state: RoomState;
  /** Cleaned without anybody having said that it was done. */
  readonly cleanedOnly: boolean;
  readonly title: string;
  readonly endsAt: string;
  readonly waiting: boolean;
}

/** Each room once, with its later booking's facts, in the order the rooms were first used. */
function readRooms(input: NightAccountInput): readonly RoomRead[] {
  return roomsOfNight(input.night, input.timeZone).map(({ use, state }): RoomRead => ({
    room: roomWords(use.spaceName),
    spaceId: use.spaceId,
    bookingId: use.bookingId,
    state,
    cleanedOnly: use.cleanedAt !== null && use.doneAt === null,
    title: use.title,
    endsAt: use.endsAt,
    waiting: input.roomsWaiting?.has(use.bookingId) === true,
  }));
}

function roomLine(read: RoomRead, words: string, missing: boolean): NightLine {
  return { key: `room:${read.spaceId}`, kind: "room", words, missing, waiting: read.waiting, refs: [read.bookingId] };
}

function roomLines(rooms: readonly RoomRead[], clock: NightClock): readonly NightLine[] {
  if (rooms.length === 0) return [{ key: "rooms", kind: "room", words: "No room was booked.", missing: false, waiting: false, refs: [] }];
  const lines: NightLine[] = [];
  // The finished ones together, those alike in one sentence; a room that still wants a press has its own line to press it under.
  for (const cleanedOnly of [false, true]) {
    for (const waiting of [false, true]) {
      const alike = rooms.filter((read) => read.state === "cleaned" && read.cleanedOnly === cleanedOnly && read.waiting === waiting);
      if (alike.length === 0) continue;
      const facts = `${alike.length === 1 ? "is" : "are"} ${cleanedOnly ? "cleaned" : "done and cleaned"}${waiting ? `, ${WAITS}` : ""}`;
      lines.push({
        key: `rooms:${cleanedOnly ? "cleaned" : "done"}${waiting ? ":waiting" : ""}`, kind: "room",
        words: `${capital(listed(alike.map((read) => read.room)))} ${facts}.`,
        missing: false, waiting, refs: alike.map((read) => read.bookingId),
      });
    }
  }
  for (const read of rooms) {
    if (read.state === "runs-on") {
      lines.push(roomLine(read, sentence(`${read.title} runs on in ${read.room} to ${formatInlineDay(Date.parse(read.endsAt), clock.noonMs, clock.timeZone)}`), false));
    } else if (read.state === "done") {
      lines.push(roomLine(read, `${capital(read.room)} is done${read.waiting ? `, ${WAITS}` : ""}. Nobody has said that it is cleaned.`, true));
    } else if (read.state === "open") {
      lines.push(roomLine(read, `Nobody has pressed “Done” for ${read.room}.`, true));
    }
  }
  return lines;
}

// ---------------------------------------------------------------------------
// What was used, damaged and noted
// ---------------------------------------------------------------------------

interface Thing extends WaitingThing {
  readonly photosGone: boolean;
  readonly afterClose: boolean;
  readonly waits: "no" | "written" | "taken-away";
}

/** The venue's things with this device's own laid over them, in the order they were written. */
function readThings(night: Night, waiting: NightWaiting): readonly Thing[] {
  const changed = new Map(waiting.things.map((thing) => [thing.id, thing]));
  const away = new Set(waiting.takenAway);
  // A close that is being taken back here no longer parts what came before it from what comes after.
  const closed = waiting.reopenedAt === null ? night.close : null;
  const known = night.items.map((item): Thing => {
    const mine = changed.get(item.id);
    changed.delete(item.id);
    const base = {
      id: item.id, writtenAt: item.writtenAt, afterClose: item.afterClose && closed !== null,
      waits: away.has(item.id) ? "taken-away" as const : mine === undefined ? "no" as const : "written" as const,
    };
    if (mine !== undefined) {
      const { kind, words, quantity, bookingId, spaceId, photos } = mine;
      return { ...base, kind, words, quantity, bookingId, spaceId, photos, photosGone: item.photosGone };
    }
    const { kind, words, quantity, bookingId, spaceId } = item;
    return { ...base, kind, words, quantity, bookingId, spaceId, photos: item.photos.length, photosGone: item.photosGone };
  });
  const own = [...changed.values()].filter((thing) => !away.has(thing.id)).map((thing): Thing => ({
    ...thing, photosGone: false, waits: "written", afterClose: closed !== null && Date.parse(thing.writtenAt) > Date.parse(closed.closedAt),
  }));
  return [...known, ...own].sort((a, b) => Date.parse(a.writtenAt) - Date.parse(b.writtenAt));
}

function thingLine(thing: Thing, input: NightAccountInput, clock: NightClock): NightLine {
  const { night, roomNames } = input;
  const space = thing.spaceId === null ? undefined
    : night.rooms.find((use) => use.spaceId === thing.spaceId)?.spaceName ?? roomNames?.get(thing.spaceId);
  const booking = thing.bookingId === null ? undefined : night.rooms.find((use) => use.bookingId === thing.bookingId)?.title;
  // After the close the next time the clock shows it is the one meant; a day later it needs its date.
  const soon = night.close !== null && Date.parse(thing.writtenAt) - Date.parse(night.close.closedAt) < DAY_MS;
  const addedAt = soon ? formatWallTime(Date.parse(thing.writtenAt), clock.timeZone) : timeWords(thing.writtenAt, clock);
  const more = [
    space === undefined ? null : `in ${roomWords(space)}`,
    booking ?? null,
    thing.photos === 0 ? null : `${String(thing.photos)} photograph${thing.photos === 1 ? "" : "s"}`,
    thing.photosGone ? "photographs no longer kept" : null,
    thing.afterClose ? `added at ${addedAt}, after the close` : null,
    thing.waits === "taken-away" ? "taken away" : null,
    thing.waits === "no" ? null : WAITS,
  ].filter((part) => part !== null).join(", ");
  const said = `${ITEM_LABEL[thing.kind]}: ${thing.quantity === null ? "" : `${String(thing.quantity)} × `}${thing.words}`;
  // Words that end as a sentence keep their full stop, and what the page knows follows as its own; a booking's name stays as the Diary has it.
  const after = space === undefined && booking !== undefined ? more : capital(more);
  const words = more === "" ? said : ends(said) ? `${said} ${after}` : `${said}, ${more}`;
  return { key: `item:${thing.id}`, kind: thing.kind, words: sentence(words), missing: false, waiting: thing.waits !== "no", refs: [thing.id] };
}

// ---------------------------------------------------------------------------
// The last guest, who is still in, the lock-up and the close
// ---------------------------------------------------------------------------

function guestLine(input: NightAccountInput, clock: NightClock): NightLine | null {
  const line = { key: "guest", kind: "guest" as const, refs: [] };
  const waits = input.waiting?.lastGuest ?? null;
  if (waits !== null) {
    return waits.leftAt === null
      ? { ...line, words: `When the last guest left is taken back, ${WAITS}.`, missing: true, waiting: true }
      : { ...line, words: `The last guest left at ${timeWords(waits.leftAt, clock)}, ${WAITS}.`, missing: false, waiting: true };
  }
  const known = input.night.lastGuest;
  if (known !== null) return { ...line, words: `The last guest left at ${timeWords(known.leftAt, clock)}.`, missing: false, waiting: false };
  // Nobody is missed from a night with no room in use.
  return input.night.rooms.length === 0 ? null : { ...line, words: "When the last guest left is not recorded.", missing: true, waiting: false };
}

function supplierLines(input: NightAccountInput): readonly NightLine[] {
  const line = { kind: "supplier" as const, missing: true, waiting: false };
  if (input.stillIn !== null && input.stillIn !== undefined) {
    return input.stillIn.map(({ id, name }) => ({ ...line, key: `supplier:${id}`, words: `${name.trim()} is still marked in.`, refs: [id] }));
  }
  const count = input.night.suppliersStillIn;
  if (count === 0) return [];
  return [{ ...line, key: "suppliers", words: `${String(count)} supplier${count === 1 ? " is" : "s are"} still marked in.`, refs: [] }];
}

interface LockupRead {
  readonly ticked: number;
  readonly of: number;
  /** The checks not ticked, where the page has them by name. */
  readonly left: readonly { readonly id: string; readonly label: string }[];
}

function readLockup(input: NightAccountInput): LockupRead {
  const { lockup } = input;
  if (lockup === null || lockup === undefined) return { ...input.night.lockup, left: [] };
  const left = lockup.filter((check) => !check.ticked);
  return { ticked: lockup.length - left.length, of: lockup.length, left };
}

function lockupLine({ ticked, of, left }: LockupRead): NightLine | null {
  if (of === 0) return null;
  const line = { key: "lockup", kind: "lockup" as const, waiting: false };
  if (ticked >= of) return { ...line, words: `The lock-up is ticked, ${String(ticked)} of ${String(of)}.`, missing: false, refs: [] };
  const counted = `${String(ticked)} of ${String(of)} lock-up checks ${ticked === 1 ? "is" : "are"} ticked.`;
  const named = left.length === 0 || left.length > CHECKS_NAMED ? "" : ` Not ticked: ${sentence(left.map((check) => check.label).join(", "))}`;
  return { ...line, words: `${counted}${named}`, missing: true, refs: left.map((check) => check.id) };
}

type Close = Pick<NonNullable<Night["close"]>, "closedAt" | "closedByName">;

function closeWords(close: Close, clock: NightClock): string {
  return sentence(`Closed at ${timeWords(close.closedAt, clock)} by ${close.closedByName}`);
}

function closeLine(input: NightAccountInput, clock: NightClock): NightLine | null {
  const { close } = input.night;
  const closedAt = input.waiting?.closedAt ?? null;
  const reopenedAt = input.waiting?.reopenedAt ?? null;
  const line = { key: "close", kind: "close" as const, missing: false };
  const opened = reopenedAt === null ? null : `Opened again at ${timeWords(reopenedAt, clock)}`;
  const closed = closedAt === null ? null : timeWords(closedAt, clock);
  const here = opened === null ? closed === null ? null : `Closed at ${closed}, ${WAITS}.`
    : `${opened}${closed === null ? "" : ` and closed at ${closed}`}, ${WAITS}.`;
  if (close === null) return here === null ? null : { ...line, words: here, waiting: true, refs: [] };
  const stamp = closeWords(close, clock);
  // The venue's own close stands before one that waits here: unless that night was opened again here first, it changes nothing.
  return opened === null || here === null ? { ...line, words: stamp, waiting: false, refs: [close.id] }
    : { ...line, words: `${stamp} ${here}`, waiting: true, refs: [close.id] };
}

// ---------------------------------------------------------------------------
// The account
// ---------------------------------------------------------------------------

/** One thing that waits here in its own sentence, as it is sent or copied: without what becomes of it. */
export function thingWords(thing: WaitingThing, input: NightAccountInput): string {
  return thingLine({ ...thing, photosGone: false, afterClose: false, waits: "no" }, input, clockOf(input.night, input.timeZone)).words;
}

/** "Closed at 00:42 by Elaine Kerr.", for a list of nights, which has no whole night to make an account of. */
export function closedWords(day: string, close: Close, timeZone: string): string {
  return closeWords(close, clockOf({ day }, timeZone));
}

/** A thing's sentence without what kind of thing it is, for a list that stands under that as its heading. */
export function wordsUnderHeading(line: NightLine): string {
  const label = line.kind === "used" || line.kind === "damage" || line.kind === "building" ? `${ITEM_LABEL[line.kind]}: ` : "";
  return line.words.startsWith(label) ? line.words.slice(label.length) : line.words;
}

/** The night in sentences, in the order it went: guests and rooms, what was used, damaged and noted, who is in, the lock-up, the close, and what came after it. */
export function nightAccount(input: NightAccountInput): readonly NightLine[] {
  const clock = clockOf(input.night, input.timeZone);
  const things = readThings(input.night, input.waiting ?? NOTHING_WAITS);
  const itemLines = (afterClose: boolean): readonly NightLine[] => ITEM_ORDER.flatMap((kind) =>
    things.filter((thing) => thing.kind === kind && thing.afterClose === afterClose).map((thing) => thingLine(thing, input, clock)));
  return [
    guestLine(input, clock),
    ...roomLines(readRooms(input), clock),
    ...itemLines(false),
    ...supplierLines(input),
    lockupLine(readLockup(input)),
    closeLine(input, clock),
    ...itemLines(true),
  ].filter((line) => line !== null);
}

const COUNTED = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine"];

/**
 * What the night still lacks, in one sentence for the button that closes it,
 * or null when it lacks nothing. It holds nobody back, and says so.
 */
export function notSaidYet(input: NightAccountInput): string | null {
  const clock = clockOf(input.night, input.timeZone);
  const rooms = readRooms(input);
  const are = (reads: readonly RoomRead[], fact: string): readonly string[] =>
    reads.length === 0 ? [] : [`${listed(reads.map((read) => read.room))} ${reads.length === 1 ? "is" : "are"} not ${fact}`];
  const lockup = readLockup(input);
  const left = lockup.of - lockup.ticked;
  const suppliers = input.stillIn === null || input.stillIn === undefined
    ? input.night.suppliersStillIn === 0 ? [] : [`whether ${String(input.night.suppliersStillIn)} supplier${input.night.suppliersStillIn === 1 ? " has" : "s have"} left`]
    : input.stillIn.map(({ name }) => `whether ${name.trim()} has left`);
  const clauses = [
    ...are(rooms.filter((read) => read.state === "open"), "done"),
    ...are(rooms.filter((read) => read.state === "done"), "cleaned"),
    ...(guestLine(input, clock)?.missing === true ? ["when the last guest left"] : []),
    ...suppliers,
    ...(left > 0 ? [`${String(left)} lock-up check${left === 1 ? " is" : "s are"} not ticked`] : []),
  ];
  if (clauses.length === 0) return null;
  const last = clauses[clauses.length - 1] ?? "";
  const together = clauses.length === 1 ? last : `${clauses.slice(0, -1).join(", ")}, and ${last}`;
  const counted = COUNTED[clauses.length] ?? String(clauses.length);
  return `${counted} thing${clauses.length === 1 ? " is" : "s are"} not said yet: ${sentence(together)} You can close without ${clauses.length === 1 ? "it" : "them"}.`;
}
