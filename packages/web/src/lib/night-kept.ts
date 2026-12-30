import type { NightItemKind } from "@omnitwin/types";
import { openCache, type CacheHandle } from "./idb-cache.js";
import { doneWhen, isTheirs, keptBy, sentWhen, whoseWork, type KeptWork } from "./kept-work.js";
import type { NightWaiting, WaitingThing } from "./night-account.js";

// ---------------------------------------------------------------------------
// night-kept: what was pressed on a night and is on this device
//
// The panel that closes the night keeps every press here first, and the
// outbox (night-outbox.ts) sends them from here. This file is what a page can
// read without the outbox: the rows, whose they are, and how they stand to
// the night on screen. The board's one line about the night reads only this.
//
// A row says which night it belongs to from the moment of the press. A board
// that has since gone on to the next day changes nothing about it.
// ---------------------------------------------------------------------------

export const NIGHT_STORE = { dbName: "omnitwin-night", storeName: "presses" } as const;

/** One thing used, damaged or noted, as the form gives it. */
export interface NightThing {
  readonly kind: NightItemKind;
  readonly words: string;
  readonly quantity: number | null;
  readonly bookingId: string | null;
  readonly spaceId: string | null;
}

export interface NightPhotoKept {
  /** This device's own id for it, or the venue's for one it had before. */
  readonly id: string;
  /** The picture, for as long as it may have to be sent from here. Null for one the venue had before. */
  readonly picture: Blob | null;
  /** The venue's id for it, once it is there. */
  readonly fileId: string | null;
}

/** Reasons of this device's own, beside the venue's: a photograph it can no longer read, and one that the venue gave no place to. */
export const PHOTO_UNREADABLE = "PHOTO_UNREADABLE";
export const PHOTO_NOT_TAKEN = "PHOTO_NOT_TAKEN";

/** Why the venue did not take a press, and when it said so. */
export interface NightRefusal {
  readonly code: string;
  /** The venue's own sentence. */
  readonly message: string;
  readonly at: string;
}

/** What every press keeps, whatever it is about. */
export interface NightRowBase extends KeptWork {
  /** Made at the press, once: a close's own key, and what tells two presses apart. */
  readonly id: string;
  readonly authorUserId: string;
  readonly venueId: string;
  /** The night it belongs to: the one that was on screen when it was pressed. */
  readonly day: string;
  /** The person's own moment, by the corrected clock. */
  readonly at: string;
  /** Its place in the queue: a time that never runs backwards on this device. */
  readonly order: string;
  /** It has been on its way at least once: the venue may have it, whatever this device heard. Never changed since. */
  readonly sent: boolean;
  /** The row this one was made after and depends on, until that one is settled. */
  readonly follows: string | null;
  /** The venue would not take it: out of the queue, and here until the person has said what becomes of it. */
  readonly refused: NightRefusal | null;
  /** Counts the changes of this row, so that two tabs never write over each other's. */
  readonly version: number;
}

export type NightRow = NightRowBase & (
  | {
    readonly kind: "thing";
    readonly itemId: string;
    /** What it was changed from, or null for a new one. */
    readonly revision: number | null;
    readonly thing: NightThing;
    readonly photos: readonly NightPhotoKept[];
    /** The venue had lost its photographs once, and they were sent again from here. */
    readonly photosAgain: boolean;
  }
  | { readonly kind: "remove"; readonly itemId: string; readonly revision: number; /** What it said, to name it by. */ readonly words: string }
  | { readonly kind: "guest"; readonly leftAt: string | null; readonly was: string | null }
  | { readonly kind: "close" }
  | { readonly kind: "reopen"; /** Null until the close before it, still on this device, has the venue's id. */ readonly closeId: string | null }
);

export type NightRowKind = NightRow["kind"];
export type ThingRow = Extract<NightRow, { readonly kind: "thing" }>;

const KINDS: readonly string[] = ["thing", "remove", "guest", "close", "reopen"] satisfies readonly NightRowKind[];

/** A row of this version of the page, or null: what another version kept is left where it is. */
export function asNightRow(value: unknown): NightRow | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Partial<Record<keyof NightRowBase | "kind", unknown>>;
  const whole = [row.id, row.authorUserId, row.venueId, row.day, row.at, row.order].every((part) => typeof part === "string");
  return whole && typeof row.kind === "string" && KINDS.includes(row.kind) ? value as NightRow : null;
}

