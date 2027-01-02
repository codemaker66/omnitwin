import { nightItemTakesPhotos, type Night } from "@omnitwin/types";
import { ApiError } from "../api/client.js";
import {
  closeNight, getNight, NIGHT_PHOTO_NOT_STORED, removeNightItem, reopenNight, setNightLastGuest, uploadNightPhoto, writeNightItem,
} from "../api/night-close.js";
import { useAuthStore } from "../stores/auth-store.js";
import { correctedNowMs } from "./clock-offset.js";
import { answeredWithin, DEVICE_WAIT_BEFORE_SENDING_MS, type DeviceAnswer } from "./device-answer.js";
import { deviceStamp } from "./event-day-kept.js";
import type { CacheHandle } from "./idb-cache.js";
import { isOldEnoughToRemove, isTheirs, NOT_REMOVED, personHere, signedAs } from "./kept-work.js";
import {
  nightStore, PHOTO_NOT_TAKEN, PHOTO_UNREADABLE, tellOfThisPage,
  type NightPhotoKept, type NightRefusal, type NightRow, type NightRowBase, type NightThing, type ThingRow,
} from "./night-kept.js";
import { createNightShelf, type NightDevice } from "./night-shelf.js";
import { newOperationId } from "./operation-id.js";

// ---------------------------------------------------------------------------
// night-outbox: everything pressed about a night, kept first and sent in order
//
//   - A press is on this device before it is sent, and says which night it is
//     of: the one its caller names, whatever the board shows by the time it goes.
//   - One night's presses go in the order they were made, one at a time. A
//     close goes only after everything pressed before it.
//   - They go only while the person who made them is the one signed in.
//   - A press whose answer was lost is sent again as it was: the venue knows it
//     by its id. What is pressed about the same thing after that is a press of
//     its own, behind it. Until a press has been on its way once, a later one
//     about the same thing simply changes it.
//   - What the venue refuses leaves the queue and stays here, whole, until the
//     person has said what becomes of it. Nothing is dropped without a press.
//
// A page drives it by calling it and reading `state()`. It needs to know
// nothing of the device's storage, of the other tabs or of the order.
// ---------------------------------------------------------------------------

export interface NightRef {
  readonly venueId: string;
  readonly day: string;
}

/** What `holds` knows a night by. */
export function nightKey({ venueId, day }: NightRef): string {
  return `${venueId}|${day}`;
}

/** Why a night's presses wait now, as the last try left it. */
export type NightHold =
  /** No connection, or no answer in time. */
  | "no-answer"
  | "signed-out"
  /** Whoever is signed in may not write on this venue's nights. */
  | "not-allowed"
  | "too-many"
  /** The venue's system answered, and not with a yes or a no. */
  | "venue"
  /** A photograph could not be put away: the words wait with it. */
  | "photograph";

export interface NightOutboxState {
  /** Everything on this device about any night, whoever's: `nightOnDevice` sorts it for the page. */
  readonly rows: readonly NightRow[];
  /** The row on its way now, by its id. */
  readonly sending: string | null;
  /** Why the presses of a night wait, by `nightKey`. A night that is not here has none, or has not been tried yet. */
  readonly holds: ReadonlyMap<string, NightHold>;
  readonly device: NightDevice;
  /** Rows that go when this page goes, by their ids. */
  readonly onlyHere: ReadonlySet<string>;
}

/** What became of a press: taken, or why not, in words. */
export type NightPressed = { readonly ok: true } | { readonly ok: false; readonly words: string };

export interface NightOutbox {
  readonly state: () => NightOutboxState;
  /** Hears every change of `state()`. Returns how to stop. */
  readonly subscribe: (listener: () => void) => () => void;
  /** Hears each night the venue answered a press with. Null: something was settled or refused without one, so the night is to be read again. */
  readonly onNight: (listener: (ref: NightRef, night: Night | null) => void) => () => void;
  /** Sends what waits now, and again whenever there is reason to. Called by whatever is on screen for as long as it is; returns how to stop. */
  readonly watch: () => () => void;
  /** Tries now. Resolves when nothing more can be sent for the moment. */
  readonly send: () => Promise<void>;

  /**
   * Writes one thing, or changes it. `itemId` is made when the form opens
   * (`newOperationId`), so pressed twice it is one thing. `from` is the
   * revision of the venue's own version that the form was opened on, and null
   * where it was opened on nothing, or on one that waits here.
   */
  readonly write: (night: NightRef, thing: NightThing & { readonly itemId: string; readonly from: number | null; readonly photos: readonly NightPhotoKept[] }) => Promise<NightPressed>;
  /** Takes one away. `from` as for `write`; `words` name it for as long as it waits. */
  readonly takeAway: (night: NightRef, thing: { readonly itemId: string; readonly from: number | null; readonly words: string }) => Promise<NightPressed>;
  /** When the last guest left, or null to take it back. `shown` is what the page showed when the form was opened: what waits here, or else the venue's. */
  readonly lastGuest: (night: NightRef, leftAt: string | null, shown: string | null) => Promise<NightPressed>;
  readonly close: (night: NightRef) => Promise<NightPressed>;
  /** Opens it again: the venue's close by its id, or null for one that waits here. */
  readonly reopen: (night: NightRef, closeId: string | null) => Promise<NightPressed>;

