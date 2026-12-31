import { answeredWithin, DEVICE_WAIT_AFTER_FAILED_SEND_MS, DEVICE_WAIT_BEFORE_SENDING_MS } from "./device-answer.js";
import type { CacheHandle } from "./idb-cache.js";
import { inPressOrder, readNightRows, type NightRow } from "./night-kept.js";

// ---------------------------------------------------------------------------
// night-shelf: the presses of the night, on the device as far as it keeps them
//
// A device can have no storage, a full one, or one that does not answer. A
// press is never lost to that: what the device does not keep stays on this
// page, in its place among the others, and is sent from here the same. What
// is only here is named (`onlyHere`), so that the page can say so.
//
// Two tabs share the device. A row is changed only from the version this page
// last saw, in one step of the store; where another tab came first, the change
// is made again from what that one left, or not at all where the row has gone.
//
// On one page the outbox asks for one thing after the other: two changes of
// one row at once would each start from the same version.
// ---------------------------------------------------------------------------

export type NightDevice =
  /** It has not said yet what it holds. */
  | "reading"
  | "keeps"
  /** This browser has no storage that outlasts the page. */
  | "keeps-nothing"
  /** Something pressed is on this page only: the device is full, or could not write it. */
  | "could-not-keep"
  /** It does not say what is in it. */
  | "unread";

export interface NightShelf {
  /** What is known to be on this device and on this page, in the order pressed. */
  readonly rows: () => readonly NightRow[];
  readonly row: (id: string) => NightRow | null;
  readonly device: () => NightDevice;
  /** Rows that go with this page: the device does not have them as they stand. */
  readonly onlyHere: () => ReadonlySet<string>;
  /** Reads the device again. Never rejects: what is not heard in time is taken in when it comes. */
  readonly read: () => Promise<void>;
  /** Puts a new row on the shelf. Resolves once the device has kept it, or has had its chance to. */
  readonly add: (row: NightRow) => Promise<void>;
  /** Changes a row from how it now stands; `next` may hand back the row itself for no change. Resolves the row as it then is, or null where it has gone. */
  readonly change: (id: string, next: (row: NightRow) => NightRow) => Promise<NightRow | null>;
  /** Takes off a row that is settled: it is not shown again here, also where the device is slow to let it go. */
  readonly settle: (id: string) => Promise<void>;
  /**
   * Takes a row off at a person's word, as they saw it. "still-there": the
   * device did not, or another tab has changed it since. "not-here": another
   * tab has had it off already, sent or not.
   */
  readonly discard: (row: NightRow) => Promise<"off" | "still-there" | "not-here">;
}

/** How often a change is made again from what another tab left: each tab changes a row a few times in its life. */
const TRIES = 8;

type Written = "kept" | "not-kept" | "another-came-first";