/** In the order they were pressed. */
export function inPressOrder(rows: readonly NightRow[]): readonly NightRow[] {
  return [...rows].sort((a, b) => a.order.localeCompare(b.order) || a.id.localeCompare(b.id));
}

let opened: CacheHandle<NightRow> | null = null;

/** The device's store of presses, made on first use. */
export function nightStore(): CacheHandle<NightRow> {
  opened ??= openCache<NightRow>(NIGHT_STORE);
  return opened;
}

/** Everything pressed on any night that is on this device. Rejects when the device cannot say. */
export async function readNightRows(store: CacheHandle<NightRow> = nightStore()): Promise<readonly NightRow[]> {
  return inPressOrder((await store.list()).flatMap(({ stored }) => asNightRow(stored.value) ?? []));
}

/** The presses that are on this page and not on the device. The outbox that holds them says which, once there is one. */
let onThisPage: () => readonly NightRow[] = () => [];

export function tellOfThisPage(rows: () => readonly NightRow[]): void {
  onThisPage = rows;
}

/** What one person pressed on any night and the venue has not taken. */
export interface NightWork {
  /** How many wait to be sent. */
  readonly waiting: number;
  /** How many the venue would not take, and are here until the person has said what becomes of them. */
  readonly refused: number;
}

function workOf(rows: readonly NightRow[], personId: string): NightWork {
  const theirs = rows.filter((row) => isTheirs(row, personId));
  const waiting = theirs.filter((row) => row.refused === null).length;
  return { waiting, refused: theirs.length - waiting };
}

/** What of theirs this device could not keep, waiting or refused: it goes when the page goes. Known without asking the device. */
export function nightWorkOnThisPage(personId: string): NightWork {
  return workOf(onThisPage(), personId);
}

/** Everything of theirs, on the device and on this page. Rejects when the device cannot say. */
export async function nightWorkOf(personId: string, store: CacheHandle<NightRow> = nightStore()): Promise<NightWork & { readonly onlyHere: NightWork }> {
  const kept = await readNightRows(store);
  const rows = [...new Map([...kept, ...onThisPage()].map((row) => [row.id, row] as const)).values()];
  return { ...workOf(rows, personId), onlyHere: nightWorkOnThisPage(personId) };
}

// ---------------------------------------------------------------------------
// How they stand to the night on screen
// ---------------------------------------------------------------------------

/** Presses of one person on one night. */
export interface NightBundle {
  readonly key: string;
  readonly by: KeptWork;
  readonly mine: boolean;
  readonly day: string;
  /** Waiting to be sent. */
  readonly waiting: readonly NightRow[];
  /** Not taken by the venue: their author reads why. */
  readonly refused: readonly NightRow[];
}

export interface NightOnDevice {
  /** This person's own, laid over the night in its account. */
  readonly waiting: NightWaiting;
  /** The same as rows, in the order they go. */
  readonly rows: readonly NightRow[];
  /** What the venue would not take of this person's, this night's first, each with its own day. */
  readonly refused: readonly NightRow[];
  /** A colleague's, for the night on screen: said, and never sent for them. */
  readonly theirs: readonly NightBundle[];
  /** For other nights, whosever: nothing waits in silence because the board has gone on. */
  readonly otherNights: readonly NightBundle[];
  /** Another venue's: how many, and not a word more. */
  readonly elsewhere: number;
}

function bundles(rows: readonly NightRow[], personId: string | null): readonly NightBundle[] {
  const made = new Map<string, NightBundle>();
  for (const row of rows) {
    const key = `${row.venueId}|${row.day}|${row.authorUserId}`;
    const known = made.get(key) ?? { key, by: row, mine: isTheirs(row, personId), day: row.day, waiting: [], refused: [] };
    made.set(key, row.refused === null ? { ...known, waiting: [...known.waiting, row] } : { ...known, refused: [...known.refused, row] });
  }
  return [...made.values()];
}

/** The last thing pressed about each thing, and about the night itself. */
function overlay(rows: readonly NightRow[]): NightWaiting {
  const things = new Map<string, WaitingThing>();
  const takenAway = new Set<string>();
  let lastGuest: NightWaiting["lastGuest"] = null;
  let closedAt: string | null = null;
  let reopenedAt: string | null = null;
  for (const row of rows) {
    if (row.kind === "thing") {
      const first = things.get(row.itemId)?.writtenAt ?? row.at;
      things.set(row.itemId, { ...row.thing, id: row.itemId, photos: row.photos.length, writtenAt: first });
    } else if (row.kind === "remove") {
      things.delete(row.itemId);
      takenAway.add(row.itemId);
    } else if (row.kind === "guest") lastGuest = { leftAt: row.leftAt };
    else if (row.kind === "close") closedAt = row.at;
    else {
      // A close of this device's own that is taken back is no close.
      closedAt = null;
      reopenedAt = row.at;
    }
  }
  return { things: [...things.values()], takenAway: [...takenAway], lastGuest, closedAt, reopenedAt };
}

