import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import {
  addressesShown,
  forgetShownScope,
  recallShownScope,
  rememberShownScope,
  SHEET_SCOPE_KEEP_ADDRESSES,
  SHEET_SCOPE_KEEP_DAYS,
  SHEET_SCOPE_KEY,
} from "../sheet-scope-memory.js";

// ---------------------------------------------------------------------------
// What a device last showed on each setup sheet's address.
//
// A sheet's checks are kept by the server with one event or with none, chosen
// from the sheet's address and the layout's events each time it is asked. A
// tablet away while those events change learns nothing of it, so the next
// sheet it opens at that address needs to know what it showed there last. This
// is that memory: one entry for each address (the layout, and the event the
// sheet's link names, or none) holding the scope shown, an event's id or none,
// and when. Nothing about a person and nothing ticked.
// ---------------------------------------------------------------------------

const CONFIG = "00000000-0000-4000-8000-0000000000a1";
const OTHER_CONFIG = "00000000-0000-4000-8000-0000000000a2";
const EVENT_A = "00000000-0000-4000-8000-0000000000e1";
const EVENT_B = "00000000-0000-4000-8000-0000000000e2";
const DAY = 24 * 60 * 60 * 1000;
const NOON = new Date("2026-12-01T12:00:00.000Z");

const StoredSchema = z.object({ entries: z.array(z.unknown()) });

function storedEntries(): unknown[] {
  const raw = window.localStorage.getItem(SHEET_SCOPE_KEY);
  if (raw === null) return [];
  const parsed: unknown = JSON.parse(raw);
  return StoredSchema.parse(parsed).entries;
}

const realStorage = Object.getOwnPropertyDescriptor(window, "localStorage");

/**
 * The device's storage has no room left: what it holds can still be read, and
 * nothing can be written. What it holds can be removed too, unless `removable`
 * is false.
 */
function fillStorage(removable: boolean): void {
  const held = window.localStorage;
  const full: Storage = {
    get length() { return held.length; },
    clear: () => { held.clear(); },
    key: (index) => held.key(index),
    getItem: (key) => held.getItem(key),
    setItem: () => { throw new DOMException("The quota has been exceeded.", "QuotaExceededError"); },
    removeItem: (key) => {
      if (!removable) throw new DOMException("The operation is insecure.", "SecurityError");
      held.removeItem(key);
    },
  };
  Object.defineProperty(window, "localStorage", { configurable: true, value: full });
}

beforeEach(() => {
  window.localStorage.clear();
});

afterEach(() => {
  if (realStorage === undefined) Reflect.deleteProperty(window, "localStorage");
  else Object.defineProperty(window, "localStorage", realStorage);
  window.localStorage.clear();
});