  /**
   * Sends a refused press again, with what the person has changed or chosen
   * since. It keeps its night and its moment. A thing that went back into the
   * queue meanwhile, or has landed, is changed by it as by any other press.
   */
  readonly again: (rowId: string, changes?: NightChanges) => Promise<NightPressed>;
  /** Sends a refused thing as a new one, with the photographs that are on this device. */
  readonly asNew: (rowId: string) => Promise<NightPressed>;
  /** Sends a thing without the photographs that are on this device: refused for them, or held up by one. */
  readonly withoutPhotographs: (rowId: string) => Promise<NightPressed>;
  /** Takes off this device what was refused, or another person's press once it is old enough for that. */
  readonly remove: (rowId: string) => Promise<NightPressed>;
}

export interface NightChanges {
  readonly thing?: NightThing;
  readonly photos?: readonly NightPhotoKept[];
  /** The venue's version that the person has read and puts theirs in place of. */
  readonly revision?: number;
  /** When the last guest left as the venue has it, which the person has read. */
  readonly was?: string | null;
}

/** What it asks of the venue. */
export interface NightSender {
  readonly writeItem: typeof writeNightItem;
  readonly removeItem: typeof removeNightItem;
  readonly lastGuest: typeof setNightLastGuest;
  readonly close: typeof closeNight;
  readonly reopen: typeof reopenNight;
  readonly read: typeof getNight;
  readonly uploadPhoto: typeof uploadNightPhoto;
}

export interface NightOutboxParts {
  readonly store: CacheHandle<NightRow>;
  readonly sender: NightSender;
  /** Runs work while no other tab runs the same. */
  readonly alone: (work: () => Promise<void>) => Promise<void>;
  /** A request without an answer for this long is given up. It may have arrived: it is sent again as it was. */
  readonly answerWithinMs: number;
  /** A photograph that has not moved for this long is given up for now. */
  readonly photoStallsMs: number;
}

const VENUE: NightSender = {
  writeItem: writeNightItem, removeItem: removeNightItem, lastGuest: setNightLastGuest, close: closeNight,
  reopen: reopenNight, read: getNight, uploadPhoto: uploadNightPhoto,
};

export const NOBODY_SIGNED_IN = "Nobody is signed in here now, so this was not kept. Sign in, then press it again.";
const DONE: NightPressed = { ok: true };
const GONE: NightPressed = { ok: false, words: "This is not on this device any more. Read the night again." };
/** How often a press looks again at a row that another tab has just changed. */
const LOOKS = 4;

const ANSWER_WITHIN_MS = 30_000;
const PHOTO_STALLS_MS = 30_000;
/** How often what waits is tried again while the page is open. */
export const NIGHT_RETRY_MS = 30_000;
/** How long a tab waits for another that is sending. After it, both may send: the venue takes each press once. */
const OTHER_TAB_MS = 10_000;

/** A photograph just chosen, as a thing keeps it. */
export function newNightPhoto(picture: Blob): NightPhotoKept {
  return { id: newOperationId(), picture, fileId: null };
}

/** The photographs the venue has of a thing, as a changed one keeps them. */
export function venuePhotos(photos: readonly { readonly id: string }[]): readonly NightPhotoKept[] {
  return photos.map(({ id }) => ({ id, picture: null, fileId: id }));
}

// ---------------------------------------------------------------------------
// What an answer means
// ---------------------------------------------------------------------------

/** What came of one try. */
type Outcome =
  /** The venue has it, or it is out of the queue. */
  | { readonly kind: "on" }
  | { readonly kind: "held"; readonly why: NightHold };

const ON: Outcome = { kind: "on" };

function held(why: NightHold): Outcome {
  return { kind: "held", why };
}

/** Holds that stand in every night's way. The others are about one night, and the rest go on. */
const STOPS_ALL: ReadonlySet<NightHold> = new Set<NightHold>(["no-answer", "signed-out", "too-many"]);

/**
 * What a failure says of the press: a refusal, which is final for it as it
 * is, or only that it waits. A plain "not allowed" is about the person and
 * their sign-in; the night's own refusals say so by their code.
 */
function readFailure(failure: unknown): NightHold | { readonly code: string; readonly message: string } {
  if (!(failure instanceof ApiError)) return "venue";
  const { status, code, message } = failure;
  if (status === 0 || status === 408) return "no-answer";
  if (status === 401) return "signed-out";
  if (status === 429) return "too-many";
  if (status >= 400 && status < 500 && code.startsWith("NIGHT_")) return { code, message };
  if (status === 403) return "not-allowed";
  return status === 400 || status === 409 ? { code, message } : "venue";
}

function sameMoment(a: string | null, b: string | null): boolean {
  return a === null || b === null ? a === b : Date.parse(a) === Date.parse(b);
}

function sameContent(a: NightThing, b: NightThing): boolean {
  return a.kind === b.kind && a.words === b.words && a.quantity === b.quantity && a.bookingId === b.bookingId && a.spaceId === b.spaceId;
}

function sameThing(row: ThingRow, thing: NightThing, photos: readonly NightPhotoKept[]): boolean {
  return sameContent(row.thing, thing) && row.photos.length === photos.length && row.photos.every((photo, index) => photo.id === photos[index]?.id);
}