/** What is on this device beside the night on screen, for the person signed in, who may read this venue's nights. */
export function nightOnDevice(rows: readonly NightRow[], shown: { readonly venueId: string; readonly day: string }, personId: string | null): NightOnDevice {
  const mine: NightRow[] = [];
  const theirs: NightRow[] = [];
  let elsewhere = 0;
  for (const row of rows) {
    const whose = whoseWork(row, personId, row.venueId === shown.venueId);
    if (whose === "mine") mine.push(row);
    else if (whose === "elsewhere") elsewhere += 1;
    else theirs.push(row);
  }
  const here = (row: NightRow): boolean => row.venueId === shown.venueId && row.day === shown.day;
  const waitingHere = mine.filter((row) => row.refused === null && here(row));
  const refused = mine.filter((row) => row.refused !== null);
  return {
    waiting: overlay(waitingHere),
    rows: waitingHere,
    refused: [...refused.filter(here), ...refused.filter((row) => !here(row))],
    theirs: bundles(theirs.filter(here), personId),
    otherNights: bundles([...mine.filter((row) => row.refused === null), ...theirs].filter((row) => !here(row)), personId),
    elsewhere,
  };
}

// ---------------------------------------------------------------------------
// In words
// ---------------------------------------------------------------------------

/** "the night of Sat 14 Nov". */
export function nightName(day: string): string {
  return `the night of ${new Intl.DateTimeFormat("en-GB", { timeZone: "UTC", weekday: "short", day: "numeric", month: "short" }).format(Date.parse(`${day}T12:00:00.000Z`)).replace(",", "")}`;
}

/** What some rows hold, "2 things, when the last guest left and the close", and how many that is: two presses about one thing are one. */
function held(rows: readonly NightRow[]): { readonly words: string; readonly count: number } {
  const about = (kind: NightRowKind): number => new Set(rows.flatMap((row) => (row.kind === kind ? ["itemId" in row ? row.itemId : kind] : []))).size;
  const things = about("thing");
  const removed = about("remove");
  const parts = [
    things === 0 ? null : `${String(things)} thing${things === 1 ? "" : "s"}`,
    removed === 0 ? null : `${String(removed)} thing${removed === 1 ? "" : "s"} taken away`,
    about("guest") === 0 ? null : "when the last guest left",
    about("close") === 0 ? null : "the close",
    about("reopen") === 0 ? null : "the night opened again",
  ].filter((part) => part !== null);
  const last = parts[parts.length - 1] ?? "";
  return {
    words: parts.length < 2 ? last : `${parts.slice(0, -1).join(", ")} and ${last}`,
    count: things + removed + about("guest") + about("close") + about("reopen"),
  };
}

/** When the last of them was pressed: what a colleague is told of when. */
function lastPressed(rows: readonly NightRow[]): string {
  return rows.reduce((last, row) => (row.at > last ? row.at : last), "");
}

/**
 * What a bundle's line says: whose it is, what it holds, which night's, and when it goes. `why` is what holds one's own
 * up, where that is known and is not the connection.
 */
export function bundleWords(bundle: NightBundle, nowMs: number, timeZone: string, why?: string): string {
  const { by, mine, day, waiting, refused } = bundle;
  const said: string[] = [];
  if (waiting.length > 0) {
    const { words, count } = held(waiting);
    said.push(mine
      ? `What you pressed for ${nightName(day)} waits on this device: ${words}. ${why ?? `${count === 1 ? "It is" : "They are"} sent when the connection allows.`}`
      : `${keptBy(by)} saved ${words} for ${nightName(day)} on this device ${doneWhen(lastPressed(waiting), nowMs, timeZone)}. ${sentWhen(by, count)}`);
  }
  if (refused.length > 0 && !mine) {
    const { words, count } = held(refused);
    said.push(`${keptBy(by)} saved ${words} for ${nightName(day)} on this device ${doneWhen(lastPressed(refused), nowMs, timeZone)}, and the venue did not take ${count === 1 ? "it" : "them"}. They read why when they sign in here.`);
  }
  return said.join(" ");
}