describe("what a device last showed on each setup sheet's address", () => {
  it("knows nothing of an address it never showed", () => {
    expect(recallShownScope(CONFIG, null, NOON)).toBeNull();
    expect(recallShownScope(CONFIG, EVENT_A, NOON)).toBeNull();
  });

  it("remembers an event, and remembers no event, which is not the same as never having shown it", () => {
    rememberShownScope(CONFIG, null, EVENT_A, NOON);
    expect(recallShownScope(CONFIG, null, NOON)).toEqual({ scope: EVENT_A });

    rememberShownScope(CONFIG, EVENT_B, null, NOON);
    expect(recallShownScope(CONFIG, EVENT_B, NOON)).toEqual({ scope: null });
  });

  it("keeps the layout's own address apart from each event its link names, and one layout from another", () => {
    rememberShownScope(CONFIG, null, EVENT_A, NOON);
    rememberShownScope(CONFIG, EVENT_B, EVENT_B, NOON);

    expect(recallShownScope(CONFIG, null, NOON)).toEqual({ scope: EVENT_A });
    expect(recallShownScope(CONFIG, EVENT_B, NOON)).toEqual({ scope: EVENT_B });
    expect(recallShownScope(CONFIG, EVENT_A, NOON)).toBeNull();
    expect(recallShownScope(OTHER_CONFIG, null, NOON)).toBeNull();
  });

  it("lists the addresses it has shown of one layout, and none of another's or of one gone by", () => {
    expect(addressesShown(CONFIG, NOON)).toEqual([]);
    rememberShownScope(CONFIG, EVENT_B, EVENT_B, new Date(NOON.getTime() - (SHEET_SCOPE_KEEP_DAYS + 1) * DAY));
    rememberShownScope(CONFIG, null, EVENT_A, NOON);
    rememberShownScope(CONFIG, EVENT_A, EVENT_A, NOON);
    rememberShownScope(OTHER_CONFIG, EVENT_B, null, NOON);
    expect(addressesShown(CONFIG, NOON)).toEqual([null, EVENT_A]);
  });

  it("holds one entry for an address: showing it again replaces what it showed", () => {
    rememberShownScope(CONFIG, null, EVENT_A, NOON);
    rememberShownScope(CONFIG, null, null, new Date(NOON.getTime() + 1000));

    expect(storedEntries()).toHaveLength(1);
    expect(recallShownScope(CONFIG, null, NOON)).toEqual({ scope: null });
  });

  it("neither keeps nor recalls an address that is not an event's id or none, whatever a link's address holds", () => {
    rememberShownScope(CONFIG, "tonight at seven", EVENT_A, NOON);

    expect(storedEntries()).toEqual([]);
    expect(recallShownScope(CONFIG, "tonight at seven", NOON)).toBeNull();
  });

  it("does not read an entry already kept with an address that is not an event's id or none, and drops it when it next writes", () => {
    window.localStorage.setItem(SHEET_SCOPE_KEY, JSON.stringify({ entries: [
      { configId: CONFIG, address: "tonight at seven", scope: EVENT_A, shownAt: NOON.toISOString() },
    ] }));

    expect(recallShownScope(CONFIG, "tonight at seven", NOON)).toBeNull();
    rememberShownScope(CONFIG, null, EVENT_B, NOON);
    expect(storedEntries()).toEqual([{ configId: CONFIG, address: null, scope: EVENT_B, shownAt: NOON.toISOString() }]);
  });

  it("does not read an entry whose remembered scope is not an event's id or none", () => {
    window.localStorage.setItem(SHEET_SCOPE_KEY, JSON.stringify({ entries: [
      { configId: CONFIG, address: null, scope: "the first dinner", shownAt: NOON.toISOString() },
      { configId: OTHER_CONFIG, address: null, scope: null, shownAt: NOON.toISOString() },
    ] }));

    expect(recallShownScope(CONFIG, null, NOON)).toBeNull();
    expect(recallShownScope(OTHER_CONFIG, null, NOON)).toEqual({ scope: null });
  });

  it("holds nothing but ids and the time it was shown", () => {
    rememberShownScope(CONFIG, EVENT_A, EVENT_B, NOON);

    const [entry] = storedEntries();
    expect(Object.keys(z.record(z.string(), z.unknown()).parse(entry)).sort()).toEqual(["address", "configId", "scope", "shownAt"]);
    expect(entry).toEqual({ configId: CONFIG, address: EVENT_A, scope: EVENT_B, shownAt: NOON.toISOString() });
  });

  it("forgets an address sixty days after it was last shown, and not before", () => {
    rememberShownScope(CONFIG, null, EVENT_A, NOON);

    expect(SHEET_SCOPE_KEEP_DAYS).toBe(60);
    expect(recallShownScope(CONFIG, null, new Date(NOON.getTime() + SHEET_SCOPE_KEEP_DAYS * DAY))).toEqual({ scope: EVENT_A });
    expect(recallShownScope(CONFIG, null, new Date(NOON.getTime() + SHEET_SCOPE_KEEP_DAYS * DAY + 1))).toBeNull();
  });

  it("drops an address that has gone by when another is shown, so the device does not keep it", () => {
    rememberShownScope(CONFIG, null, EVENT_A, NOON);
    rememberShownScope(OTHER_CONFIG, null, null, new Date(NOON.getTime() + 61 * DAY));

    expect(storedEntries()).toEqual([expect.objectContaining({ configId: OTHER_CONFIG })]);
  });

  it("keeps the most recently shown forty addresses and lets the one shown longest ago go first", () => {
    expect(SHEET_SCOPE_KEEP_ADDRESSES).toBe(40);
    for (let layout = 0; layout <= SHEET_SCOPE_KEEP_ADDRESSES; layout += 1) {
      rememberShownScope(`layout-${String(layout)}`, null, EVENT_A, new Date(NOON.getTime() + layout * 60_000));
    }

    expect(storedEntries()).toHaveLength(SHEET_SCOPE_KEEP_ADDRESSES);
    expect(recallShownScope("layout-0", null, NOON)).toBeNull();
    expect(recallShownScope("layout-1", null, NOON)).toEqual({ scope: EVENT_A });
    expect(recallShownScope(`layout-${String(SHEET_SCOPE_KEEP_ADDRESSES)}`, null, NOON)).toEqual({ scope: EVENT_A });
  });

  it("counts an address shown again as the newest of the forty, so the one shown longest ago since is the first to go", () => {
    for (let layout = 0; layout < SHEET_SCOPE_KEEP_ADDRESSES; layout += 1) {
      rememberShownScope(`layout-${String(layout)}`, null, EVENT_A, new Date(NOON.getTime() + layout * 60_000));
    }
    // The forty are full. The first of them is shown again, and then an address the device never showed.
    rememberShownScope("layout-0", null, EVENT_B, new Date(NOON.getTime() + 60 * 60_000));
    rememberShownScope("one-more-layout", null, EVENT_A, new Date(NOON.getTime() + 61 * 60_000));

    expect(storedEntries()).toHaveLength(SHEET_SCOPE_KEEP_ADDRESSES);
    expect(recallShownScope("layout-0", null, NOON)).toEqual({ scope: EVENT_B });
    expect(recallShownScope("layout-1", null, NOON)).toBeNull();
    expect(recallShownScope("layout-2", null, NOON)).toEqual({ scope: EVENT_A });
  });

  it("forgets one address when asked, and only that one", () => {
    rememberShownScope(CONFIG, null, EVENT_A, new Date());
    rememberShownScope(CONFIG, EVENT_B, EVENT_B, new Date());

    forgetShownScope(CONFIG, null);

    expect(recallShownScope(CONFIG, null)).toBeNull();
    expect(recallShownScope(CONFIG, EVENT_B)).toEqual({ scope: EVENT_B });
  });

  it("passes over an entry it did not write, and keeps the others", () => {
    window.localStorage.setItem(SHEET_SCOPE_KEY, JSON.stringify({ entries: [
      { configId: CONFIG, address: null, scope: EVENT_A, shownAt: NOON.toISOString() },
      { configId: OTHER_CONFIG, address: 7, scope: null, shownAt: "never" },
      "not an entry",
    ] }));

    expect(recallShownScope(CONFIG, null, NOON)).toEqual({ scope: EVENT_A });
    expect(recallShownScope(OTHER_CONFIG, null, NOON)).toBeNull();
  });

  it("remembers nothing, and breaks nothing, when what the device holds is damaged", () => {
    window.localStorage.setItem(SHEET_SCOPE_KEY, "{ not json");

    expect(recallShownScope(CONFIG, null, NOON)).toBeNull();
    expect(() => { rememberShownScope(CONFIG, null, EVENT_A, NOON); }).not.toThrow();
    expect(recallShownScope(CONFIG, null, NOON)).toEqual({ scope: EVENT_A });
  });

  it("remembers nothing once its storage is full: what an address showed before is not left to be read again", () => {
    rememberShownScope(CONFIG, null, EVENT_A, NOON);
    fillStorage(true);

    rememberShownScope(CONFIG, null, null, new Date(NOON.getTime() + 1000));

    expect(recallShownScope(CONFIG, null, NOON)).toBeNull();
    expect(window.localStorage.getItem(SHEET_SCOPE_KEY)).toBeNull();
  });

  it("breaks nothing when its storage is full and what it holds cannot be removed either", () => {
    rememberShownScope(CONFIG, null, EVENT_A, NOON);
    fillStorage(false);

    expect(() => { rememberShownScope(CONFIG, null, null, new Date(NOON.getTime() + 1000)); }).not.toThrow();
    expect(() => { forgetShownScope(CONFIG, null); }).not.toThrow();
  });

  it("remembers nothing, and breaks nothing, when the device's storage is blocked", () => {
    Object.defineProperty(window, "localStorage", {
      configurable: true,
      get: () => { throw new DOMException("The operation is insecure.", "SecurityError"); },
    });

    expect(recallShownScope(CONFIG, null, NOON)).toBeNull();
    expect(() => { rememberShownScope(CONFIG, null, EVENT_A, NOON); }).not.toThrow();
    expect(() => { forgetShownScope(CONFIG, null); }).not.toThrow();
    expect(recallShownScope(CONFIG, null, NOON)).toBeNull();
  });
});