/** `changed` hears every change of the rows or of how the device stands, and whether this page made it. */
export function createNightShelf(store: CacheHandle<NightRow>, changed: (here: boolean) => void): NightShelf {
  /** As the device last told, or as this page last wrote. */
  const kept = new Map<string, NightRow>();
  /** On this page alone, or ahead of what the device holds. */
  const loose = new Map<string, NightRow>();
  /** Taken off here: the device may still hold them. */
  const gone = new Set<string>();
  /** When this page last wrote a row, by its own count: a list asked for before that does not know of it. */
  const touched = new Map<string, number>();
  let count = 0;
  let heard = -1;
  let silent = false;

  const find = (id: string): NightRow | null => loose.get(id) ?? kept.get(id) ?? null;

  function touch(id: string): void {
    count += 1;
    touched.set(id, count);
  }

  function takeIn(rows: readonly NightRow[], askedAt: number): void {
    if (askedAt < heard) return;
    let news = heard < 0 || silent;
    heard = askedAt;
    silent = false;
    const known = (id: string): boolean => (touched.get(id) ?? 0) <= askedAt;
    const listed = new Set(rows.map((row) => row.id));
    for (const id of [...kept.keys()]) {
      if (listed.has(id) || !known(id)) continue;
      kept.delete(id);
      news = true;
    }
    for (const row of rows) {
      if (gone.has(row.id)) letGo(row.id);
      else if (known(row.id) && (kept.get(row.id)?.version ?? -1) < row.version) {
        kept.set(row.id, row);
        news = true;
      }
    }
    if (news) changed(false);
  }

  /** Asks the device once more to drop what is settled here. */
  function letGo(id: string): void {
    store.delete(id).catch(() => undefined);
  }

  async function read(): Promise<void> {
    if (!store.durable) return;
    const askedAt = count;
    const asked = readNightRows(store).then((rows) => { takeIn(rows, askedAt); return true; }, () => false);
    // The first time it is given long to wake: what waits on it goes before anything pressed now.
    const answer = await answeredWithin(asked, heard < 0 && !silent ? DEVICE_WAIT_AFTER_FAILED_SEND_MS : DEVICE_WAIT_BEFORE_SENDING_MS);
    if ((answer.answered && answer.value) || silent || heard >= 0) return;
    silent = true;
    changed(false);
  }

  /** The device has a row as it was written: as it stands here, unless it has been changed here since. */
  function onDevice(row: NightRow): void {
    if ((loose.get(row.id)?.version ?? 0) <= row.version) loose.delete(row.id);
    kept.set(row.id, row);
    touch(row.id);
    changed(true);
  }

  /** Writes a row. What the device does not take in time stands on this page, and is on the device from when it takes it after all. */
  async function write(row: NightRow, put: Promise<boolean>): Promise<Written> {
    touch(row.id);
    const done = put.then((wrote): Written => (wrote ? "kept" : "another-came-first"), (): Written => "not-kept");
    const answer = await answeredWithin(done, DEVICE_WAIT_BEFORE_SENDING_MS);
    if (answer.answered && answer.value === "another-came-first") return answer.value;
    if (answer.answered && answer.value === "kept" && !gone.has(row.id)) {
      onDevice(row);
      return answer.value;
    }
    if (gone.has(row.id)) letGo(row.id);
    else if ((find(row.id)?.version ?? 0) <= row.version) loose.set(row.id, row);
    changed(true);
    if (!answer.answered) {
      void done.then((late) => {
        if (late !== "kept") return;
        if (gone.has(row.id)) letGo(row.id);
        else if (loose.has(row.id)) onDevice(row);
      });
    }
    return "not-kept";
  }

  function off(id: string): void {
    gone.add(id);
    loose.delete(id);
    kept.delete(id);
    changed(true);
  }

  /** How the device holds a row now, where another tab came first. */
  async function lookAgain(id: string): Promise<NightRow | null> {
    const answer = await answeredWithin(store.get(id).catch(() => null), DEVICE_WAIT_BEFORE_SENDING_MS);
    const row = answer.answered && answer.value !== null ? answer.value.value : null;
    if (row === null) kept.delete(id);
    else kept.set(id, row);
    changed(false);
    return row;
  }

  return {
    rows: () => inPressOrder([...new Map([...kept, ...loose]).values()]),
    row: find,
    device: () => (!store.durable ? "keeps-nothing" : loose.size > 0 ? "could-not-keep" : heard >= 0 ? "keeps" : silent ? "unread" : "reading"),
    onlyHere: () => new Set(loose.keys()),
    read,

    add: async (row) => {
      if (store.durable) {
        await write(row, store.put(row.id, row).then(() => true));
        return;
      }
      loose.set(row.id, row);
      changed(true);
    },

    change: async (id, next) => {
      let from = find(id);
      for (let tried = 0; from !== null && !gone.has(id) && tried < TRIES; tried += 1) {
        const made = next(from);
        if (made === from) return from;
        const version = from.version;
        const row: NightRow = { ...made, version: version + 1 };
        if (loose.has(id)) {
          // It stands on this page, so nothing waits for the device; one that keeps again takes it from here.
          loose.set(id, row);
          changed(true);
          if (store.durable) void write(row, store.put(id, row).then(() => true));
          return row;
        }
        const written = await write(row, store.putUnless(id, row, id, (guard) => guard === null || guard.value.version !== version));
        if (written !== "another-came-first") return gone.has(id) ? null : row;
        from = await lookAgain(id);
      }
      return null;
    },

    settle: async (id) => {
      off(id);
      if (store.durable) await answeredWithin(store.delete(id).catch(() => undefined), DEVICE_WAIT_BEFORE_SENDING_MS);
    },

    discard: async ({ id, version }) => {
      if (store.durable && !loose.has(id)) {
        const asked = store.deleteIf(id, (stored) => stored.value.version === version).catch(() => null);
        const answer = await answeredWithin(asked, DEVICE_WAIT_AFTER_FAILED_SEND_MS);
        if (!answer.answered || answer.value === null) return "still-there";
        if (!answer.value) return await lookAgain(id) === null ? "not-here" : "still-there";
      } else if (store.durable) letGo(id);
      off(id);
      return "off";
    },
  };
}
