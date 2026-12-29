import { z } from "zod";

// ---------------------------------------------------------------------------
// sheet-scope-memory — what this device last showed on each setup sheet.
//
// A setup sheet's checks are kept by the server with one event or with none,
// and the server chooses which from the sheet's address (the layout, and the
// event the sheet's link names, or none) and from the layout's events going
// ahead, every time it is asked. A sheet that is open follows a change and says
// so. A tablet with no sheet open learns nothing of it, so the next sheet it
// opens at that address would show the new place's checks without a word.
// This is what lets that sheet say they moved: for each address the device has
// shown, the scope it showed last.
//
// What it holds. One entry for each address: the layout's id, the event named
// in the sheet's link (an event's id, or none), the scope shown (an event's id,
// or none) and the time it was shown. Ids and a time: no name, no row, no tick,
// no count, and nothing about who was signed in. A link can carry any text where
// the event's id belongs (the server passes over it): an address like that is
// neither kept nor recalled, and an entry already kept with one is not read.
//
// Whose. The venue team's, as the offline queue is. The page neither recalls nor
// remembers anything on the sheet of a reader who may not tick, whether the sheet
// opens, reads its checks again or follows a move, so a reader never uses up what
// the hallkeeper who opens the tablet next is to be told. Only forgetting an
// address whose layout is not found is done for anyone: it is gone for everyone.
//
// Where. This browser's local storage, under one key, on this device only. It is
// never sent to the server.
//
// For how long. Each time an address is shown its entry is replaced, so there is
// one for each address. An entry is forgotten SHEET_SCOPE_KEEP_DAYS after it was
// last shown, when the layout is found to be gone (forgetShownScope), and, past
// SHEET_SCOPE_KEEP_ADDRESSES addresses, the one shown longest ago goes first.
// A device that never showed an address, or whose storage is blocked or damaged,
// remembers nothing of it: the sheet then says nothing of a move. When a write
// fails (the storage is full), everything kept here is removed: what was kept
// before is no longer what the device showed last, so left there it would have
// the same move said each time the sheet opened, and could later name the wrong
// place. The device then remembers nothing until a write succeeds again.
// ---------------------------------------------------------------------------

export const SHEET_SCOPE_KEY = "venviewer.sheet-scopes.v1";
export const SHEET_SCOPE_KEEP_DAYS = 60;
export const SHEET_SCOPE_KEEP_ADDRESSES = 40;

const DAY_MS = 24 * 60 * 60 * 1000;

const EntrySchema = z.object({
  configId: z.string(),
  address: z.uuid().nullable(),
  scope: z.uuid().nullable(),
  shownAt: z.string(),
});
type Entry = z.infer<typeof EntrySchema>;

const StoredSchema = z.object({ entries: z.array(z.unknown()) });

/** What the device showed at an address: an event's id, or null for no event. */
export interface RememberedScope {
  readonly scope: string | null;
}

function isKept(entry: Entry, now: Date): boolean {
  const shown = Date.parse(entry.shownAt);
  return !Number.isNaN(shown) && now.getTime() - shown <= SHEET_SCOPE_KEEP_DAYS * DAY_MS;
}

/** The entries the device holds that are still kept, oldest first; none when it holds nothing it can read. */
function readEntries(now: Date): Entry[] {
  try {
    const raw = window.localStorage.getItem(SHEET_SCOPE_KEY);
    if (raw === null) return [];
    const parsed: unknown = JSON.parse(raw);
    const stored = StoredSchema.safeParse(parsed);
    if (!stored.success) return [];
    const entries: Entry[] = [];
    for (const candidate of stored.data.entries) {
      const entry = EntrySchema.safeParse(candidate);
      if (entry.success && isKept(entry.data, now)) entries.push(entry.data);
    }
    return entries;
  } catch {
    return [];
  }
}

function writeEntries(entries: readonly Entry[]): void {
  try {
    window.localStorage.setItem(SHEET_SCOPE_KEY, JSON.stringify({ entries }));
  } catch {
    // A convenience only: a device that cannot keep it says nothing of a move
    // later. What it kept before is out of date now, so it goes too.
    try {
      window.localStorage.removeItem(SHEET_SCOPE_KEY);
    } catch {
      // Not even that can be done: the sheet goes on all the same.
    }
  }
}

function isAddress(entry: Entry, configId: string, address: string | null): boolean {
  return entry.configId === configId && entry.address === address;
}

/** What this device last showed at the sheet's address, or null when it never showed it. */
export function recallShownScope(configId: string, address: string | null, now: Date = new Date()): RememberedScope | null {
  const entry = readEntries(now).find((candidate) => isAddress(candidate, configId, address));
  return entry === undefined ? null : { scope: entry.scope };
}

/** The device has just shown the sheet at this address with its checks in this
 *  scope. An address that is not an event's id or none is not kept. */
export function rememberShownScope(configId: string, address: string | null, scope: string | null, now: Date = new Date()): void {
  const shown = EntrySchema.safeParse({ configId, address, scope, shownAt: now.toISOString() });
  if (!shown.success) return;
  const others = readEntries(now).filter((entry) => !isAddress(entry, configId, address));
  writeEntries([...others, shown.data].slice(-SHEET_SCOPE_KEEP_ADDRESSES));
}

/** The addresses of one layout's sheet that this device has shown and still
 *  remembers: an event's id for each, or null for the one with none. */
export function addressesShown(configId: string, now: Date = new Date()): readonly (string | null)[] {
  return readEntries(now).filter((entry) => entry.configId === configId).map((entry) => entry.address);
}

/** The address has nothing to show: its layout is gone. */
export function forgetShownScope(configId: string, address: string | null): void {
  writeEntries(readEntries(new Date()).filter((entry) => !isAddress(entry, configId, address)));
}