/** What a row says of itself whatever its kind is, for one that takes its place or follows it. */
function baseOf({ id, authorUserId, authorName, venueId, day, at, order, version }: NightRow): NightRowBase {
  return { id, authorUserId, ...(authorName === undefined ? {} : { authorName }), venueId, day, at, order, sent: false, follows: null, refused: null, version };
}

/** Waits for a photograph for as long as it moves. */
function whileMoving<T>(ask: (moved: () => void) => Promise<T>, stallsMs: number): Promise<DeviceAnswer<T>> {
  return new Promise((resolve, reject) => {
    let ended = false;
    let limit: ReturnType<typeof setTimeout> | undefined;
    const end = (): void => { ended = true; clearTimeout(limit); };
    const moved = (): void => {
      if (ended) return;
      clearTimeout(limit);
      limit = setTimeout(() => { end(); resolve({ answered: false }); }, stallsMs);
    };
    moved();
    ask(moved).then(
      (value) => { end(); resolve({ answered: true, value }); },
      (failure: unknown) => { end(); reject(failure instanceof Error ? failure : new Error("The photograph could not be sent.")); },
    );
  });
}

/** One tab at a time, by the browser's own lock where it has one. The wait for it is bounded: a tab that hangs on to it holds nobody up. */
async function oneTabAtATime(work: () => Promise<void>): Promise<void> {
  // Typed as always present, but an older browser has none.
  const locks = typeof navigator === "undefined" ? undefined : (navigator.locks as LockManager | null | undefined);
  if (locks === undefined || locks === null) return work();
  const waiting = new AbortController();
  const bound = setTimeout(() => { waiting.abort(); }, OTHER_TAB_MS);
  const lock: { begun: Promise<void> | null } = { begun: null };
  try {
    await locks.request("venviewer-night", { signal: waiting.signal }, () => {
      clearTimeout(bound);
      lock.begun = work();
      return lock.begun;
    });
  } catch {
    // Not granted, or the browser dropped it: the work is done without it.
    await (lock.begun ?? work());
  } finally {
    clearTimeout(bound);
  }
}

// ---------------------------------------------------------------------------
// The outbox
// ---------------------------------------------------------------------------

export function createNightOutbox(parts: Partial<NightOutboxParts> = {}): NightOutbox {
  const { store = nightStore(), sender = VENUE, alone = oneTabAtATime, answerWithinMs = ANSWER_WITHIN_MS, photoStallsMs = PHOTO_STALLS_MS } = parts;
  const listeners = new Set<() => void>();
  const nightListeners = new Set<(ref: NightRef, night: Night | null) => void>();
  const holds = new Map<string, NightHold>();
  let sending: string | null = null;
  let otherTabs: BroadcastChannel | null = null;
  /**
   * The revision each thing has once what waited here of it has landed, from
   * this tab or another: a form that was opened on it while it waited changes
   * that one, and no later one that nobody has read.
   */
  const lands = new Map<string, number>();
  /** The thing that each press from here which landed was about: a form that corrects one can still be open. */
  const landed = new Map<string, NightRef & { readonly itemId: string }>();
  /** The close that stood when this page last sent one or opened one again, by its night. */
  const closes = new Map<string, string | null>();
  /** The venue's id for each photograph put away from here, for a form that still knows it by this device's own. */
  const files = new Map<string, string>();

  const shelf = createNightShelf(store, (here) => {
    publish();
    if (here) otherTabs?.postMessage("changed");
  });
  let state: NightOutboxState = stateNow();

  function stateNow(): NightOutboxState {
    const rows = shelf.rows();
    const waits = new Set(rows.filter(isWaiting).map(nightKey));
    return {
      rows, sending, device: shelf.device(), onlyHere: shelf.onlyHere(),
      holds: new Map([...holds].filter(([key]) => waits.has(key))),
    };
  }

  function publish(): void {
    state = stateNow();
    for (const row of state.rows) if (row.kind === "thing" && isWaiting(row)) lands.set(row.itemId, (row.revision ?? 0) + 1);
    for (const listener of [...listeners]) listener();
  }

  function tell(ref: NightRef, night: Night | null): void {
    for (const listener of [...nightListeners]) listener({ venueId: ref.venueId, day: ref.day }, night);
  }

  /** Waits to be sent, by the person signed in. */
  function isWaiting(row: NightRow): boolean {
    return row.refused === null && isTheirs(row);
  }

  /** Presses and what comes of an answer, one after the other: neither ever sees the other half done. */
  let turn: Promise<unknown> = Promise.resolve();
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const mine = turn.then(work);
    turn = mine.catch(() => undefined);
    return mine;
  }

  // -- Pressing ---------------------------------------------------------------

  const nowIso = (): string => new Date(correctedNowMs()).toISOString();

  /** What a new row starts from, or null where nobody is signed in. */
  function newRow(night: NightRef): NightRowBase | null {
    const author = signedAs(night.venueId);
    if (author === null) return null;
    return {
      ...author, id: newOperationId(), venueId: night.venueId, day: night.day, at: nowIso(), order: deviceStamp(),
      sent: false, follows: null, refused: null, version: 0,
    };
  }

  /** One press: in its turn, kept, and then sent when it can be. */
  function press(night: NightRef, make: (base: NightRowBase) => Promise<NightPressed>): Promise<NightPressed> {
    // Whose it is and when are from the moment of the press, however long the presses before it take.
    const base = newRow(night);
    if (base === null) return Promise.resolve({ ok: false, words: NOBODY_SIGNED_IN });
    return inTurn(async () => {
      // What another tab has sent or changed since this one last looked decides what this press is.
      await answeredWithin(shelf.read(), DEVICE_WAIT_BEFORE_SENDING_MS);
      return make(base);
    }).then((pressed) => {
      void send();
      return pressed;
    });
  }

  /** The presser's own rows on that night, in the order pressed. */
  function own(base: NightRowBase): readonly NightRow[] {
    return shelf.rows().filter((row) => row.authorUserId === base.authorUserId && nightKey(row) === nightKey(base));
  }

  function last<T extends NightRow>(rows: readonly T[], refused: boolean): T | undefined {
    return rows.filter((row) => (row.refused !== null) === refused).at(-1);
  }

  /** Takes off a press that was never sent. Null where another tab has just changed it, sent it or taken it off: it is to be looked at again. */
  async function withdraw(row: NightRow): Promise<NightPressed | null> {
    const done = await shelf.discard(row);
    if (done === "off") return DONE;
    return done === "still-there" && shelf.row(row.id)?.version === row.version ? { ok: false, words: NOT_REMOVED } : null;
  }

  /** Adds a press; one of the same kind that was refused before it is answered by it. */
  async function instead(row: NightRow, refused: NightRow | undefined): Promise<NightPressed> {
    await shelf.add(row);
    if (refused !== undefined) await shelf.settle(refused.id);
    return DONE;
  }

  const about = (itemId: string) => (row: NightRow): row is Extract<NightRow, { readonly itemId: string }> =>
    (row.kind === "thing" || row.kind === "remove") && row.itemId === itemId;

  const write: NightOutbox["write"] = (night, { itemId, from, photos: given, ...said }) => press(night, async (base) => {
    const thing: NightThing = { kind: said.kind, words: said.words.trim(), quantity: said.quantity, bookingId: said.bookingId, spaceId: said.spaceId };
    const photos = nightItemTakesPhotos(thing.kind) ? withFiles(given, files) : [];
    for (let look = 0; look < LOOKS; look += 1) {
      const known = own(base).filter(about(itemId));
      const waiting = last(known, false);
      if (waiting === undefined) break;
      // Taken away here since the form was opened: it is not brought back by it.
      if (waiting.kind === "remove") return { ok: false, words: "You have taken this away on this device. Write it as a new one if it should stay." };
      if (sameThing(waiting, thing, photos)) return DONE;
      if (waiting.sent) {
        await shelf.add({ ...base, kind: "thing", itemId, revision: (waiting.revision ?? 0) + 1, follows: waiting.id, thing, photos: withFiles(photos, filesOf(waiting)), photosAgain: false });
        return DONE;
      }
      const now = await shelf.change(waiting.id, (row) => (row.kind !== "thing" || row.sent ? row : { ...row, thing, photos: withFiles(photos, filesOf(row)), photosAgain: false }));
      if (now !== null && !now.sent) return DONE;
    }
    const refused = from === null ? last(own(base).filter(about(itemId)), true) : undefined;
    const revision = from ?? (refused === undefined ? lands.get(itemId) ?? null : versionAfter(refused));
    return instead({ ...base, kind: "thing", itemId, revision, thing, photos, photosAgain: false }, refused);
  });

  const takeAway: NightOutbox["takeAway"] = (night, { itemId, from, words }) => press(night, async (base) => {
    const refusedOne = (): Extract<NightRow, { readonly itemId: string }> | undefined => (from === null ? last(own(base).filter(about(itemId)), true) : undefined);
    for (let look = 0; look < LOOKS; look += 1) {
      const refused = refusedOne();
      // A new thing that was refused goes from here as one that was never sent, but where the venue has it.
      const waiting = last(own(base).filter(about(itemId)), false) ?? (refused !== undefined && versionAfter(refused) === null ? refused : undefined);
      if (waiting === undefined) break;
      if (waiting.kind === "remove") return DONE;
      if (waiting.sent) {
        await shelf.add({ ...base, kind: "remove", itemId, revision: (waiting.revision ?? 0) + 1, follows: waiting.id, words });
        return DONE;
      }
      const { revision } = waiting;
      if (revision === null) {
        // The venue has never heard of it: it goes from here, and that is all.
        const gone = await withdraw(waiting);
        if (gone === null) continue;
        lands.delete(itemId);
        return gone;
      }
      const now = await shelf.change(waiting.id, (row) => (row.kind !== "thing" || row.sent ? row
        : { ...baseOf(row), at: base.at, follows: row.follows, kind: "remove", itemId, revision, words }));
      if (now !== null && !now.sent) return DONE;
    }
    const refused = refusedOne();
    const revision = from ?? refused?.revision ?? lands.get(itemId) ?? 1;
    return instead({ ...base, kind: "remove", itemId, revision, words }, refused);
  });

  const lastGuest: NightOutbox["lastGuest"] = (night, leftAt, shown) => press(night, async (base) => {
    const guests = (): readonly Extract<NightRow, { readonly kind: "guest" }>[] => own(base).flatMap((row) => (row.kind === "guest" ? [row] : []));
    for (let look = 0; look < LOOKS; look += 1) {
      const waiting = last(guests(), false);
      if (waiting === undefined) break;
      if (sameMoment(waiting.leftAt, leftAt)) return DONE;
      if (waiting.sent) {
        await shelf.add({ ...base, kind: "guest", leftAt, was: waiting.leftAt, follows: waiting.id });
        return DONE;
      }
      if (leftAt === null && waiting.was === null) {
        // No time before and none now: there is nothing to send. Of any other the venue says whether it still stands.
        const gone = await withdraw(waiting);
        if (gone === null) continue;
        return gone;
      }
      const now = await shelf.change(waiting.id, (row) => (row.kind !== "guest" || row.sent ? row : { ...row, leftAt, at: base.at }));
      if (now !== null && !now.sent) return DONE;
    }
    const refused = last(guests(), true);
    const was = refused !== undefined && sameMoment(refused.leftAt, shown) ? refused.was : shown;
    if (leftAt === null && was === null) return refused === undefined ? DONE : await withdraw(refused) ?? DONE;
    return instead({ ...base, kind: "guest", leftAt, was }, refused);
  });

  const marks = (base: NightRowBase): readonly NightRow[] => own(base).filter((row) => row.kind === "close" || row.kind === "reopen");

  const close: NightOutbox["close"] = (night) => press(night, async (base) => {
    // Pressed twice, it is closed once, at the first press.
    if (last(marks(base), false)?.kind === "close") return DONE;
    return instead({ ...base, kind: "close" }, last(marks(base).filter((row) => row.kind === "close"), true));
  });

  const reopen: NightOutbox["reopen"] = (night, closeId) => press(night, async (base) => {
    const refused = last(marks(base).filter((row) => row.kind === "reopen"), true);
    for (let look = 0; look < LOOKS; look += 1) {
      const waiting = last(marks(base), false);
      if (waiting === undefined) break;
      if (waiting.kind === "reopen") return DONE;
      if (waiting.sent) return instead({ ...base, kind: "reopen", closeId, follows: closeId === null ? waiting.id : null }, refused);
      const gone = await withdraw(waiting);
      // It was closed nowhere but here, unless the page showed the venue's own close: then that is the one to open.
      if (gone !== null && (!gone.ok || closeId === null)) return gone;
    }
    return instead({ ...base, kind: "reopen", closeId: closeId ?? closes.get(nightKey(night)) ?? null }, refused);
  });

  // -- What was refused ---------------------------------------------------------

  /** Puts a row of the person's own back in the queue, at its own place, as `next` makes it. */
  function backInQueue(rowId: string, next: (row: NightRow) => NightRow): Promise<NightPressed> {
    return inTurn(async () => {
      const now = nowIso();
      const known = shelf.row(rowId);
      if (known === null || !isTheirs(known)) return GONE;
      const row = await shelf.change(rowId, (stands) => {
        const made = next(stands);
        // Its moment stays the person's. A clock that ran ahead is put right by the time it is sent again.
        return made === stands ? stands : { ...made, at: made.at > now ? now : made.at, refused: null, sent: false };
      });
      return row === null ? GONE : DONE;
    }).then((pressed) => {
      void send();
      return pressed;
    });
  }

  /** A refused press with what the person has changed or chosen since. */
  function corrected(row: NightRow, changes: NightChanges): NightRow {
    if (row.kind === "guest") return { ...row, was: changes.was === undefined ? row.was : changes.was };
    if (row.kind === "remove") return { ...row, revision: changes.revision ?? row.revision };
    if (row.kind !== "thing") return { ...row };
    const thing = changes.thing === undefined ? row.thing : { ...changes.thing, words: changes.thing.words.trim() };
    return {
      ...row, thing, revision: changes.revision ?? row.revision, photosAgain: false,
      photos: nightItemTakesPhotos(thing.kind) ? withFiles(changes.photos ?? row.photos, filesOf(row)) : [],
    };
  }

  const again: NightOutbox["again"] = async (rowId, changes = {}) => {
    const row = shelf.row(rowId);
    // The venue says by now what they said: there is nothing to send.
    if (row?.kind === "guest" && changes.was !== undefined && sameMoment(row.leftAt, changes.was)) return remove(rowId);
    // Sent again by another press meanwhile, it is not refused any more: what is corrected then is a change like any other.
    const going: { thing: (NightRef & { readonly itemId: string }) | null } = { thing: landed.get(rowId) ?? null };
    const pressed = await backInQueue(rowId, (stands) => {
      if (stands.refused !== null) return corrected(stands, changes);
      if (stands.kind === "thing") going.thing = stands;
      return stands;
    });
    if (going.thing === null || changes.thing === undefined || changes.photos === undefined) return pressed;
    return write(going.thing, { ...changes.thing, itemId: going.thing.itemId, from: null, photos: changes.photos });
  };

  const asNew: NightOutbox["asNew"] = (rowId) => backInQueue(rowId, (row) => (row.kind !== "thing" || row.refused === null ? row
    // The venue lets go of the photographs of a thing that is taken away: only those on this device can go with it.
    : { ...row, itemId: newOperationId(), revision: null, photos: row.photos.filter((photo) => photo.picture !== null), photosAgain: false }));

  const withoutPhotographs: NightOutbox["withoutPhotographs"] = (rowId) => backInQueue(rowId, (row) => (row.kind !== "thing" || (row.sent && row.refused === null) ? row
    : { ...row, photos: row.photos.filter((photo) => photo.picture === null) }));

  const remove: NightOutbox["remove"] = (rowId) => inTurn(async () => {
    const row = shelf.row(rowId);
    if (row === null) return DONE;
    const may = isTheirs(row) ? row.refused !== null : personHere() !== null && isOldEnoughToRemove(row.at, correctedNowMs());
    return may && await shelf.discard(row) !== "still-there" ? DONE : { ok: false, words: NOT_REMOVED };
  });

  // -- Sending ------------------------------------------------------------------

  /**
   * Asks for an answer in time. One that comes later is not heard; the press is
   * then sent again as it was. The wait ends here by itself: a request that
   * still waits for the sign-in has not set out, and stopping it ends nothing.
   */
  async function inTime(ask: (signal: AbortSignal) => Promise<Night>): Promise<Night> {
    const limit = new AbortController();
    const asked = ask(limit.signal);
    const answer = await answeredWithin(asked, answerWithinMs);
    if (answer.answered) return answer.value;
    asked.catch(() => undefined);
    limit.abort();
    throw new ApiError(0, "No answer came in time.", "NETWORK_ERROR");
  }

  function ask(row: NightRow, signal: AbortSignal): Promise<Night> {
    const { venueId, day, at } = row;
    switch (row.kind) {
      case "thing": return sender.writeItem(venueId, day, row.itemId, {
        ...row.thing, photoIds: row.photos.flatMap((photo) => photo.fileId ?? []), writtenAt: at, revision: row.revision,
      }, signal);
      case "remove": return sender.removeItem(venueId, day, row.itemId, { revision: row.revision, removedAt: at }, signal);
      case "guest": return sender.lastGuest(venueId, day, { leftAt: row.leftAt, was: row.was, writtenAt: at }, signal);
      case "close": return sender.close(venueId, day, { key: row.id, closedAt: at }, signal);
      case "reopen": return row.closeId === null
        ? Promise.reject(new Error("A close is opened again by its own id."))
        : sender.reopen(venueId, day, { closeId: row.closeId, reopenedAt: at }, signal);
    }
  }

  /** The row that takes a press's place when what it was made after is settled, or null where nothing is left to send. */
  function standing(row: NightRow, before: NightRow, night: Night | null): NightRow | null {
    const free = { ...row, follows: null };
    if (night === null) {
      // The one before was refused: this one stands where that one stood, and gets the venue's own answer.
      if (row.kind === "guest" && before.kind === "guest" && !anotherStands(before)) return sameMoment(row.leftAt, before.was) ? null : { ...row, follows: null, was: before.was };
      if ((row.kind === "thing" || row.kind === "remove") && before.kind === "thing") {
        const revision = versionAfter(before);
        if (row.kind === "thing") return { ...row, follows: null, revision };
        // Of a new thing that never got there nothing is left to take away.
        return revision === null ? null : { ...row, follows: null, revision };
      }
      return row.kind === "reopen" ? null : free;
    }
    if ((row.kind === "thing" || row.kind === "remove") && before.kind === "thing") return { ...row, follows: null, revision: revisionAfter(before, night) };
    if (row.kind === "reopen") return night.close === null ? null : { ...row, follows: null, closeId: night.close.id };
    return free;
  }

  /** Settles what depends on a row before it goes. Resolves whether something took its place. */
  async function passOn(before: NightRow, night: Night | null): Promise<boolean> {
    await shelf.read();
    const followers = shelf.rows().filter((row) => row.follows === before.id);
    for (const row of followers) {
      if (standing(row, before, night) === null) await shelf.settle(row.id);
      else await shelf.change(row.id, (stands) => standing(stands, before, night) ?? stands);
    }
    return followers.length > 0;
  }

  /** What a thing's revision comes to with what still waits of it here. */
  function waitingRevision(itemId: string): number {
    return shelf.rows().reduce((most, row) => (row.kind === "thing" && row.itemId === itemId && isWaiting(row) ? Math.max(most, (row.revision ?? 0) + 1) : most), 0);
  }

  async function taken(row: NightRow, night: Night | null): Promise<void> {
    await inTurn(async () => {
      if (night !== null) {
        if (row.kind === "close" || row.kind === "reopen") closes.set(nightKey(row), night.close?.id ?? null);
        await passOn(row, night);
        // The night with the press in it comes first. The other way round the page steps back until the device has let go of the press.
        tell(row, night);
      }
      await shelf.settle(row.id);
      if (night !== null && row.kind === "thing") {
        lands.set(row.itemId, Math.max(revisionAfter(row, night), waitingRevision(row.itemId)));
        landed.set(row.id, { venueId: row.venueId, day: row.day, itemId: row.itemId });
      }
    });
    if (night === null) tell(row, null);
  }

  /** The venue will not take it as it is: it leaves the queue, and stays for the person to read. */
  async function refuse(row: NightRow, answer: { readonly code: string; readonly message: string }): Promise<void> {
    const refused: NightRefusal = { ...answer, at: nowIso() };
    await inTurn(async () => {
      // What was pressed about the same thing since says more than this row does, and is answered for itself.
      if (await passOn({ ...row, refused }, null)) await shelf.settle(row.id);
      else await shelf.change(row.id, (stands) => ({ ...stands, sent: false, follows: null, refused }));
    });
    tell(row, null);
  }

  /** Puts one photograph away. Resolves null once its id is with the row. */
  async function putAway(row: ThingRow, photo: NightPhotoKept): Promise<Outcome | null> {
    const { picture } = photo;
    // A browser can keep a picture's name and lose the picture. Asked for here, that is told from a dead line.
    const read = picture === null ? null : await answeredWithin(picture.arrayBuffer().then((bytes) => bytes.byteLength === picture.size, () => false), photoStallsMs);
    // Nothing is known of one that the device does not hand over: it is asked for again.
    if (read !== null && !read.answered) return held("photograph");
    if (picture === null || read === null || !read.value) {
      await refuse(row, { code: PHOTO_UNREADABLE, message: "This device can no longer read one of the photographs." });
      return ON;
    }
    const keepId = (fileId: string): Promise<NightRow | null> => inTurn(() => {
      files.set(photo.id, fileId);
      return shelf.change(row.id, (stands) => (stands.kind === "thing" ? withFile(stands, photo.id, fileId) : stands));
    });
    const upload: { asked: Promise<string> | null } = { asked: null };
    try {
      const answer = await whileMoving((moved) => {
        upload.asked = sender.uploadPhoto(row.venueId, picture, moved);
        return upload.asked;
      }, photoStallsMs);
      if (answer.answered) return await keepId(answer.value) === null ? ON : null;
      // It may still arrive: then it need not be sent again.
      void upload.asked?.then(keepId, () => undefined);
      return held("photograph");
    } catch (failure) {
      // The store that holds the pictures answers for itself, not for the sign-in or the connection to the venue.
      if (failure instanceof ApiError && failure.code === NIGHT_PHOTO_NOT_STORED) return held("photograph");
      const meant = readFailure(failure);
      if (typeof meant === "string") return held(meant === "venue" ? "photograph" : meant);
      await refuse(row, { code: PHOTO_NOT_TAKEN, message: meant.message });
      return ON;
    }
  }

  /** The close a reopening is of, where it was pressed before this device knew the venue's id for it. */
  async function whichClose(row: Extract<NightRow, { readonly kind: "reopen" }>): Promise<NightRow | null> {
    const night = await inTime((signal) => sender.read(row.venueId, row.day, signal));
    const closeId = night.close?.id ?? null;
    if (closeId === null) {
      // It stands open already.
      await taken(row, night);
      return null;
    }
    return inTurn(() => shelf.change(row.id, (stands) => (stands.kind === "reopen" ? { ...stands, closeId, follows: null } : stands)));
  }

  /** One try at the first row of a night. */
  async function trySending(first: NightRow): Promise<Outcome> {
    let row = first;
    try {
      while (row.kind === "thing" && !row.sent) {
        const photo = row.photos.find(({ fileId }) => fileId === null);
        if (photo === undefined) break;
        const outcome = await putAway(row, photo);
        if (outcome !== null) return outcome;
        const now: NightRow | null = shelf.row(row.id);
        // Another person signed in meanwhile, or the row went: the next look at the queue sees it as it is.
        if (now === null || !isWaiting(now)) return ON;
        row = now;
      }
      if (row.kind === "reopen" && row.closeId === null) {
        const known = await whichClose(row);
        if (known === null) return ON;
        row = known;
      }
      // From here on nobody changes it, for the venue may have it. One that got a photograph in this moment waits for that first.
      const marked = await inTurn(() => shelf.change(row.id, (stands) => (stands.sent || !isReady(stands) ? stands : { ...stands, sent: true })));
      if (marked === null) return shelf.row(row.id) === null ? ON : held("venue");
      if (!marked.sent || !isWaiting(marked)) return ON;
      row = marked;
    } catch (failure) {
      const meant = readFailure(failure);
      return held(typeof meant === "string" ? meant : "venue");
    }
    try {
      const sent = row;
      const night = await inTime((signal) => ask(sent, signal));
      await taken(sent, night);
      return ON;
    } catch (failure) {
      const meant = readFailure(failure);
      // An answer given to somebody else's sign-in says nothing of this person's press.
      if (!isTheirs(row)) return ON;
      if (typeof meant === "string") return held(meant);
      if (row.kind === "remove" && meant.code === "NIGHT_ITEM_NOT_FOUND") {
        // It is not there, which is what was asked for.
        await taken(row, null);
        return ON;
      }
      if (meant.code === "NIGHT_PHOTO_GONE" && row.kind === "thing" && !row.photosAgain && row.photos.some((photo) => photo.picture !== null)) {
        // Uploaded, and let go before the thing arrived: sent again from the pictures kept, once.
        for (const { id } of row.photos) files.delete(id);
        await inTurn(() => shelf.change(row.id, (stands) => (stands.kind !== "thing" || stands.photosAgain ? stands : {
          ...stands, sent: false, photosAgain: true, photos: stands.photos.map((photo) => (photo.picture === null ? photo : { ...photo, fileId: null })),
        })));
        return ON;
      }
      await refuse(row, meant);
      return ON;
    }
  }

  /** Goes through the queue once: each night in its own order, until nothing more can go. */
  async function round(): Promise<void> {
    await shelf.read();
    const stopped = new Set<string>();
    for (;;) {
      const row = shelf.rows().find((one) => isWaiting(one) && !stopped.has(nightKey(one)));
      if (row === undefined) break;
      const key = nightKey(row);
      sending = row.id;
      publish();
      const outcome = await trySending(row);
      sending = null;
      if (outcome.kind === "on") {
        holds.delete(key);
        const now = shelf.row(row.id);
        // It moved on in some way. One that has not is left for the next time, rather than tried without end.
        if (now !== null && isWaiting(now) && now.version === row.version) stopped.add(key);
      } else if (STOPS_ALL.has(outcome.why)) {
        for (const one of shelf.rows()) if (isWaiting(one)) holds.set(nightKey(one), outcome.why);
        break;
      } else {
        holds.set(key, outcome.why);
        stopped.add(key);
      }
    }
    publish();
  }

  let running: Promise<void> | null = null;
  let wanted = false;

  async function run(): Promise<void> {
    try {
      while (wanted) {
        wanted = false;
        await alone(round);
      }
    } finally {
      sending = null;
      running = null;
    }
  }

  function send(): Promise<void> {
    wanted = true;
    running ??= run();
    return running;
  }

  // -- While something is on screen ------------------------------------------------

  let watching = 0;
  let stop: (() => void) | null = null;

  function begin(): () => void {
    const go = (): void => { void send(); };
    const seen = (): void => { if (document.visibilityState === "visible") go(); };
    window.addEventListener("online", go);
    document.addEventListener("visibilitychange", seen);
    const timer = setInterval(() => { if (state.device === "unread" || state.rows.some(isWaiting)) go(); }, NIGHT_RETRY_MS);
    const person = useAuthStore.subscribe((now, before) => {
      if (now.user?.id === before.user?.id) return;
      // What stood in the way of one person says nothing of the next.
      holds.clear();
      publish();
      go();
    });
    const channel = typeof BroadcastChannel === "function" ? new BroadcastChannel("venviewer-night") : null;
    if (channel !== null) channel.onmessage = () => { void shelf.read(); go(); };
    otherTabs = channel;
    go();
    return () => {
      window.removeEventListener("online", go);
      document.removeEventListener("visibilitychange", seen);
      clearInterval(timer);
      person();
      channel?.close();
      otherTabs = null;
    };
  }

  return {
    state: () => state,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener); }; },
    onNight: (listener) => { nightListeners.add(listener); return () => { nightListeners.delete(listener); }; },
    watch: () => {
      watching += 1;
      stop ??= begin();
      let ended = false;
      return () => {
        if (ended) return;
        ended = true;
        watching -= 1;
        if (watching > 0) return;
        stop?.();
        stop = null;
      };
    },
    send, write, takeAway, lastGuest, close, reopen, again, asNew, withoutPhotographs, remove,
  };
}

/** A photograph's id at the venue, once: the first that was given stays. */
function withFile(row: ThingRow, photoId: string, fileId: string): ThingRow {
  const lacks = row.photos.some((photo) => photo.id === photoId && photo.fileId === null);
  return lacks ? { ...row, photos: row.photos.map((photo) => (photo.id === photoId ? { ...photo, fileId } : photo)) } : row;
}

/** The venue's ids for the photographs of a row, by this device's own. */
function filesOf(row: ThingRow): ReadonlyMap<string, string> {
  return new Map(row.photos.flatMap(({ id, fileId }) => (fileId === null ? [] : [[id, fileId] as const])));
}

/** The photographs as the form gives them, with the ids that those put away since it was opened have at the venue. */
function withFiles(given: readonly NightPhotoKept[], known: ReadonlyMap<string, string>): readonly NightPhotoKept[] {
  return given.map((photo) => (photo.fileId === null ? { ...photo, fileId: known.get(photo.id) ?? null } : photo));
}

/** A refusal that says another version stands at the venue than the press was made from. */
function anotherStands(row: NightRow): boolean {
  return row.refused?.code === "NIGHT_ITEM_CHANGED" || row.refused?.code === "NIGHT_CHANGED";
}

/**
 * The version that the next press about a thing goes on from after a refused one, or null where the venue never had it.
 * A new thing that comes back as changed is there: it had arrived as the first, only its answer was lost.
 */
function versionAfter(row: Extract<NightRow, { readonly itemId: string }>): number | null {
  return row.revision ?? (anotherStands(row) ? 1 : null);
}

/** Whether everything it names is at the venue already. */
function isReady(row: NightRow): boolean {
  return row.kind !== "thing" || row.photos.every((photo) => photo.fileId !== null);
}

/** The revision a thing has once this row is with the venue: as the answer says, where it reads as it was sent, and else the one a change makes. */
function revisionAfter(row: ThingRow, night: Night): number {
  const item = night.items.find(({ id }) => id === row.itemId);
  return item !== undefined && sameContent(item, row.thing) ? item.revision : (row.revision ?? 0) + 1;
}

let shared: NightOutbox | null = null;

/** The one outbox of this page. */
export function nightOutbox(): NightOutbox {
  if (shared === null) {
    const outbox = createNightOutbox();
    tellOfThisPage(() => outbox.state().rows.filter((row) => outbox.state().onlyHere.has(row.id)));
    shared = outbox;
  }
  return shared;
}
