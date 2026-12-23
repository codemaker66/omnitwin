import { afterEach, describe, it, expect, vi } from "vitest";
import { memoryBackend, withBackend, type CacheBackend } from "../../idb-cache.js";
import { emptyGuestList, LIST_VERSION, type Guest, type GuestList } from "../model.js";
import { markPrinted } from "../paper.js";
import { anotherSheet, createDevicePhotoStore, createGuestListStore, createGuestPhotoStore, GUEST_LIST_DB, GUEST_LIST_STORE, LOCK_WAIT_MS, stampOf, type Exclusive, type GuestListStore, type GuestPhotoRecord, type GuestPhotoStore, type Stamp } from "../store.js";

const PLAN_A = "5b0a6f0e-7f0b-4d7e-9c3a-2f6f6f0a1b11";
const PLAN_B = "6c1b7a1f-8a1c-4e8f-8d4b-3a7a7a1b2c22";
const NOW = "2026-11-13T10:00:00.000Z";
const CANARY = "CANARY-Q7";

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function guestAt(n: number, tableId: string | null, seat: number | null, name?: string): Guest {
  return { id: uuid(1000 + n), name: name ?? `Guest ${String(n)}`, party: "", tableId, seat };
}

function listFor(planId: string, patch: Partial<GuestList> = {}): GuestList {
  return { ...emptyGuestList(planId, NOW), ...patch };
}

/** A backend where every call rejects, with a message that carries a guest's name. */
function refusingBackend(): CacheBackend {
  const refuse = (): Promise<never> => Promise.reject(new Error(`storage refused ${CANARY}`));
  return {
    get: refuse,
    put: refuse,
    delete: refuse,
    deleteIf: refuse,
    upsert: refuse,
    list: refuse,
  };
}

/** Reading works, writing and deleting refuse (a full disk, say). */
function readOnlyBackend(inner: CacheBackend): CacheBackend {
  const refuse = (): Promise<never> => Promise.reject(new Error(`storage full ${CANARY}`));
  return { get: (key) => inner.get(key), list: () => inner.list(), put: refuse, delete: refuse, deleteIf: refuse, upsert: refuse };
}

/** A put that resolves and keeps nothing, as a transaction that later aborts does. */
function forgetfulBackend(inner: CacheBackend): CacheBackend {
  return { ...inner, put: () => Promise.resolve() };
}

/** A put that resolves and keeps something else. */
function substitutingBackend(inner: CacheBackend, instead: unknown): CacheBackend {
  return { ...inner, put: (key) => inner.put(key, instead) };
}

function manyGuests(count: number): Guest[] {
  return Array.from({ length: count }, (_, i) => guestAt(i + 1, null, null));
}

/** Two stores over one backend: two tabs of the same browser. */
function twoTabs() {
  const backend = memoryBackend();
  return {
    backend,
    a: createGuestListStore(withBackend<unknown>(backend)),
    b: createGuestListStore(withBackend<unknown>(backend)),
    raw: withBackend<unknown>(backend),
  };
}

const store = () => createGuestListStore(withBackend<unknown>(memoryBackend()));

/** The stamp of the copy a tab holds after opening the plan now. */
async function loadedStamp(tab: GuestListStore, planId: string): Promise<Stamp> {
  const opened = await tab.open(planId);
  if (opened.kind !== "ready") throw new Error("nothing stored to load");
  return stampOf(opened.list);
}

describe("guest list store: names", () => {
  it("names the database and the object store", () => {
    expect(GUEST_LIST_DB).toBe("venviewer-guest-lists");
    expect(GUEST_LIST_STORE).toBe("lists");
  });
});

describe("guest list store: open and save", () => {
  it("opens nothing stored as new", async () => {
    expect(await store().open(PLAN_A)).toEqual({ kind: "new" });
  });

  it("opens what it saved, keyed by plan", async () => {
    const s = store();
    const a = listFor(PLAN_A, { title: "Plan A", guests: [guestAt(1, null, null)] });
    const b = listFor(PLAN_B, { title: "Plan B" });
    expect(await s.save(a, null)).toEqual({ kind: "saved", stamp: { revision: 1, updatedAt: NOW } });
    expect(await s.save(b, null)).toEqual({ kind: "saved", stamp: { revision: 1, updatedAt: NOW } });

    expect(await s.open(PLAN_A)).toEqual({ kind: "ready", list: { ...a, revision: 1 }, repaired: 0 });
    expect(await s.open(PLAN_B)).toEqual({ kind: "ready", list: { ...b, revision: 1 }, repaired: 0 });
  });

  it("stores the list as given, and sets no field of its own but the revision", async () => {
    const s = store();
    const a = listFor(PLAN_A, { updatedAt: "2026-01-02T03:04:05.000Z" });
    await s.save(a, null);
    expect(await s.open(PLAN_A)).toEqual({ kind: "ready", list: { ...a, revision: 1 }, repaired: 0 });
  });

  it("says not-kept, and does not throw, when storage refuses", async () => {
    const s = createGuestListStore(withBackend<unknown>(refusingBackend()));
    expect(await s.open(PLAN_A)).toEqual({ kind: "not-kept" });
    expect(await s.save(listFor(PLAN_A), null)).toEqual({ kind: "not-kept" });
    await expect(s.erase(PLAN_A)).resolves.toBeUndefined();
    expect(await s.sweep(Date.parse("2030-01-01T00:00:00Z"))).toEqual([]);
  });

  it("says unreadable for a stored value that is not a list, and leaves it in place", async () => {
    const { raw, a } = twoTabs();
    await raw.put(PLAN_A, { junk: true });
    expect(await a.open(PLAN_A)).toEqual({ kind: "unreadable" });
    expect((await raw.get(PLAN_A))?.value).toEqual({ junk: true });
  });

  it("says unreadable for a list with an extra field", async () => {
    const { raw, a } = twoTabs();
    await raw.put(PLAN_A, { ...listFor(PLAN_A), email: "x@example.com" });
    expect(await a.open(PLAN_A)).toEqual({ kind: "unreadable" });
  });

  it("repairs on open and reports how many it unseated, without writing", async () => {
    const { raw, a } = twoTabs();
    const table = { id: uuid(1), number: 1, name: "", seats: 4 };
    const stored = listFor(PLAN_A, {
      tables: [table],
      guests: [guestAt(1, table.id, 2), guestAt(2, table.id, 2), guestAt(3, table.id, 3)],
    });
    await raw.put(PLAN_A, stored);

    const opened = await a.open(PLAN_A);
    expect(opened.kind).toBe("ready");
    if (opened.kind !== "ready") return;
    expect(opened.repaired).toBe(1);
    expect(opened.list.guests[0]).toMatchObject({ tableId: table.id, seat: 2 });
    expect(opened.list.guests[1]).toMatchObject({ tableId: null, seat: null });
    expect(opened.list.guests[2]).toMatchObject({ tableId: table.id, seat: 3 });
    expect((await raw.get(PLAN_A))?.value).toEqual(stored);
  });

  it("a second tab's copy is not overwritten unseen: the save says it went over another's", async () => {
    const { a, b } = twoTabs();
    const base = listFor(PLAN_A, { updatedAt: "2026-11-13T10:00:00.000Z" });
    expect((await a.save(base, null)).kind).toBe("saved");

    const openedA = await a.open(PLAN_A);
    const openedB = await b.open(PLAN_A);
    if (openedA.kind !== "ready" || openedB.kind !== "ready") throw new Error("not ready");

    const bChanged: GuestList = { ...openedB.list, title: "From B", updatedAt: "2026-11-13T10:05:00.000Z" };
    expect(await b.save(bChanged, stampOf(openedB.list))).toEqual({
      kind: "saved",
      stamp: { revision: 2, updatedAt: "2026-11-13T10:05:00.000Z" },
    });

    const aChanged: GuestList = { ...openedA.list, title: "From A", updatedAt: "2026-11-13T10:06:00.000Z" };
    expect(await a.save(aChanged, stampOf(openedA.list))).toEqual({
      kind: "saved-over-other",
      stamp: { revision: 3, updatedAt: "2026-11-13T10:06:00.000Z" },
    });

    const final = await a.open(PLAN_A);
    expect(final.kind === "ready" ? final.list.title : null).toBe("From A");
  });

  it("answers saved-over-other when it never loaded a copy but one is stored", async () => {
    const { a, b } = twoTabs();
    await b.save(listFor(PLAN_A, { title: "Stored" }), null);
    expect((await a.save(listFor(PLAN_A, { title: "Ours" }), null)).kind).toBe("saved-over-other");
  });

  it("saves quietly when the stored copy is the one it loaded", async () => {
    const s = store();
    const first = listFor(PLAN_A, { updatedAt: "2026-11-13T10:00:00.000Z" });
    const kept = await s.save(first, null);
    if (kept.kind !== "saved") throw new Error("the first save was not kept");
    const next = { ...first, title: "Next", updatedAt: "2026-11-13T10:01:00.000Z" };
    expect(await s.save(next, kept.stamp)).toEqual({
      kind: "saved",
      stamp: { revision: 2, updatedAt: "2026-11-13T10:01:00.000Z" },
    });
  });

  it("saves over a stored value it cannot read, and counts it as another's", async () => {
    const { raw, a } = twoTabs();
    await raw.put(PLAN_A, { junk: true });
    expect(await a.save(listFor(PLAN_A), null)).toEqual({ kind: "saved-over-other", stamp: { revision: 1, updatedAt: NOW } });
    expect((await a.open(PLAN_A)).kind).toBe("ready");
  });
});

describe("guest list store: a revision travels with the list", () => {
  it("counts the saves that made the stored copy, whatever revision the list it is given says", async () => {
    const { raw, a } = twoTabs();
    const first = await a.save(listFor(PLAN_A, { revision: 40 }), null);
    expect(first).toEqual({ kind: "saved", stamp: { revision: 1, updatedAt: NOW } });
    expect((await raw.get(PLAN_A))?.value).toMatchObject({ revision: 1 });

    if (first.kind !== "saved") throw new Error("the first save was not kept");
    const second = await a.save(listFor(PLAN_A, { title: "Again", revision: 0 }), first.stamp);
    expect(second).toEqual({ kind: "saved", stamp: { revision: 2, updatedAt: NOW } });
    expect((await raw.get(PLAN_A))?.value).toMatchObject({ revision: 2, title: "Again" });
  });

  it("a stored list with no revision opens, and its first save stores revision 1", async () => {
    const { raw, a } = twoTabs();
    const { revision, ...keptBefore } = listFor(PLAN_A, { title: "Kept before", guests: [guestAt(1, null, null)] });
    expect(revision).toBe(0);
    await raw.put(PLAN_A, keptBefore);

    const opened = await a.open(PLAN_A);
    if (opened.kind !== "ready") throw new Error("the list kept before did not open");
    expect(opened.list.revision).toBe(0);
    expect(opened.list.title).toBe("Kept before");

    const changed = { ...opened.list, title: "Changed", updatedAt: "2026-11-13T10:01:00.000Z" };
    expect(await a.save(changed, stampOf(opened.list))).toEqual({
      kind: "saved",
      stamp: { revision: 1, updatedAt: "2026-11-13T10:01:00.000Z" },
    });
    expect((await raw.get(PLAN_A))?.value).toMatchObject({ revision: 1, title: "Changed" });
  });

  it("another tab's save in the same millisecond is still another's copy", async () => {
    const { a, b } = twoTabs();
    await a.save(listFor(PLAN_A), null);
    const aLoaded = await loadedStamp(a, PLAN_A);
    const bLoaded = await loadedStamp(b, PLAN_A);
    expect(bLoaded).toEqual(aLoaded);

    // The other tab's change carries the very millisecond of the copy both loaded.
    expect(await b.save(listFor(PLAN_A, { title: "From B" }), bLoaded)).toEqual({ kind: "saved", stamp: { revision: 2, updatedAt: NOW } });
    // A read finds a copy that is not the one loaded, though its time is the same.
    expect(await loadedStamp(a, PLAN_A)).not.toEqual(aLoaded);
    // And a save from the copy loaded says it went over another's.
    expect(await a.save(listFor(PLAN_A, { title: "From A" }), aLoaded)).toEqual({
      kind: "saved-over-other",
      stamp: { revision: 3, updatedAt: NOW },
    });
  });

  it("a clock that steps back five minutes between a tab's two saves does not hide the later save", async () => {
    const { a, b } = twoTabs();
    const first = await a.save(listFor(PLAN_A, { title: "First", updatedAt: "2026-11-13T10:00:00.000Z" }), null);
    if (first.kind !== "saved") throw new Error("the first save was not kept");
    const bLoaded = await loadedStamp(b, PLAN_A);

    // The clock steps back: the later save carries the earlier time.
    const second = await a.save(listFor(PLAN_A, { title: "Second", updatedAt: "2026-11-13T09:55:01.000Z" }), first.stamp);
    expect(second).toEqual({ kind: "saved", stamp: { revision: 2, updatedAt: "2026-11-13T09:55:01.000Z" } });

    // The other tab reads again: the copy stored is not the one it loaded.
    expect(await loadedStamp(b, PLAN_A)).not.toEqual(bLoaded);
    // And its save, from the copy it loaded, says it went over another's.
    expect((await b.save(listFor(PLAN_A, { title: "From B", updatedAt: "2026-11-13T09:55:10.000Z" }), bLoaded)).kind).toBe("saved-over-other");
  });

  it("the revision written is one more than the larger of the stored and the loaded", async () => {
    const { raw, a } = twoTabs();
    await raw.put(PLAN_A, listFor(PLAN_A, { revision: 5 }));
    // Never loaded, over a stored revision 5.
    expect(await a.save(listFor(PLAN_A, { title: "Ours" }), null)).toEqual({ kind: "saved-over-other", stamp: { revision: 6, updatedAt: NOW } });
    // Loaded a later revision than the one stored now.
    await raw.put(PLAN_A, listFor(PLAN_A, { revision: 2 }));
    expect(await a.save(listFor(PLAN_A, { title: "Ours" }), { revision: 6, updatedAt: NOW })).toEqual({
      kind: "saved-over-other",
      stamp: { revision: 7, updatedAt: NOW },
    });
  });
});

describe("guest list store: a list removed elsewhere is never written back", () => {
  it("answers removed-elsewhere and writes nothing when nothing is stored where a copy had been loaded", async () => {
    const { backend, a, b } = twoTabs();
    await a.save(listFor(PLAN_A, { guests: [guestAt(1, null, null)] }), null);
    const aLoaded = await loadedStamp(a, PLAN_A);
    await b.erase(PLAN_A);

    const put = vi.spyOn(backend, "put");
    const changed = listFor(PLAN_A, { title: "Typed since", guests: [guestAt(1, null, null)], updatedAt: "2026-11-13T10:01:00.000Z" });
    expect(await a.save(changed, aLoaded)).toEqual({ kind: "removed-elsewhere" });
    expect(put).not.toHaveBeenCalled();
    expect(await backend.get(PLAN_A)).toBeNull();
    expect(await a.open(PLAN_A)).toEqual({ kind: "new" });
  });

  it("stores a first save, when nothing is stored and no copy had been loaded", async () => {
    const { a, b } = twoTabs();
    await a.save(listFor(PLAN_A), null);
    await b.erase(PLAN_A);
    // A tab that holds no copy (it opened after the removal, or took the empty list) starts again at revision 1.
    expect(await b.save(listFor(PLAN_A, { title: "A new start" }), null)).toEqual({ kind: "saved", stamp: { revision: 1, updatedAt: NOW } });
  });

  it("puts no guest's name in that answer", async () => {
    const { a, b } = twoTabs();
    await a.save(listFor(PLAN_A), null);
    const aLoaded = await loadedStamp(a, PLAN_A);
    await b.erase(PLAN_A);
    const answer = await a.save(listFor(PLAN_A, { guests: [guestAt(1, null, null, CANARY)] }), aLoaded);
    expect(JSON.stringify(answer)).toBe('{"kind":"removed-elsewhere"}');
  });
});

describe("guest list store: a delete is of the list it was asked about", () => {
  it("removes nothing when another copy has been stored since, or a list where none was known", async () => {
    const { a, b } = twoTabs();
    await a.save(listFor(PLAN_A, { guests: [guestAt(1, null, null)] }), null);
    const asked = await loadedStamp(a, PLAN_A);
    const theirs = listFor(PLAN_A, { guests: [guestAt(1, null, null), guestAt(2, null, null)], updatedAt: "2026-11-13T10:05:00.000Z" });
    expect((await b.save(theirs, await loadedStamp(b, PLAN_A))).kind).toBe("saved");

    await a.erase(PLAN_A, asked);
    await a.erase(PLAN_A, null);
    expect(await a.open(PLAN_A)).toMatchObject({ kind: "ready", list: { guests: { length: 2 } } });

    await a.erase(PLAN_A, await loadedStamp(a, PLAN_A));
    expect(await a.open(PLAN_A)).toEqual({ kind: "new" });
  });
});

describe("guest list store: a save that gives way to another tab's copy", () => {
  const YIELD = { yieldToOther: true } as const;

  it("writes nothing over another's valid copy, and answers with that copy as open would return it", async () => {
    const { backend, a, b } = twoTabs();
    await a.save(listFor(PLAN_A, { title: "First" }), null);
    const aLoaded = await loadedStamp(a, PLAN_A);
    // The other tab changes the list: two guests on one seat, so that open must repair it.
    const table = { id: uuid(1), number: 1, name: "", seats: 4 };
    const theirs = listFor(PLAN_A, {
      title: "Theirs",
      tables: [table],
      guests: [guestAt(1, table.id, 2), guestAt(2, table.id, 2)],
      updatedAt: "2026-11-13T10:05:00.000Z",
    });
    expect((await b.save(theirs, await loadedStamp(b, PLAN_A))).kind).toBe("saved");
    const storedBefore = JSON.stringify(await backend.get(PLAN_A));

    const put = vi.spyOn(backend, "put");
    const mine = listFor(PLAN_A, { title: "Mine, from the older copy", paperVersion: 1, updatedAt: "2026-11-13T10:06:00.000Z" });
    const answer = await a.save(mine, aLoaded, YIELD);

    expect(put).not.toHaveBeenCalled();
    expect(JSON.stringify(await backend.get(PLAN_A))).toBe(storedBefore);
    const opened = await a.open(PLAN_A);
    if (opened.kind !== "ready") throw new Error("their copy is no longer stored");
    expect(opened.repaired).toBe(1);
    expect(answer).toEqual({ kind: "other-kept", list: opened.list });
  });

  it("gives way to a valid stored copy when the caller had loaded none", async () => {
    const { a, b } = twoTabs();
    await b.save(listFor(PLAN_A, { title: "Stored" }), null);
    const answer = await a.save(listFor(PLAN_A, { title: "Ours" }), null, YIELD);
    expect(answer.kind).toBe("other-kept");
    expect(answer.kind === "other-kept" ? answer.list.title : null).toBe("Stored");
  });

  it("saves as usual when the stored copy is the one the caller loaded", async () => {
    const { a } = twoTabs();
    await a.save(listFor(PLAN_A, { title: "First" }), null);
    const answer = await a.save(listFor(PLAN_A, { title: "Second" }), await loadedStamp(a, PLAN_A), YIELD);
    expect(answer).toEqual({ kind: "saved", stamp: { revision: 2, updatedAt: NOW } });
  });

  it("handles a stored value it cannot read, and nothing stored, as it does without the option", async () => {
    const { raw, a, b } = twoTabs();
    await raw.put(PLAN_A, { junk: true });
    expect((await a.save(listFor(PLAN_A), null, YIELD)).kind).toBe("saved-over-other");

    const aLoaded = await loadedStamp(a, PLAN_A);
    await b.erase(PLAN_A);
    expect(await a.save(listFor(PLAN_A, { title: "Again" }), aLoaded, YIELD)).toEqual({ kind: "removed-elsewhere" });
    expect(await a.save(listFor(PLAN_A, { title: "A new start" }), null, YIELD)).toEqual({ kind: "saved", stamp: { revision: 1, updatedAt: NOW } });
  });

  it("without the option, another's copy is still written over and the answer says so", async () => {
    const { a, b } = twoTabs();
    await a.save(listFor(PLAN_A), null);
    const aLoaded = await loadedStamp(a, PLAN_A);
    await b.save(listFor(PLAN_A, { title: "Theirs" }), await loadedStamp(b, PLAN_A));
    expect((await a.save(listFor(PLAN_A, { title: "Ours" }), aLoaded, { yieldToOther: false })).kind).toBe("saved-over-other");
  });
});

describe("guest list store: a list is checked before and after it is written", () => {
  it("does not write a list with an extra field, and keeps the earlier copy", async () => {
    const { raw, a } = twoTabs();
    const earlier = listFor(PLAN_A, { title: "Earlier" });
    expect((await a.save(earlier, null)).kind).toBe("saved");
    const withExtra = { ...listFor(PLAN_A, { title: "Later", updatedAt: "2026-11-14T10:00:00.000Z" }), dirty: true };
    expect(await a.save(withExtra, await loadedStamp(a, PLAN_A))).toEqual({ kind: "not-kept" });
    expect((await raw.get(PLAN_A))?.value).toEqual({ ...earlier, revision: 1 });
  });

  it("does not write 601 guests, and keeps the earlier copy", async () => {
    const { raw, a } = twoTabs();
    const earlier = listFor(PLAN_A, { guests: manyGuests(600) });
    expect((await a.save(earlier, null)).kind).toBe("saved");
    const tooMany = listFor(PLAN_A, { guests: manyGuests(601), updatedAt: "2026-11-14T10:00:00.000Z" });
    expect(await a.save(tooMany, await loadedStamp(a, PLAN_A))).toEqual({ kind: "not-kept" });
    expect((await raw.get(PLAN_A))?.value).toEqual({ ...earlier, revision: 1 });
  });

  it("stores the parsed value with its revision, and leaves the argument as it was", async () => {
    const { raw, a } = twoTabs();
    const given = listFor(PLAN_A);
    await a.save(given, null);
    const kept = (await raw.get(PLAN_A))?.value;
    expect(kept).toEqual({ ...given, revision: 1 });
    expect(kept).not.toBe(given);
    expect(given.revision).toBe(0);
  });

  it("says not-kept when reading works and writing refuses", async () => {
    const backend = memoryBackend();
    const s = createGuestListStore(withBackend<unknown>(readOnlyBackend(backend)));
    expect(await s.open(PLAN_A)).toEqual({ kind: "new" });
    expect(await s.save(listFor(PLAN_A), null)).toEqual({ kind: "not-kept" });
  });

  it("says not-kept when a put resolves but stores nothing", async () => {
    const s = createGuestListStore(withBackend<unknown>(forgetfulBackend(memoryBackend())));
    expect(await s.save(listFor(PLAN_A), null)).toEqual({ kind: "not-kept" });
  });

  it("says not-kept when a put resolves but stores something else", async () => {
    const other = listFor(PLAN_A, { title: "Other", updatedAt: "2026-01-01T00:00:00.000Z" });
    const s = createGuestListStore(
      withBackend<unknown>(substitutingBackend(memoryBackend(), other)),
    );
    expect(await s.save(listFor(PLAN_A), null)).toEqual({ kind: "not-kept" });
  });

  it("says not-kept unless the copy read back carries both the revision and the time written", async () => {
    /** A valid stored list that is not the one written, as the device wraps it. */
    const kept = (list: GuestList): unknown => ({ storedAt: NOW, value: list });
    // The right time, another revision.
    const otherRevision = createGuestListStore(
      withBackend<unknown>(substitutingBackend(memoryBackend(), kept(listFor(PLAN_A, { title: "Other", revision: 9 })))),
    );
    expect(await otherRevision.save(listFor(PLAN_A), null)).toEqual({ kind: "not-kept" });
    // The right revision, another time.
    const otherTime = createGuestListStore(
      withBackend<unknown>(substitutingBackend(memoryBackend(), kept(listFor(PLAN_A, { revision: 1, updatedAt: "2026-01-01T00:00:00.000Z" })))),
    );
    expect(await otherTime.save(listFor(PLAN_A), null)).toEqual({ kind: "not-kept" });
    // The very copy written is kept.
    const same = createGuestListStore(
      withBackend<unknown>(substitutingBackend(memoryBackend(), kept(listFor(PLAN_A, { revision: 1 })))),
    );
    expect(await same.save(listFor(PLAN_A), null)).toEqual({ kind: "saved", stamp: { revision: 1, updatedAt: NOW } });
  });
});

describe("guest list store: erase", () => {
  it("erase removes the list and only that list", async () => {
    const s = store();
    await s.save(listFor(PLAN_A), null);
    await s.save(listFor(PLAN_B), null);
    await s.erase(PLAN_A);
    expect(await s.open(PLAN_A)).toEqual({ kind: "new" });
    expect((await s.open(PLAN_B)).kind).toBe("ready");
  });

  it("erase removes a value it cannot read, and erasing nothing is fine", async () => {
    const { raw, a } = twoTabs();
    await raw.put(PLAN_A, { junk: true });
    await a.erase(PLAN_A);
    expect(await a.open(PLAN_A)).toEqual({ kind: "new" });
    await expect(a.erase(PLAN_B)).resolves.toBeUndefined();
  });
});

describe("guest list store: sweep", () => {
  it("sweeps a list 30 days after its event and 90 days after its last change, and nothing sooner", async () => {
    const s = store();
    // Event 2027-06-13: removed from 2027-07-13 00:00 UTC.
    await s.save(listFor(PLAN_A, { eventDate: "2027-06-13" }), null);
    // No date, last change 2027-01-01 10:00 UTC: removed from 2027-04-01 00:00 UTC.
    await s.save(listFor(PLAN_B, { updatedAt: "2027-01-01T10:00:00.000Z" }), null);

    expect(await s.sweep(Date.parse("2027-03-31T23:59:59.999Z"))).toEqual([]);
    expect(await s.sweep(Date.parse("2027-04-01T00:00:00Z"))).toEqual([PLAN_B]);
    expect(await s.open(PLAN_B)).toEqual({ kind: "new" });
    expect((await s.open(PLAN_A)).kind).toBe("ready");

    expect(await s.sweep(Date.parse("2027-07-12T23:59:59.999Z"))).toEqual([]);
    expect(await s.sweep(Date.parse("2027-07-13T00:00:00Z"))).toEqual([PLAN_A]);
    expect(await s.open(PLAN_A)).toEqual({ kind: "new" });
  });

  it("answers the plan of every list it removed, and of none it could not remove", async () => {
    const backend = memoryBackend();
    const s = createGuestListStore(withBackend<unknown>(backend));
    await s.save(listFor(PLAN_A, { eventDate: "2027-06-13" }), null);
    await s.save(listFor(PLAN_B, { eventDate: "2027-06-13" }), null);
    expect([...await s.sweep(Date.parse("2028-01-01T00:00:00Z"))].sort()).toEqual([PLAN_A, PLAN_B].sort());

    // A list past its day that storage refuses to remove is not answered: it is still kept.
    await s.save(listFor(PLAN_A, { eventDate: "2027-06-13" }), null);
    const readOnly = createGuestListStore(withBackend<unknown>(readOnlyBackend(backend)));
    expect(await readOnly.sweep(Date.parse("2028-01-01T00:00:00Z"))).toEqual([]);
    expect((await s.open(PLAN_A)).kind).toBe("ready");
  });

  it("leaves a value it cannot read alone until 90 days after it was last stored, then removes it", async () => {
    const { backend, a } = twoTabs();
    // Stored on 1 August 2026: 90 days later is 30 October.
    await backend.put(PLAN_A, { storedAt: "2026-08-01T00:00:00.000Z", value: { junk: true } });
    expect(await a.sweep(Date.parse("2026-10-29T23:59:59.999Z"))).toEqual([]);
    expect(await backend.get(PLAN_A)).not.toBeNull();
    // No name kept in this browser outlives the rule because the value holding it cannot be read.
    expect(await a.sweep(Date.parse("2026-10-30T00:00:00.000Z"))).toEqual([PLAN_A]);
    expect(await backend.get(PLAN_A)).toBeNull();
  });

  it("never removes a value it cannot read when the time it was stored cannot be read either", async () => {
    const { backend, a } = twoTabs();
    await backend.put(PLAN_A, { storedAt: "not a time", value: { junk: true } });
    expect(await a.sweep(Date.parse("2099-01-01T00:00:00Z"))).toEqual([]);
    expect(await backend.get(PLAN_A)).not.toBeNull();
  });
});

describe("guest list store: a save over another tab's copy never lowers the paper's version", () => {
  const PRINTED_AT = "2026-11-13T10:00:00.000Z";

  /** Both tabs hold version 3, changed since its print; tab A then prints it as version 4 and saves. */
  async function aPrintsWhileBHoldsTheOlderCopy(): Promise<{ readonly a: GuestListStore; readonly b: GuestListStore; readonly base: GuestList; readonly bLoaded: Stamp }> {
    const { a, b } = twoTabs();
    const base = listFor(PLAN_A, { paperVersion: 3, changedSincePrint: true, printedAt: "2026-11-10T09:00:00.000Z" });
    const first = await a.save(base, null);
    if (first.kind !== "saved") throw new Error("the first save was not kept");
    const printed = await a.save({ ...base, paperVersion: 4, changedSincePrint: false, printedAt: PRINTED_AT, updatedAt: PRINTED_AT }, first.stamp);
    expect(printed.kind).toBe("saved");
    return { a, b, base, bLoaded: first.stamp };
  }

  it("keeps the stored copy's larger version and its print day, marks the list changed since, and answers with what it wrote", async () => {
    const { a, b, base, bLoaded } = await aPrintsWhileBHoldsTheOlderCopy();
    // Tab B, which loaded the copy before the print, saves a change over the printed one.
    const over = await b.save({ ...base, title: "Changed in B", updatedAt: "2026-11-13T10:00:01.000Z" }, bLoaded);
    if (over.kind !== "saved-over-other") throw new Error("the save did not go over the other tab's copy");
    expect(over.paper).toEqual({ paperVersion: 4, printedAt: PRINTED_AT, changedSincePrint: true });

    const kept = await a.open(PLAN_A);
    if (kept.kind !== "ready") throw new Error("nothing is kept");
    // B's content stands; the number of the sheet that went out is not given back.
    expect([kept.list.title, kept.list.paperVersion, kept.list.printedAt, kept.list.changedSincePrint])
      .toEqual(["Changed in B", 4, PRINTED_AT, true]);
  });

  it("a copy printed under the same number at another moment is another sheet: the list is written as changed since that print, and the next print takes the next number", async () => {
    const { a, b, base, bLoaded } = await aPrintsWhileBHoldsTheOlderCopy();
    // Tab B, from the copy before A's print, prints version 4 itself a minute later, and saves over A's copy.
    const ours = {
      ...base,
      title: "Printed in B",
      paperVersion: 4,
      changedSincePrint: false,
      printedAt: "2026-11-13T10:01:00.000Z",
      updatedAt: "2026-11-13T10:01:00.000Z",
    };
    const over = await b.save(ours, bLoaded);
    if (over.kind !== "saved-over-other") throw new Error("the save did not go over the other tab's copy");
    // The answer carries the record written, for the page to take up.
    expect(over.paper).toEqual({ paperVersion: 4, printedAt: PRINTED_AT, changedSincePrint: true });

    const kept = await a.open(PLAN_A);
    if (kept.kind !== "ready") throw new Error("nothing is kept");
    // B's content stands. Number 4 is on A's sheet as well, which was not this list: changed since that print.
    expect([kept.list.title, kept.list.paperVersion, kept.list.printedAt, kept.list.changedSincePrint])
      .toEqual(["Printed in B", 4, PRINTED_AT, true]);
    // So the next print of the list is version 5, a number neither sheet has.
    expect(markPrinted(kept.list, "2026-11-13T10:02:00.000Z").paperVersion).toBe(5);
  });

  it("tells another tab's sheet from this list's own: a larger number, or the same number printed at another moment", () => {
    const at = (paperVersion: number, printedAt: string | null) => ({ paperVersion, printedAt });
    const LATER = "2026-11-13T10:01:00.000Z";
    expect(anotherSheet(at(5, PRINTED_AT), at(4, LATER))).toBe(true);
    expect(anotherSheet(at(4, PRINTED_AT), at(4, LATER))).toBe(true);
    // The same number at the same moment is the same sheet, and a smaller number is an earlier one.
    expect(anotherSheet(at(4, PRINTED_AT), at(4, PRINTED_AT))).toBe(false);
    expect(anotherSheet(at(3, PRINTED_AT), at(4, LATER))).toBe(false);
    // A copy never printed has no sheet.
    expect(anotherSheet(at(0, null), at(0, null))).toBe(false);
    expect(anotherSheet(at(0, PRINTED_AT), at(0, null))).toBe(false);
    expect(anotherSheet(at(1, PRINTED_AT), at(0, null))).toBe(true);
  });

  it("leaves this tab's print record as it is when its version is the larger, or it is the same sheet (the same number, printed at the same moment)", async () => {
    const { a, b, base, bLoaded } = await aPrintsWhileBHoldsTheOlderCopy();
    const ours = { ...base, paperVersion: 5, changedSincePrint: false, printedAt: "2026-11-13T11:00:00.000Z", updatedAt: "2026-11-13T11:00:00.000Z" };
    const larger = await b.save(ours, bLoaded);
    if (larger.kind !== "saved-over-other") throw new Error("the save did not go over the other tab's copy");
    expect(larger.paper).toBeUndefined();
    const kept = await a.open(PLAN_A);
    expect(kept.kind === "ready" ? [kept.list.paperVersion, kept.list.printedAt, kept.list.changedSincePrint] : null)
      .toEqual([5, "2026-11-13T11:00:00.000Z", false]);

    const same = await a.save({ ...ours, paperVersion: 5, title: "A again", updatedAt: "2026-11-13T12:00:00.000Z" }, null);
    if (same.kind !== "saved-over-other") throw new Error("the save did not go over the other tab's copy");
    expect(same.paper).toBeUndefined();
  });

  it("a save over the very copy this tab loaded carries nothing forward", async () => {
    const { a } = twoTabs();
    const first = await a.save(listFor(PLAN_A, { paperVersion: 4, printedAt: PRINTED_AT }), null);
    if (first.kind !== "saved") throw new Error("the first save was not kept");
    // An undo here can take the page's list back before a print; that is this tab's own doing.
    const second = await a.save(listFor(PLAN_A, { paperVersion: 4, printedAt: PRINTED_AT, title: "Later" }), first.stamp);
    expect(second.kind === "saved" ? second.paper : "not saved").toBeUndefined();
  });
});

describe("guest list store: sweep fails safe", () => {
  afterEach(() => {
    vi.doUnmock("../model.js");
    vi.resetModules();
  });

  it("leaves a list whose removal day cannot be worked out, and still sweeps the rest", async () => {
    const s = store();
    // 30 days after 9999-12-31 is past the last date a JavaScript Date holds.
    await s.save(listFor(PLAN_A, { eventDate: "9999-12-31" }), null);
    await s.save(listFor(PLAN_B, { updatedAt: "2027-01-01T10:00:00.000Z" }), null);
    expect(await s.sweep(Date.parse("2099-01-01T00:00:00Z"))).toEqual([PLAN_B]);
    expect((await s.open(PLAN_A)).kind).toBe("ready");
    expect(await s.open(PLAN_B)).toEqual({ kind: "new" });
  });

  it("leaves a list when the removal day is not a date", async () => {
    vi.resetModules();
    vi.doMock("../model.js", async (importOriginal) => {
      const original = await importOriginal<typeof import("../model.js")>();
      return { ...original, deleteAfter: () => ({ dateIso: "not-a-date", rule: "event" as const }) };
    });
    const { createGuestListStore: make } = await import("../store.js");
    const s = make(withBackend<unknown>(memoryBackend()));
    await s.save(listFor(PLAN_A), null);
    expect(await s.sweep(Date.parse("2099-01-01T00:00:00Z"))).toEqual([]);
    expect((await s.open(PLAN_A)).kind).toBe("ready");
  });
});

describe("guestListStore on a device without IndexedDB", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetModules();
  });

  it("keeps nothing and says so: this browser has no storage, which is not a read that failed", async () => {
    vi.resetModules();
    vi.stubGlobal("indexedDB", undefined);
    const { guestListStore } = await import("../store.js");
    const s = guestListStore();
    expect(await s.open(PLAN_A)).toEqual({ kind: "no-storage" });
    expect(await s.save(listFor(PLAN_A), null)).toEqual({ kind: "not-kept" });
    expect(await s.sweep(Date.parse("2099-01-01T00:00:00Z"))).toEqual([]);
    await expect(s.erase(PLAN_A)).resolves.toBeUndefined();
    expect(guestListStore()).toBe(s);
  });
});

describe("guest list store: no name in anything it raises or returns", () => {
  it("no error it raises or returns holds a guest's name", async () => {
    const collected: string[] = [];
    const note = (value: unknown): void => {
      collected.push(JSON.stringify(value));
    };
    const named = listFor(PLAN_A, { guests: [guestAt(1, null, null, CANARY)] });

    // Storage refuses, with a message that carries the name.
    const refusing = createGuestListStore(withBackend<unknown>(refusingBackend()));
    note(await refusing.open(PLAN_A));
    note(await refusing.save(named, null));
    note(await refusing.sweep(0));
    try {
      await refusing.erase(PLAN_A);
      collected.push("erase returned");
    } catch (error) {
      collected.push(String(error));
    }

    // A stored value that is not a list, with the name inside it.
    const { raw, a } = twoTabs();
    await raw.put(PLAN_A, { guests: [{ name: CANARY, extra: CANARY }] });
    note(await a.open(PLAN_A));
    note(await a.sweep(Date.parse("2099-01-01T00:00:00Z")));

    // A newer copy holding the name.
    const { a: tabA, b: tabB } = twoTabs();
    await tabB.save(named, null);
    note(await tabA.save(named, null));

    // A list that fails the check on save, with the name inside it.
    const withExtra = { ...named, extra: CANARY };
    note(await tabA.save(withExtra, null));
    note(await tabA.save(listFor(PLAN_A, { guests: [...manyGuests(600), guestAt(601, null, null, CANARY)] }), null));

    // Reading works, writing refuses with the name in the message.
    const readOnly = createGuestListStore(withBackend<unknown>(readOnlyBackend(memoryBackend())));
    note(await readOnly.save(named, null));

    // A put that resolves and keeps nothing.
    const forgetful = createGuestListStore(withBackend<unknown>(forgetfulBackend(memoryBackend())));
    note(await forgetful.save(named, null));

    expect(collected.length).toBeGreaterThanOrEqual(11);
    for (const text of collected) expect(text).not.toContain(CANARY);
  });
});

// ---------------------------------------------------------------------------
// One at a time: a save's read, write and read-back, a delete and a sweep each
// run alone, across every tab of the browser.
// ---------------------------------------------------------------------------

describe("guest list store: a save, a delete and a sweep run one at a time across tabs", () => {
  /** The browser's lock, as two tabs share it: whoever asks second waits for the first to finish. */
  function sharedLock(): Exclusive {
    let last: Promise<unknown> = Promise.resolve();
    return <T>(work: (guarded: boolean) => Promise<T>) => {
      const held = (): Promise<T> => work(true);
      const run = last.then(held, held);
      last = run.catch(() => undefined);
      return run.then((value) => ({ ran: true as const, value }));
    };
  }

  it("a delete asked for while another tab's save is between its read and its write waits, so the names do not come back", async () => {
    const backend = memoryBackend();
    const lock = sharedLock();
    const a = createGuestListStore(withBackend<unknown>(backend), lock);
    // Tab B's device holds one read open until told to go on.
    let hold = false;
    let release: () => void = () => undefined;
    const held = new Promise<void>((resolve) => { release = resolve; });
    const slow: CacheBackend = {
      ...backend,
      get: async (key) => {
        const value = await backend.get(key);
        if (hold) {
          hold = false;
          await held;
        }
        return value;
      },
    };
    const b = createGuestListStore(withBackend<unknown>(slow), lock);
    const first = await b.save(listFor(PLAN_A, { guests: [guestAt(1, null, null, "Ada Canary")] }), null);
    if (first.kind !== "saved") throw new Error("the first save was not kept");

    // B saves a change; while its read is held open, A deletes the list.
    hold = true;
    const saving = b.save(listFor(PLAN_A, { guests: [guestAt(1, null, null, "Ada Canary")], title: "Changed" }), first.stamp);
    const deleting = a.erase(PLAN_A);
    release();
    const saved = await saving;
    await deleting;

    // The save finished first and the delete then removed what it wrote: nothing is stored.
    if (saved.kind !== "saved") throw new Error("the save was not kept");
    expect(await backend.get(PLAN_A)).toBeNull();
    // B's next save finds the list gone, and writes nothing.
    expect((await b.save(listFor(PLAN_A, { title: "Again" }), saved.stamp)).kind).toBe("removed-elsewhere");
    expect(await backend.get(PLAN_A)).toBeNull();
  });

  it("asks the browser for its lock by one fixed name where it has one, and still does its work where the request is refused", async () => {
    const names: string[] = [];
    let refuse = false;
    const locks = {
      request: (name: string, _options: unknown, work: () => Promise<unknown>): Promise<unknown> => {
        names.push(name);
        return refuse ? Promise.reject(new Error("refused")) : work();
      },
    };
    Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
    try {
      const s = store();
      expect((await s.save(listFor(PLAN_A), null)).kind).toBe("saved");
      await s.sweep(Date.parse(NOW));
      await s.erase(PLAN_A);
      expect(names).toEqual(["venviewer-guest-lists", "venviewer-guest-lists", "venviewer-guest-lists"]);
      expect((await s.open(PLAN_A)).kind).toBe("new");

      refuse = true;
      expect((await s.save(listFor(PLAN_A), null)).kind).toBe("saved");
      expect((await s.open(PLAN_A)).kind).toBe("ready");
    } finally {
      Reflect.deleteProperty(navigator, "locks");
    }
  });
});

describe("guest list store: a lock that is never let go does not hold the page up", () => {
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, "locks");
  });

  it("waits for the lock no longer than its bound, then answers that another tab is busy, and writes nothing", async () => {
    vi.useFakeTimers();
    let asked = 0;
    const locks = {
      // Another tab holds the lock and never lets go: the request ends only when it is given up.
      request: (_name: string, options: { readonly signal: AbortSignal }, _work: () => Promise<unknown>): Promise<unknown> =>
        new Promise((_resolve, reject) => {
          asked += 1;
          options.signal.addEventListener("abort", () => { reject(new Error("given up")); });
        }),
    };
    Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
    const s = store();
    const answers: string[] = [];
    void s.save(listFor(PLAN_A), null).then((saved) => { answers.push(saved.kind); });

    await vi.advanceTimersByTimeAsync(LOCK_WAIT_MS - 1);
    expect(asked).toBe(1);
    expect(answers).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    vi.useRealTimers();
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    // Nothing was written: writing without the lock is how a deleted list came back.
    expect(answers).toEqual(["busy"]);
    expect((await s.open(PLAN_A)).kind).toBe("new");
  });
});

// ---------------------------------------------------------------------------
// A request for the lock that the browser drops (it rejects, with no grant and
// before the bound) is asked once more before any work is done without the
// lock. Only a browser that refuses twice works unguarded.
// ---------------------------------------------------------------------------

describe("guest list store: a lock request the browser drops is asked once more", () => {
  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, "locks");
  });

  /** A device that notes, at each read and each write, whether the browser's lock was held at that moment. */
  function watchedDevice(holding: () => boolean): { readonly backend: CacheBackend; readonly reads: boolean[]; readonly puts: boolean[] } {
    const inner = memoryBackend();
    const reads: boolean[] = [];
    const puts: boolean[] = [];
    const backend: CacheBackend = {
      ...inner,
      get: (key) => {
        reads.push(holding());
        return inner.get(key);
      },
      put: (key, value) => {
        puts.push(holding());
        return inner.put(key, value);
      },
    };
    return { backend, reads, puts };
  }

  /**
   * The browser's locks, answering each request in turn: "dropped" rejects it
   * without ever calling the work (as WebKit does to a pending request when it
   * suspends the page), "granted" runs the work and holds the lock until it
   * has settled, "held" leaves it waiting on another tab until it is given up.
   */
  function locksAnswering(answers: readonly ("dropped" | "granted" | "held")[]): {
    readonly asked: () => number;
    readonly holding: () => boolean;
    readonly signals: AbortSignal[];
  } {
    let asked = 0;
    let held = false;
    const signals: AbortSignal[] = [];
    const locks = {
      request: (_name: string, options: { readonly signal: AbortSignal }, work: () => Promise<unknown>): Promise<unknown> => {
        const answer = answers[asked];
        asked += 1;
        signals.push(options.signal);
        if (answer === "granted") {
          held = true;
          return work().finally(() => { held = false; });
        }
        if (answer === "held") {
          return new Promise((_resolve, reject) => {
            options.signal.addEventListener("abort", () => { reject(new Error("given up")); });
          });
        }
        return Promise.reject(new Error("dropped"));
      },
    };
    Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
    return { asked: () => asked, holding: () => held, signals };
  }

  it("asks again when the first request is rejected with no grant, and does its work once, under the second", async () => {
    const lock = locksAnswering(["dropped", "granted"]);
    const device = watchedDevice(lock.holding);
    const s = createGuestListStore(withBackend<unknown>(device.backend));

    expect((await s.save(listFor(PLAN_A, { title: "Kept under the lock" }), null)).kind).toBe("saved");
    expect(lock.asked()).toBe(2);
    // One save: its read, its one write and its read-back, each made while the lock was held.
    expect(device.reads).toEqual([true, true]);
    expect(device.puts).toEqual([true]);
    // The second request had a signal of its own, not the first one's.
    expect(lock.signals[1]).not.toBe(lock.signals[0]);
    expect(lock.signals[1]?.aborted).toBe(false);
  });

  it("does its work once, unguarded, only when the browser rejects the request twice", async () => {
    const lock = locksAnswering(["dropped", "dropped"]);
    const device = watchedDevice(lock.holding);
    const s = createGuestListStore(withBackend<unknown>(device.backend));

    expect((await s.save(listFor(PLAN_A), null)).kind).toBe("saved");
    expect(lock.asked()).toBe(2);
    expect(device.reads).toEqual([false, false]);
    expect(device.puts).toEqual([false]);
    expect((await s.open(PLAN_A)).kind).toBe("ready");
  });

  it("does not ask again after waiting out the bound: the work is never started, and the answer is busy", async () => {
    vi.useFakeTimers();
    const lock = locksAnswering(["held", "granted"]);
    const device = watchedDevice(lock.holding);
    const s = createGuestListStore(withBackend<unknown>(device.backend));
    const answers: string[] = [];
    void s.save(listFor(PLAN_A), null).then((saved) => { answers.push(saved.kind); });

    await vi.advanceTimersByTimeAsync(LOCK_WAIT_MS);
    expect(answers).toEqual(["busy"]);
    expect(lock.asked()).toBe(1);
    // However long after: no second request, and nothing read or written.
    await vi.advanceTimersByTimeAsync(2 * LOCK_WAIT_MS);
    expect(lock.asked()).toBe(1);
    expect(device.reads).toEqual([]);
    expect(device.puts).toEqual([]);
  });

  it("gives the second request a bound of its own: when another tab still holds the lock after it, the answer is busy and nothing is written", async () => {
    vi.useFakeTimers();
    const lock = locksAnswering(["dropped", "held"]);
    const device = watchedDevice(lock.holding);
    const s = createGuestListStore(withBackend<unknown>(device.backend));
    const answers: string[] = [];
    void s.save(listFor(PLAN_A), null).then((saved) => { answers.push(saved.kind); });

    await vi.advanceTimersByTimeAsync(LOCK_WAIT_MS - 1);
    expect(lock.asked()).toBe(2);
    expect(answers).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(answers).toEqual(["busy"]);
    expect(lock.asked()).toBe(2);
    expect(device.reads).toEqual([]);
    expect(device.puts).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// What the whole fix rests on: the store's own asking of the browser holds the
// lock until the work has settled. These go through the default `exclusive`
// (two stores over one device, no stand-in for it) and a browser's locks that
// queue: were the lock let go as soon as the work had started, the delete
// would land inside the save.
// ---------------------------------------------------------------------------

describe("guest list store: the browser's lock is held until the work has settled", () => {
  const LOCK = "venviewer-guest-lists";

  afterEach(() => {
    vi.useRealTimers();
    Reflect.deleteProperty(navigator, "locks");
  });

  /**
   * The browser's locks as its tabs share them. One holder a name; the rest
   * wait in the order they asked. A lock is let go only when the promise its
   * callback returned has settled (at once, when it returned none). A signal
   * is honoured only before the grant: after it, giving up changes nothing.
   * `heldByAnotherTab` takes the lock now and answers how to let it go.
   */
  function queueingLocks(): { readonly heldByAnotherTab: (name: string) => () => void } {
    const held = new Set<string>();
    const lines = new Map<string, (() => void)[]>();
    const letGo = (name: string): void => {
      held.delete(name);
      lines.get(name)?.shift()?.();
    };
    const locks = {
      request: (name: string, options: { readonly signal: AbortSignal }, callback: () => unknown): Promise<unknown> =>
        new Promise<unknown>((resolve, reject) => {
          const line = lines.get(name) ?? [];
          lines.set(name, line);
          let granted = false;
          const start = (): void => {
            granted = true;
            held.add(name);
            void Promise.resolve().then(callback).then(
              (value) => {
                letGo(name);
                resolve(value);
              },
              () => {
                letGo(name);
                reject(new Error("the work rejected"));
              },
            );
          };
          options.signal.addEventListener("abort", () => {
            if (granted) return;
            line.splice(line.indexOf(start), 1);
            reject(new Error("given up before the grant"));
          });
          if (held.has(name)) line.push(start);
          else start();
        }),
    };
    Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
    const heldByAnotherTab = (name: string): (() => void) => {
      let finish: () => void = () => undefined;
      void locks.request(name, { signal: new AbortController().signal }, () => new Promise<void>((resolve) => { finish = resolve; }));
      return () => { finish(); };
    };
    return { heldByAnotherTab };
  }

  it("a delete asked for while another tab's save is between its read and its write waits for that save, so the names do not come back", async () => {
    queueingLocks();
    const backend = memoryBackend();
    /** What reached the device, in order. */
    const order: string[] = [];
    // Tab A's device notes when its delete reaches the store.
    const a = createGuestListStore(withBackend<unknown>({
      ...backend,
      delete: async (key) => {
        order.push("delete");
        await backend.delete(key);
      },
    }));
    // Tab B's device holds one read open until told to go on, and notes its writes.
    let hold = false;
    let release: () => void = () => undefined;
    const reading = new Promise<void>((resolve) => { release = resolve; });
    const b = createGuestListStore(withBackend<unknown>({
      ...backend,
      get: async (key) => {
        const value = await backend.get(key);
        if (hold) {
          hold = false;
          order.push("read held open");
          await reading;
        }
        return value;
      },
      put: async (key, value) => {
        order.push("write");
        await backend.put(key, value);
      },
    }));
    const first = await b.save(listFor(PLAN_A, { guests: [guestAt(1, null, null, "Ada Canary")] }), null);
    if (first.kind !== "saved") throw new Error("the first save was not kept");
    order.length = 0;

    // B saves a change; while its read is held open, A deletes the list.
    hold = true;
    const saving = b.save(listFor(PLAN_A, { guests: [guestAt(1, null, null, "Ada Canary")], title: "Changed" }), first.stamp);
    const deleting = a.erase(PLAN_A);
    // Every step that can be taken has been: a delete not held off by the lock would have reached the device by now.
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    expect(order).toEqual(["read held open"]);
    release();
    const saved = await saving;
    await deleting;

    // The save finished first, and the delete then removed what it wrote: nothing is stored.
    expect(order).toEqual(["read held open", "write", "delete"]);
    if (saved.kind !== "saved") throw new Error("the save was not kept");
    expect(await backend.get(PLAN_A)).toBeNull();
    // B's next save finds the list gone, and writes nothing.
    expect((await b.save(listFor(PLAN_A, { title: "Again" }), saved.stamp)).kind).toBe("removed-elsewhere");
    expect(await backend.get(PLAN_A)).toBeNull();
  });

  it("does its work when the lock is granted after a wait shorter than the bound, and gives up nothing afterwards", async () => {
    vi.useFakeTimers();
    const { heldByAnotherTab } = queueingLocks();
    const backend = memoryBackend();
    const s = createGuestListStore(withBackend<unknown>(backend));
    const otherTabFinishes = heldByAnotherTab(LOCK);
    const answers: string[] = [];
    void s.save(listFor(PLAN_A), null).then((saved) => { answers.push(saved.kind); });

    // Just inside the bound, the other tab still holds the lock: nothing has been done.
    await vi.advanceTimersByTimeAsync(LOCK_WAIT_MS - 1);
    expect(answers).toEqual([]);
    expect(await backend.get(PLAN_A)).toBeNull();

    otherTabFinishes();
    await vi.advanceTimersByTimeAsync(0);
    expect(answers).toEqual(["saved"]);
    // The bound went with the grant: no timer is left, and nothing is given up later.
    expect(vi.getTimerCount()).toBe(0);
    await vi.advanceTimersByTimeAsync(2 * LOCK_WAIT_MS);
    expect(answers).toEqual(["saved"]);
    expect((await s.open(PLAN_A)).kind).toBe("ready");
  });
});

// ---------------------------------------------------------------------------
// Nothing is removed on the strength of an earlier read. The sweep, and the
// removal of a value that cannot be read, compare and delete in one step of
// the store, so a list another tab stored in between stays, lock or no lock.
// ---------------------------------------------------------------------------

describe("guest list store: nothing is removed on the strength of an earlier read", () => {
  /** No lock at all, as in a browser without one: the store's own steps must be enough. */
  const unguarded: Exclusive = async (work) => ({ ran: true, value: await work(false) });

  /** A device on which `between` runs just after its lists are read: what another tab does between a sweep's read and its delete. */
  function listThenBetween(inner: CacheBackend, between: () => Promise<void>): CacheBackend {
    return {
      ...inner,
      list: async () => {
        const rows = await inner.list();
        await between();
        return rows;
      },
    };
  }

  afterEach(() => {
    Reflect.deleteProperty(navigator, "locks");
  });

  it("the sweep leaves a list another tab saved between its read and its delete, and does not answer it as removed", async () => {
    const backend = memoryBackend();
    const other = createGuestListStore(withBackend<unknown>(backend), unguarded);
    // No date, last changed on 1 January 2027: due from 1 April 2027.
    const first = await other.save(listFor(PLAN_A, { guests: [guestAt(1, null, null, "Ada Canary")], updatedAt: "2027-01-01T10:00:00.000Z" }), null);
    if (first.kind !== "saved") throw new Error("the first save was not kept");
    // A second list, due as well, that no tab touches.
    await other.save(listFor(PLAN_B, { updatedAt: "2027-01-01T10:00:00.000Z" }), null);

    const savedBetween: string[] = [];
    const sweeper = createGuestListStore(
      withBackend<unknown>(listThenBetween(backend, async () => {
        // The other tab keeps a change typed today, so the list is no longer due.
        const changed = listFor(PLAN_A, {
          guests: [guestAt(1, null, null, "Ada Canary"), guestAt(2, null, null, "Bea Example")],
          updatedAt: "2027-04-01T09:00:00.000Z",
        });
        savedBetween.push((await other.save(changed, first.stamp)).kind);
      })),
      unguarded,
    );

    expect(await sweeper.sweep(Date.parse("2027-04-01T09:00:01.000Z"))).toEqual([PLAN_B]);
    expect(savedBetween).toEqual(["saved"]);
    const kept = await other.open(PLAN_A);
    expect(kept.kind === "ready" ? kept.list.guests.map((g) => g.name) : null).toEqual(["Ada Canary", "Bea Example"]);
    expect(await other.open(PLAN_B)).toEqual({ kind: "new" });
  });

  it("the sweep removes only the very copy it read: a list still past its day, but saved again in between, waits for the next sweep", async () => {
    const backend = memoryBackend();
    const other = createGuestListStore(withBackend<unknown>(backend), unguarded);
    // Dated 13 June 2027: due from 13 July 2027, whatever is changed.
    const first = await other.save(listFor(PLAN_A, { eventDate: "2027-06-13" }), null);
    if (first.kind !== "saved") throw new Error("the first save was not kept");
    let saveBetween = true;
    const sweeper = createGuestListStore(
      withBackend<unknown>(listThenBetween(backend, async () => {
        if (!saveBetween) return;
        saveBetween = false;
        await other.save(listFor(PLAN_A, { eventDate: "2027-06-13", title: "Changed", updatedAt: "2027-07-14T09:00:00.000Z" }), first.stamp);
      })),
      unguarded,
    );

    expect(await sweeper.sweep(Date.parse("2027-07-14T09:00:01.000Z"))).toEqual([]);
    expect((await other.open(PLAN_A)).kind).toBe("ready");
    expect(await sweeper.sweep(Date.parse("2027-07-14T09:00:02.000Z"))).toEqual([PLAN_A]);
    expect(await other.open(PLAN_A)).toEqual({ kind: "new" });
  });

  it("the sweep leaves a list another tab saved over a value it could not read, between its read and its delete", async () => {
    const backend = memoryBackend();
    const other = createGuestListStore(withBackend<unknown>(backend), unguarded);
    // Stored on 1 August 2026 and not a list: due from 30 October 2026.
    await backend.put(PLAN_A, { storedAt: "2026-08-01T00:00:00.000Z", value: { junk: true } });
    const savedBetween: string[] = [];
    const sweeper = createGuestListStore(
      withBackend<unknown>(listThenBetween(backend, async () => {
        savedBetween.push((await other.save(listFor(PLAN_A, { guests: [guestAt(1, null, null, "Ada Canary")] }), null)).kind);
      })),
      unguarded,
    );

    expect(await sweeper.sweep(Date.parse("2026-10-30T00:00:00.000Z"))).toEqual([]);
    expect(savedBetween).toEqual(["saved-over-other"]);
    const kept = await other.open(PLAN_A);
    expect(kept.kind === "ready" ? kept.list.guests.map((g) => g.name) : null).toEqual(["Ada Canary"]);
  });

  it("removes a value it cannot read when asked to, and never a list", async () => {
    const { backend, raw, a } = twoTabs();
    await raw.put(PLAN_A, { junk: true });
    await a.eraseUnreadable(PLAN_A);
    expect(await backend.get(PLAN_A)).toBeNull();

    // A list is left exactly as it was, however it is asked.
    await a.save(listFor(PLAN_A, { guests: [guestAt(1, null, null, "Ada Canary")] }), null);
    const before = JSON.stringify(await backend.get(PLAN_A));
    await a.eraseUnreadable(PLAN_A);
    expect(JSON.stringify(await backend.get(PLAN_A))).toBe(before);

    // Nothing stored, and a device that refuses: neither rejects.
    await expect(a.eraseUnreadable(PLAN_B)).resolves.toBeUndefined();
    const refusing = createGuestListStore(withBackend<unknown>(refusingBackend()));
    await expect(refusing.eraseUnreadable(PLAN_A)).resolves.toBeUndefined();
  });

  it("removes nothing when another tab saves a list over the value just as the device is asked to delete it", async () => {
    const backend = memoryBackend();
    const other = createGuestListStore(withBackend<unknown>(backend), unguarded);
    await backend.put(PLAN_A, { storedAt: NOW, value: { junk: true } });
    // Whichever way the device is asked to delete, the other tab's save lands first.
    const between = async (): Promise<void> => {
      await other.save(listFor(PLAN_A, { guests: [guestAt(1, null, null, "Ada Canary")] }), null);
    };
    const racing: CacheBackend = {
      ...backend,
      delete: async (key) => {
        await between();
        await backend.delete(key);
      },
      deleteIf: async (key, matches) => {
        await between();
        return backend.deleteIf(key, matches);
      },
    };
    await createGuestListStore(withBackend<unknown>(racing), unguarded).eraseUnreadable(PLAN_A);
    const kept = await other.open(PLAN_A);
    expect(kept.kind === "ready" ? kept.list.guests.map((g) => g.name) : null).toEqual(["Ada Canary"]);
  });

  it("asks for the browser's lock to remove a value it cannot read, as a delete does", async () => {
    const names: string[] = [];
    const locks = {
      request: (name: string, _options: unknown, work: () => Promise<unknown>): Promise<unknown> => {
        names.push(name);
        return work();
      },
    };
    Object.defineProperty(navigator, "locks", { value: locks, configurable: true });
    const { raw, a } = twoTabs();
    await raw.put(PLAN_A, { junk: true });
    await a.eraseUnreadable(PLAN_A);
    expect(names).toEqual(["venviewer-guest-lists"]);
    expect(await a.open(PLAN_A)).toEqual({ kind: "new" });
  });

  it("a browser with no storage has nothing to remove", async () => {
    vi.resetModules();
    vi.stubGlobal("indexedDB", undefined);
    try {
      const { guestListStore } = await import("../store.js");
      await expect(guestListStore().eraseUnreadable(PLAN_A)).resolves.toBeUndefined();
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});

// ---------------------------------------------------------------------------
// A list kept by a later version of the kit, in a shape this version cannot
// read. A tab left open across a release still runs this code: it must never
// write over that list, or erase it for being unreadable.
// ---------------------------------------------------------------------------

describe("guest list store: a list kept by a later version of the kit", () => {
  /** What a later kit might keep: its own version, and a field this version does not know. */
  function keptByALaterKit(): Record<string, unknown> {
    return {
      ...listFor(PLAN_A, { guests: [guestAt(1, null, null, "Ada Canary")], revision: 5 }),
      version: LIST_VERSION + 1,
      courses: ["soup"],
    };
  }

  it("marks every list it saves with its own version, so a later kit can tell the same of this one", async () => {
    const { raw, a } = twoTabs();
    await a.save(listFor(PLAN_A), null);
    expect((await raw.get(PLAN_A))?.value).toMatchObject({ version: LIST_VERSION });
  });

  it("opens a list the earlier kit kept at version 1, and saves it back at this version with nothing lost", async () => {
    const { raw, a } = twoTabs();
    await raw.put(PLAN_A, { ...listFor(PLAN_A, { guests: [guestAt(1, null, null, "Ada Canary")], revision: 3 }), version: 1 });
    const opened = await a.open(PLAN_A);
    expect(opened.kind).toBe("ready");
    if (opened.kind !== "ready") return;
    expect(opened.list.guests.map((guest) => guest.name)).toEqual(["Ada Canary"]);
    expect((await a.save(opened.list, stampOf(opened.list))).kind).toBe("saved");
    expect((await raw.get(PLAN_A))?.value).toMatchObject({ version: LIST_VERSION, revision: 4, guests: [{ name: "Ada Canary" }] });
  });

  it("keeps a list holding a portrait, a shape and a plan link at a version the earlier kit leaves alone", async () => {
    // The version-1 kit read such a list as a value it cannot read and wrote over it, unless its version was above 1.
    const { raw, a } = twoTabs();
    const table = { id: uuid(1), number: 1, name: "", seats: 12, shape: "round" as const, planTableId: uuid(2) };
    await a.save(listFor(PLAN_A, { tables: [table], guests: [{ ...guestAt(1, table.id, 1, "Ada Canary"), photoId: uuid(3) }] }), null);
    const stored: unknown = (await raw.get(PLAN_A))?.value;
    const version: unknown = typeof stored === "object" && stored !== null && "version" in stored ? stored.version : null;
    expect(typeof version === "number" && version > 1).toBe(true);
  });

  it("opens as a value it cannot read, and is left in place", async () => {
    const { backend, raw, a } = twoTabs();
    await raw.put(PLAN_A, keptByALaterKit());
    const before = JSON.stringify(await backend.get(PLAN_A));
    expect(await a.open(PLAN_A)).toEqual({ kind: "unreadable" });
    expect(JSON.stringify(await backend.get(PLAN_A))).toBe(before);
  });

  it("is never written over by a save, whether or not the save gives way: nothing is written, and the answer is not-kept", async () => {
    const { backend, raw, a } = twoTabs();
    await raw.put(PLAN_A, keptByALaterKit());
    const before = JSON.stringify(await backend.get(PLAN_A));
    const put = vi.spyOn(backend, "put");

    const ours = listFor(PLAN_A, { title: "From the older tab" });
    expect(await a.save(ours, null)).toEqual({ kind: "not-kept" });
    expect(await a.save(ours, { revision: 4, updatedAt: NOW })).toEqual({ kind: "not-kept" });
    expect(await a.save(ours, { revision: 4, updatedAt: NOW }, { yieldToOther: true })).toEqual({ kind: "not-kept" });
    expect(put).not.toHaveBeenCalled();
    expect(JSON.stringify(await backend.get(PLAN_A))).toBe(before);
  });

  it("is never erased as a value that cannot be read", async () => {
    const { backend, raw, a } = twoTabs();
    await raw.put(PLAN_A, keptByALaterKit());
    const before = JSON.stringify(await backend.get(PLAN_A));
    await a.eraseUnreadable(PLAN_A);
    expect(JSON.stringify(await backend.get(PLAN_A))).toBe(before);
  });

  it("is still removed by the planner's own delete", async () => {
    const { backend, raw, a } = twoTabs();
    await raw.put(PLAN_A, keptByALaterKit());
    await a.erase(PLAN_A);
    expect(await backend.get(PLAN_A)).toBeNull();
  });

  it("a value that cannot be read and names no later version is replaced and erased as before", async () => {
    const { backend, raw, a } = twoTabs();
    for (const value of [{ junk: true }, { version: LIST_VERSION, junk: true }, { version: "2" }, { version: 0 }]) {
      await raw.put(PLAN_A, value);
      await a.eraseUnreadable(PLAN_A);
      expect(await backend.get(PLAN_A)).toBeNull();
      await raw.put(PLAN_A, value);
      expect((await a.save(listFor(PLAN_A), null)).kind).toBe("saved-over-other");
      await a.erase(PLAN_A);
    }
  });
});

const PORTRAIT = { bytes: new Uint8Array([1, 2, 3]), contentType: "image/webp" } as const;

/** The page takes up the plan's list as it stands, and with it the mark as read now. */
async function takenUp(store: GuestPhotoStore, planId: string): Promise<void> {
  store.adoptView(planId, await store.readView(planId));
}

/** Stores a portrait as a tab showing the plan's list does: the list taken up, then the portrait kept for that view. */
async function keep(store: GuestPhotoStore, planId: string, photoId: string, record: GuestPhotoRecord): Promise<boolean> {
  await takenUp(store, planId);
  return (await store.putForList(planId, photoId, record, store.viewOf(planId))) === "kept";
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A backend that passes everything to `inner`, but for what `over` gives. */
function through(inner: CacheBackend, over: Partial<CacheBackend>): CacheBackend {
  return {
    get: (key) => inner.get(key),
    put: (key, value) => inner.put(key, value),
    delete: (key) => inner.delete(key),
    deleteIf: (key, matches) => inner.deleteIf(key, matches),
    upsert: (key, compute) => inner.upsert(key, compute),
    list: () => inner.list(),
    deletePrefix: (prefix, mark) => inner.deletePrefix?.(prefix, mark) ?? Promise.resolve(),
    putUnless: (key, value, guardKey, refuse) => inner.putUnless?.(key, value, guardKey, refuse) ?? Promise.resolve(false),
    ...over,
  };
}

async function planRows(backend: CacheBackend, planId: string): Promise<readonly string[]> {
  return (await backend.list()).map((row) => row.key).filter((key) => key.startsWith(`${planId}:`));
}

describe("GuestPhotoStore and atomic retention sweep", () => {
  it("stores, reads, prunes and removes portraits only for the target plan", async () => {
    const photoStore = createGuestPhotoStore(withBackend<unknown>(memoryBackend()));
    const bytes = new Uint8Array([10, 20, 30, 40]);

    expect(await keep(photoStore, PLAN_A, uuid(1), { bytes, contentType: "image/webp" })).toBe(true);
    expect(await keep(photoStore, PLAN_A, uuid(2), { bytes, contentType: "image/jpeg" })).toBe(true);
    expect(await keep(photoStore, PLAN_B, uuid(3), { bytes, contentType: "image/webp" })).toBe(true);

    expect((await photoStore.get(PLAN_A, uuid(1)))?.contentType).toBe("image/webp");
    await photoStore.prunePlan(PLAN_A, new Set([uuid(1)]));
    expect(await photoStore.get(PLAN_A, uuid(1))).not.toBeNull();
    expect(await photoStore.get(PLAN_A, uuid(2))).toBeNull();
    expect(await photoStore.get(PLAN_B, uuid(3))).not.toBeNull();
  });

  it("a tidy-up with a cutoff keeps portraits the list uses and any stored since the cutoff, and removes the rest", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const photoStore = createGuestPhotoStore(withBackend<unknown>(memoryBackend()));
      const bytes = new Uint8Array([10, 20, 30]);
      vi.setSystemTime(new Date("2026-12-10T08:00:00.000Z"));
      await keep(photoStore, PLAN_A, uuid(21), { bytes, contentType: "image/webp" });
      await keep(photoStore, PLAN_A, uuid(22), { bytes, contentType: "image/webp" });
      // Stored a moment ago by another tab that has not yet saved the list naming it.
      vi.setSystemTime(new Date("2026-12-10T09:40:00.000Z"));
      await keep(photoStore, PLAN_A, uuid(23), { bytes, contentType: "image/webp" });

      await photoStore.prunePlan(PLAN_A, new Set([uuid(22)]), Date.parse("2026-12-10T09:00:00.000Z"));
      expect(await photoStore.get(PLAN_A, uuid(21))).toBeNull();
      expect(await photoStore.get(PLAN_A, uuid(22))).not.toBeNull();
      expect(await photoStore.get(PLAN_A, uuid(23))).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("erasing a list takes its portraits with it", async () => {
    const photoStore = createGuestPhotoStore(withBackend<unknown>(memoryBackend()));
    const listStore = createGuestListStore(withBackend<unknown>(memoryBackend()), undefined, photoStore);
    await listStore.save(listFor(PLAN_A), null);
    await keep(photoStore, PLAN_A, uuid(31), { bytes: new Uint8Array([1, 2, 3]), contentType: "image/jpeg" });
    await listStore.erase(PLAN_A);
    expect((await listStore.open(PLAN_A)).kind).toBe("new");
    expect(await photoStore.get(PLAN_A, uuid(31))).toBeNull();
  });

  it("sweeping an expired list erases its portraits and orphan portraits while leaving live plans intact", async () => {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const photoStore = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    const listStore = createGuestListStore(withBackend<unknown>(listBackend), undefined, photoStore);
    const bytes = new Uint8Array([1, 2, 3]);

    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      vi.setSystemTime(new Date("2026-11-01T08:00:00.000Z"));
      // PLAN_A expires 30 days after 2026-10-01 (2026-10-31); PLAN_B stays live.
      await listStore.save(listFor(PLAN_A, { eventDate: "2026-10-01" }), null);
      await listStore.save(listFor(PLAN_B, { eventDate: "2027-06-01" }), null);
      await keep(photoStore, PLAN_A, uuid(11), { bytes, contentType: "image/webp" });
      await keep(photoStore, PLAN_B, uuid(12), { bytes, contentType: "image/webp" });
      await keep(photoStore, uuid(99), uuid(13), { bytes, contentType: "image/webp" }); // orphan plan
    } finally {
      vi.useRealTimers();
    }

    const removed = await listStore.sweep(Date.parse("2026-11-15T00:00:00.000Z"));
    expect(removed).toEqual([PLAN_A]);
    expect(await photoStore.get(PLAN_A, uuid(11))).toBeNull();
    expect(await photoStore.get(uuid(99), uuid(13))).toBeNull();
    expect(await photoStore.get(PLAN_B, uuid(12))).not.toBeNull();
  });

  it("a sweep leaves an orphan portrait stored within the grace: its list may not be saved yet", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const photoStore = createGuestPhotoStore(withBackend<unknown>(memoryBackend()));
      vi.setSystemTime(new Date("2026-12-10T09:40:00.000Z"));
      await keep(photoStore, PLAN_A, uuid(41), { bytes: new Uint8Array([1, 2, 3]), contentType: "image/webp" });
      await photoStore.sweepOrphans(new Set(), Date.parse("2026-12-10T09:00:00.000Z"));
      expect(await photoStore.get(PLAN_A, uuid(41))).not.toBeNull();
      await photoStore.sweepOrphans(new Set(), Date.parse("2026-12-10T10:00:00.000Z"));
      expect(await photoStore.get(PLAN_A, uuid(41))).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a portrait released from its list keeps the grace counted from its release, not from when it was stored", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const photoStore = createGuestPhotoStore(withBackend<unknown>(memoryBackend()));
      vi.setSystemTime(new Date("2026-12-10T08:00:00.000Z"));
      await keep(photoStore, PLAN_A, uuid(51), { bytes: new Uint8Array([1, 2, 3]), contentType: "image/webp" });
      // Removed from the guest two hours later: Undo in any tab may still want it back.
      vi.setSystemTime(new Date("2026-12-10T10:00:00.000Z"));
      await photoStore.release(PLAN_A, uuid(51));
      await photoStore.prunePlan(PLAN_A, new Set(), Date.parse("2026-12-10T09:05:00.000Z"));
      expect(await photoStore.get(PLAN_A, uuid(51))).not.toBeNull();
      // Once the grace since its release has passed, it goes, mark and all.
      await photoStore.prunePlan(PLAN_A, new Set(), Date.parse("2026-12-10T10:05:00.000Z"));
      expect(await photoStore.get(PLAN_A, uuid(51))).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("a portrait named again keeps its place, and its mark of release goes", async () => {
    const backend = memoryBackend();
    const photoStore = createGuestPhotoStore(withBackend<unknown>(backend));
    await keep(photoStore, PLAN_A, uuid(52), { bytes: new Uint8Array([1, 2, 3]), contentType: "image/webp" });
    await photoStore.release(PLAN_A, uuid(52));
    await photoStore.prunePlan(PLAN_A, new Set([uuid(52)]), Date.now() + 60_000);
    expect(await photoStore.get(PLAN_A, uuid(52))).not.toBeNull();
    expect((await backend.list()).map((row) => row.key)).toEqual([`${PLAN_A}:${uuid(52)}`]);
  });

  it("writes no mark of release for a portrait already gone, as after its list was erased", async () => {
    const backend = memoryBackend();
    const photoStore = createGuestPhotoStore(withBackend<unknown>(backend));
    await keep(photoStore, PLAN_A, uuid(53), { bytes: new Uint8Array([1, 2, 3]), contentType: "image/webp" });
    const erase = photoStore.erasePlan(PLAN_A);
    await photoStore.release(PLAN_A, uuid(53));
    expect(await erase).toBe(true);
    await photoStore.release(PLAN_A, uuid(54));
    // Only the plan's mark of erasure is left: no portrait and no mark of release.
    expect((await backend.list()).map((row) => row.key)).toEqual([`#erased:${PLAN_A}`]);
  });

  it("stores nothing for a list another tab erased after this tab confirmed it, though this tab's write is held across the erase", async () => {
    const shared = memoryBackend();
    let go = (): void => undefined;
    const held = new Promise<void>((resolve) => { go = resolve; });
    // Tab B's write waits at the store's door, as a slow device's would, while tab A erases.
    const slowB: CacheBackend = {
      get: (key) => shared.get(key),
      put: (key, value) => shared.put(key, value),
      delete: (key) => shared.delete(key),
      deleteIf: (key, matches) => shared.deleteIf(key, matches),
      upsert: (key, compute) => shared.upsert(key, compute),
      list: () => shared.list(),
      deletePrefix: (prefix, mark) => shared.deletePrefix?.(prefix, mark) ?? Promise.resolve(),
      putUnless: async (key, value, guardKey, refuse) => {
        await held;
        return shared.putUnless?.(key, value, guardKey, refuse) ?? false;
      },
    };
    const tabA = createGuestPhotoStore(withBackend<unknown>(shared));
    const tabB = createGuestPhotoStore(withBackend<unknown>(slowB));
    expect(await keep(tabA, PLAN_A, uuid(90), PORTRAIT)).toBe(true);

    await takenUp(tabB, PLAN_A);
    const landing = tabB.putForList(PLAN_A, uuid(91), PORTRAIT, tabB.viewOf(PLAN_A));
    expect(await tabA.erasePlan(PLAN_A)).toBe(true);
    go();
    expect(await landing).toBe("erased");
    expect(await planRows(shared, PLAN_A)).toEqual([]);
  });

  it("refuses every later portrait for a list erased elsewhere, however late it began, until the tab confirms its list again", async () => {
    // A bulk run's next files begin after the erase, and they are still the erased list's.
    const shared = memoryBackend();
    const tabA = createGuestPhotoStore(withBackend<unknown>(shared));
    const tabB = createGuestPhotoStore(withBackend<unknown>(shared));
    await takenUp(tabB, PLAN_A);
    expect(await tabA.erasePlan(PLAN_A)).toBe(true);
    for (const n of [92, 93, 94]) expect(await tabB.putForList(PLAN_A, uuid(n), PORTRAIT, tabB.viewOf(PLAN_A))).toBe("erased");
    expect(await planRows(shared, PLAN_A)).toEqual([]);
    // Once tab B has taken up the removal and confirmed its new list, that list keeps its portraits.
    await takenUp(tabB, PLAN_A);
    expect(await tabB.putForList(PLAN_A, uuid(95), PORTRAIT, tabB.viewOf(PLAN_A))).toBe("kept");
  });

  it("stores nothing for a tab that does not know where its list stands, and answers not kept, so the portrait lasts for the visit", async () => {
    const backend = memoryBackend();
    const photoStore = createGuestPhotoStore(withBackend<unknown>(backend));
    expect(await photoStore.putForList(PLAN_A, uuid(96), PORTRAIT, photoStore.viewOf(PLAN_A))).toBe("not-kept");
    expect(await backend.list()).toEqual([]);
  });

  it("a mark that cannot be read leaves the tab without a view: its portraits are not kept, and not refused as erased", async () => {
    const inner = memoryBackend();
    // A damaged portrait database: the mark cannot be read.
    const photoStore = createGuestPhotoStore(withBackend<unknown>(through(inner, {
      get: (key) => (key.startsWith("#erased:") ? Promise.reject(new Error("damaged")) : inner.get(key)),
    })));
    const listStore = createGuestListStore(withBackend<unknown>(memoryBackend()), undefined, photoStore);
    await listStore.save(listFor(PLAN_A), null);
    const opened = await listStore.open(PLAN_A);
    if (opened.kind !== "ready") throw new Error(opened.kind);
    expect(opened.view).toBeUndefined();
    listStore.adoptView(PLAN_A, opened.view);
    expect(await photoStore.putForList(PLAN_A, uuid(37), PORTRAIT, photoStore.viewOf(PLAN_A))).toBe("not-kept");
    expect(await planRows(inner, PLAN_A)).toEqual([]);
  });

  it("an erase moves no tab's view: the tab's next list takes the mark from the read after its own Delete", async () => {
    const photoStore = createGuestPhotoStore(withBackend<unknown>(memoryBackend()));
    const listStore = createGuestListStore(withBackend<unknown>(memoryBackend()), undefined, photoStore);
    await listStore.save(listFor(PLAN_A), null);
    const opened = await listStore.open(PLAN_A);
    if (opened.kind !== "ready") throw new Error(opened.kind);
    listStore.adoptView(PLAN_A, opened.view);
    const before = photoStore.viewOf(PLAN_A);
    await listStore.erase(PLAN_A);
    expect(photoStore.viewOf(PLAN_A)).toBe(before);
    expect(await photoStore.putForList(PLAN_A, uuid(97), PORTRAIT, photoStore.viewOf(PLAN_A))).toBe("erased");
    // The page reads the device again after the Delete, and takes that read's mark with the new list.
    const after = await listStore.open(PLAN_A);
    if (after.kind !== "new") throw new Error(after.kind);
    listStore.adoptView(PLAN_A, after.view);
    expect(await photoStore.putForList(PLAN_A, uuid(98), PORTRAIT, photoStore.viewOf(PLAN_A))).toBe("kept");
  });

  it("a sweep in the desk's own tab moves no view: a portrait begun for the list it removed is refused", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const photoBackend = memoryBackend();
      const photoStore = createGuestPhotoStore(withBackend<unknown>(photoBackend));
      const listStore = createGuestListStore(withBackend<unknown>(memoryBackend()), undefined, photoStore);
      vi.setSystemTime(new Date(NOW));
      await listStore.save(listFor(PLAN_A), null);
      const opened = await listStore.open(PLAN_A);
      if (opened.kind !== "ready") throw new Error(opened.kind);
      listStore.adoptView(PLAN_A, opened.view);
      const before = photoStore.viewOf(PLAN_A);
      // A year on, the list's day has passed, and the sweep in this very tab removes it.
      vi.setSystemTime(Date.parse(NOW) + 365 * DAY_MS);
      expect(await listStore.sweep(Date.now())).toEqual([PLAN_A]);
      expect(photoStore.viewOf(PLAN_A)).toBe(before);
      expect(await photoStore.putForList(PLAN_A, uuid(99), PORTRAIT, photoStore.viewOf(PLAN_A))).toBe("erased");
      expect(await planRows(photoBackend, PLAN_A)).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps a Delete's mark thirty days through the list store's sweep, and lets it go after", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const photoBackend = memoryBackend();
      const listStore = createGuestListStore(withBackend<unknown>(memoryBackend()), undefined, createGuestPhotoStore(withBackend<unknown>(photoBackend)));
      const start = Date.parse(NOW);
      vi.setSystemTime(start);
      await listStore.save(listFor(PLAN_A), null);
      await listStore.erase(PLAN_A);
      const marks = async (): Promise<readonly string[]> => (await photoBackend.list()).map((row) => row.key).filter((key) => key.startsWith("#erased:"));
      expect(await marks()).toEqual([`#erased:${PLAN_A}`]);
      vi.setSystemTime(start + 2 * DAY_MS);
      await listStore.sweep(Date.now());
      expect(await marks()).toEqual([`#erased:${PLAN_A}`]);
      vi.setSystemTime(start + 31 * DAY_MS);
      await listStore.sweep(Date.now());
      expect(await marks()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a read that finds no list takes the mark as it stands after the read, so a list started at once is not refused", async () => {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    let letRead = (): void => undefined;
    const held = new Promise<void>((resolve) => { letRead = resolve; });
    let reading = false;
    // Tab B reads the mark before tab A's Delete, and the list after it.
    const tabB = createGuestListStore(withBackend<unknown>(through(listBackend, {
      get: async (key) => {
        if (!reading) {
          reading = true;
          await held;
        }
        return listBackend.get(key);
      },
    })), undefined, createGuestPhotoStore(withBackend<unknown>(photoBackend)));
    const photosB = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    const tabA = createGuestListStore(withBackend<unknown>(listBackend), undefined, createGuestPhotoStore(withBackend<unknown>(photoBackend)));
    await tabA.save(listFor(PLAN_A), null);

    const opening = tabB.open(PLAN_A);
    await vi.waitFor(() => { expect(reading).toBe(true); });
    await tabA.erase(PLAN_A);
    letRead();
    const opened = await opening;
    if (opened.kind !== "new") throw new Error(opened.kind);
    expect(await photosB.putForList(PLAN_A, uuid(38), PORTRAIT, opened.view)).toBe("kept");
  });

  it("still deletes when storage is too full to leave a mark; with no mark, a tab still showing the list is not refused", async () => {
    const inner = memoryBackend();
    // A delete needs no room; the mark's write is refused, as at quota.
    const full: CacheBackend = {
      get: (key) => inner.get(key),
      put: (key, value) => inner.put(key, value),
      delete: (key) => inner.delete(key),
      deleteIf: (key, matches) => inner.deleteIf(key, matches),
      upsert: (key, compute) => inner.upsert(key, compute),
      list: () => inner.list(),
      deletePrefix: (prefix, mark) => (mark === undefined ? inner.deletePrefix?.(prefix) ?? Promise.resolve() : Promise.reject(new Error("quota"))),
      putUnless: (key, value, guardKey, refuse) => inner.putUnless?.(key, value, guardKey, refuse) ?? Promise.resolve(false),
    };
    const photoStore = createGuestPhotoStore(withBackend<unknown>(full));
    const otherTab = createGuestPhotoStore(withBackend<unknown>(full));
    expect(await keep(photoStore, PLAN_A, uuid(98), PORTRAIT)).toBe(true);
    await takenUp(otherTab, PLAN_A);
    expect(await photoStore.erasePlan(PLAN_A)).toBe(true);
    expect(await photoStore.get(PLAN_A, uuid(98))).toBeNull();
    expect(await inner.list()).toEqual([]);
    // No mark could be left: a tab still showing the list is not refused. Its portrait stays until that
    // tab takes the removal up, which removes the removed list's portraits (the page state's tests).
    expect(await otherTab.putForList(PLAN_A, uuid(99), PORTRAIT, otherTab.viewOf(PLAN_A))).toBe("kept");
  });

  it("keeps an erase's mark for its own long life, not the portraits' hour, and the mark holds no picture", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const backend = memoryBackend();
      const photoStore = createGuestPhotoStore(withBackend<unknown>(backend));
      vi.setSystemTime(new Date("2026-12-14T10:00:00.000Z"));
      await photoStore.erasePlan(PLAN_A);
      expect((await backend.list()).map((row) => row.key)).toEqual([`#erased:${PLAN_A}`]);
      // Hours later the portraits' grace has long passed; the mark stays for its own thirty days.
      await photoStore.sweepOrphans(new Set(), Date.parse("2026-12-14T15:00:00.000Z"), Date.parse("2026-11-14T15:00:00.000Z"));
      expect((await backend.list()).map((row) => row.key)).toEqual([`#erased:${PLAN_A}`]);
      await photoStore.sweepOrphans(new Set(), Date.parse("2026-12-14T15:00:00.000Z"));
      expect((await backend.list()).map((row) => row.key)).toEqual([`#erased:${PLAN_A}`]);
      // Past its life, it goes.
      await photoStore.sweepOrphans(new Set(), Date.parse("2027-01-14T11:00:00.000Z"), Date.parse("2026-12-14T11:00:00.000Z"));
      expect(await backend.list()).toEqual([]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("an erase takes a portrait whose put was still under way when it began", async () => {
    const inner = memoryBackend();
    let landed = (): void => undefined;
    const held = new Promise<void>((resolve) => { landed = resolve; });
    const slow: CacheBackend = {
      get: (key) => inner.get(key),
      put: async (key, value) => { await held; await inner.put(key, value); },
      delete: (key) => inner.delete(key),
      deleteIf: (key, matches) => inner.deleteIf(key, matches),
      upsert: (key, compute) => inner.upsert(key, compute),
      list: () => inner.list(),
    };
    const photoStore = createGuestPhotoStore(withBackend<unknown>(slow));
    await takenUp(photoStore, PLAN_A);
    const put = photoStore.putForList(PLAN_A, uuid(61), { bytes: new Uint8Array([1, 2, 3]), contentType: "image/webp" }, photoStore.viewOf(PLAN_A));
    const erase = photoStore.erasePlan(PLAN_A);
    landed();
    expect(await put).toBe("kept");
    expect(await erase).toBe(true);
    expect(await photoStore.get(PLAN_A, uuid(61))).toBeNull();
    expect((await inner.list()).map((row) => row.key)).toEqual([`#erased:${PLAN_A}`]);
  });

  it("a list whose portraits the store refuses to erase is kept, so its Delete can be pressed again", async () => {
    const listBackend = memoryBackend();
    const refusing = memoryBackend();
    const photoBackend: CacheBackend = {
      get: (key) => refusing.get(key),
      put: (key, value) => refusing.put(key, value),
      delete: () => Promise.reject(new Error("refused")),
      deleteIf: (key, matches) => refusing.deleteIf(key, matches),
      upsert: (key, compute) => refusing.upsert(key, compute),
      list: () => Promise.reject(new Error("refused")),
      deletePrefix: () => Promise.reject(new Error("refused")),
    };
    const photoStore = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    const listStore = createGuestListStore(withBackend<unknown>(listBackend), undefined, photoStore);
    await listStore.save(listFor(PLAN_A), null);
    expect(await keep(photoStore, PLAN_A, uuid(71), { bytes: new Uint8Array([1, 2, 3]), contentType: "image/jpeg" })).toBe(true);

    expect(await photoStore.erasePlan(PLAN_A)).toBe(false);
    await listStore.erase(PLAN_A);
    expect((await listStore.open(PLAN_A)).kind).toBe("ready");
    expect(await photoStore.get(PLAN_A, uuid(71))).not.toBeNull();
  });

  it("a Delete removes the portraits, then the list, and leaves its mark only once the list has gone", async () => {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const steps: string[] = [];
    const photoStore = createGuestPhotoStore(withBackend<unknown>(through(photoBackend, {
      deletePrefix: async (prefix, mark) => {
        // A tab that reads the mark must find no list after it: none is stored when the mark is written.
        steps.push(mark === undefined ? "portraits" : `mark, list stored: ${String((await listBackend.get(PLAN_A)) !== null)}`);
        await photoBackend.deletePrefix?.(prefix, mark);
      },
    })));
    const listStore = createGuestListStore(withBackend<unknown>(through(listBackend, {
      delete: async (key) => {
        steps.push("list");
        await listBackend.delete(key);
      },
    })), undefined, photoStore);
    await listStore.save(listFor(PLAN_A), null);
    expect(await keep(photoStore, PLAN_A, uuid(32), PORTRAIT)).toBe(true);

    await listStore.erase(PLAN_A);
    expect(steps).toEqual(["portraits", "list", "mark, list stored: false"]);
    expect((await photoBackend.list()).map((row) => row.key)).toEqual([`#erased:${PLAN_A}`]);
  });

  it("a tab that opens a list as another tab deletes it reads where the erasure stands first, so it never shows the erased list with a view past the delete", async () => {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    let letRead = (): void => undefined;
    const held = new Promise<void>((resolve) => { letRead = resolve; });
    let reading = false;
    // Tab B's read of the plan's mark waits until tab A's Delete has run.
    const photosB = createGuestPhotoStore(withBackend<unknown>(through(photoBackend, {
      get: async (key) => {
        if (key.startsWith("#erased:") && !reading) {
          reading = true;
          await held;
        }
        return photoBackend.get(key);
      },
    })));
    const tabA = createGuestListStore(withBackend<unknown>(listBackend), undefined, createGuestPhotoStore(withBackend<unknown>(photoBackend)));
    const tabB = createGuestListStore(withBackend<unknown>(listBackend), undefined, photosB);
    await tabA.save(listFor(PLAN_A), null);

    const opening = tabB.open(PLAN_A);
    await vi.waitFor(() => { expect(reading).toBe(true); });
    await tabA.erase(PLAN_A);
    letRead();
    // B read the mark the Delete left, so it read the list after the Delete: it shows none.
    const opened = await opening;
    if (opened.kind !== "new") throw new Error(opened.kind);
    // The list it starts there keeps its portraits.
    expect(await photosB.putForList(PLAN_A, uuid(33), PORTRAIT, opened.view)).toBe("kept");
  });

  it("a save that finds its list deleted in another tab answers with the mark as it now stands, so the page's next list keeps its portraits", async () => {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const tabA = createGuestListStore(withBackend<unknown>(listBackend), undefined, createGuestPhotoStore(withBackend<unknown>(photoBackend)));
    const photosB = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    const tabB = createGuestListStore(withBackend<unknown>(listBackend), undefined, photosB);
    const saved = await tabA.save(listFor(PLAN_A), null);
    if (saved.kind !== "saved") throw new Error(saved.kind);
    const opened = await tabB.open(PLAN_A);
    if (opened.kind !== "ready") throw new Error(opened.kind);
    tabB.adoptView(PLAN_A, opened.view);

    await tabA.erase(PLAN_A);
    // A portrait begun for the list B showed is refused.
    expect(await photosB.putForList(PLAN_A, uuid(34), PORTRAIT, photosB.viewOf(PLAN_A))).toBe("erased");
    const answer = await tabB.save(listFor(PLAN_A, { title: "Edited" }), saved.stamp);
    if (answer.kind !== "removed-elsewhere") throw new Error(answer.kind);
    // One begun for the list B starts once its page has taken the removal up is kept.
    tabB.adoptView(PLAN_A, answer.view);
    expect(await photosB.putForList(PLAN_A, uuid(35), PORTRAIT, photosB.viewOf(PLAN_A))).toBe("kept");
  });

  it("on a device that has stored no portrait, a Delete still leaves its mark, so a tab still showing the list stores none for it", async () => {
    const backend = memoryBackend();
    let databaseMade = false;
    // The portrait database does not exist until something is written to it.
    const device = (): GuestPhotoStore => createDevicePhotoStore(withBackend<unknown>(through(backend, {
      deletePrefix: async (prefix, mark) => {
        if (mark !== undefined) databaseMade = true;
        await backend.deletePrefix?.(prefix, mark);
      },
      putUnless: async (key, value, guardKey, refuse) => {
        databaseMade = true;
        return backend.putUnless?.(key, value, guardKey, refuse) ?? false;
      },
    })), () => Promise.resolve(databaseMade));
    const tabA = device();
    const tabB = device();
    const viewB = await tabB.readView(PLAN_A);
    expect(viewB).toBeNull();

    expect(await tabA.clearPlan(PLAN_A)).toBe(true);
    expect(await tabA.erasePlan(PLAN_A)).toBe(true);
    expect(await tabB.putForList(PLAN_A, uuid(36), PORTRAIT, viewB)).toBe("erased");
    expect(await planRows(backend, PLAN_A)).toEqual([]);
  });

  it("removing a list that cannot be read takes its portraits too", async () => {
    const listBackend = memoryBackend();
    const photoStore = createGuestPhotoStore(withBackend<unknown>(memoryBackend()));
    const listStore = createGuestListStore(withBackend<unknown>(listBackend), undefined, photoStore);
    await withBackend<unknown>(listBackend).put(PLAN_A, { junk: true });
    await keep(photoStore, PLAN_A, uuid(81), { bytes: new Uint8Array([1, 2, 3]), contentType: "image/webp" });
    await listStore.eraseUnreadable(PLAN_A);
    expect(await listBackend.get(PLAN_A)).toBeNull();
    expect(await photoStore.get(PLAN_A, uuid(81))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// A save held across another tab's Delete, and across that tab's first save of
// a new list, never writes the deleted list back over the new one.
// ---------------------------------------------------------------------------

describe("guest list store: a save for a list removed since writes nothing over the list started after it", () => {
  /** The browser's lock, granted: the save runs alone, and knows it. */
  const guarded: Exclusive = async (work) => ({ ran: true, value: await work(true) });
  /** No lock at all, as in a browser without one. */
  const unguarded: Exclusive = async (work) => ({ ran: true, value: await work(false) });
  /** Storage full for a mark: the plan's range can still be deleted, but the mark cannot be written. */
  const fullForMarks = (backend: CacheBackend): CacheBackend => through(backend, {
    deletePrefix: (prefix, mark) => (mark === undefined ? backend.deletePrefix?.(prefix) ?? Promise.resolve() : Promise.reject(new Error("quota"))),
  });
  const deletedList = listFor(PLAN_A, { guests: [guestAt(1, null, null, "Ada Canary")] });
  const startedList = listFor(PLAN_A, { updatedAt: "2026-11-13T11:00:00.000Z", guests: [guestAt(7, null, null, "A new guest")] });

  /** Tab B takes up the stored list and its view; then tab A deletes the list and saves a new one. */
  async function deletedAndStartedAgain(lockB: Exclusive, markWritten: boolean): Promise<{ readonly listBackend: CacheBackend; readonly photosB: GuestPhotoStore; readonly tabB: GuestListStore; readonly loaded: Stamp }> {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const photosB = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    const tabB = createGuestListStore(withBackend<unknown>(listBackend), lockB, photosB);
    const tabA = createGuestListStore(withBackend<unknown>(listBackend), undefined, createGuestPhotoStore(withBackend<unknown>(markWritten ? photoBackend : fullForMarks(photoBackend))));
    expect((await tabA.save(deletedList, null)).kind).toBe("saved");
    const opened = await tabB.open(PLAN_A);
    if (opened.kind !== "ready") throw new Error(opened.kind);
    tabB.adoptView(PLAN_A, opened.view);
    await tabA.erase(PLAN_A);
    expect((await tabA.save(startedList, null)).kind).toBe("saved");
    return { listBackend, photosB, tabB, loaded: stampOf(opened.list) };
  }

  /** The guests' names of the list stored now. */
  async function storedNames(listBackend: CacheBackend): Promise<readonly string[]> {
    const opened = await createGuestListStore(withBackend<unknown>(listBackend)).open(PLAN_A);
    return opened.kind === "ready" ? opened.list.guests.map((one) => one.name) : [];
  }

  for (const [how, lockB] of [["holding the lock", guarded], ["without the lock", unguarded]] as const) {
    it(`with the Delete's mark written, the held save answers removed-elsewhere and writes nothing, ${how}`, async () => {
      const { listBackend, tabB, loaded } = await deletedAndStartedAgain(lockB, true);
      const answer = await tabB.save({ ...deletedList, title: "Typed before the Delete" }, loaded);
      expect(answer.kind).toBe("removed-elsewhere");
      // The answer carries the list started since, for the page to take up in place of the deleted one.
      expect(answer.kind === "removed-elsewhere" ? answer.list?.guests.map((one) => one.name) : null).toEqual(["A new guest"]);
      expect(await storedNames(listBackend)).toEqual(["A new guest"]);
    });
  }

  it("with the mark unwritten (storage full), the held save under the lock answers removed-elsewhere by the new list's count, and writes nothing", async () => {
    const { listBackend, photosB, tabB, loaded } = await deletedAndStartedAgain(guarded, false);
    // No mark was left: the tab's view and the mark are still the same.
    expect(photosB.viewOf(PLAN_A)).toBeNull();
    expect(await photosB.readView(PLAN_A)).toBeNull();
    const answer = await tabB.save({ ...deletedList, title: "Typed before the Delete" }, loaded);
    expect(answer.kind).toBe("removed-elsewhere");
    expect(answer.kind === "removed-elsewhere" ? answer.list?.guests.map((one) => one.name) : null).toEqual(["A new guest"]);
    expect(await storedNames(listBackend)).toEqual(["A new guest"]);
  });

  it("under the lock, a later copy of the list a tab loaded counts higher, and the tab's save still goes over it", async () => {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const photosB = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    const tabB = createGuestListStore(withBackend<unknown>(listBackend), guarded, photosB);
    const tabA = createGuestListStore(withBackend<unknown>(listBackend), guarded, createGuestPhotoStore(withBackend<unknown>(photoBackend)));
    expect((await tabA.save(deletedList, null)).kind).toBe("saved");
    const opened = await tabB.open(PLAN_A);
    if (opened.kind !== "ready") throw new Error(opened.kind);
    tabB.adoptView(PLAN_A, opened.view);
    expect((await tabA.save({ ...opened.list, title: "Changed in A", updatedAt: "2026-11-13T10:30:00.000Z" }, stampOf(opened.list))).kind).toBe("saved");
    const answer = await tabB.save({ ...opened.list, title: "Changed in B" }, stampOf(opened.list));
    expect(answer.kind).toBe("saved-over-other");
    const stored = await tabA.open(PLAN_A);
    expect(stored.kind === "ready" ? stored.list.title : null).toBe("Changed in B");
  });

  it("without the lock, a stored copy that counts no higher may be another tab's save landed out of turn, so the count is not read: it is saved over, as before", async () => {
    const listBackend = memoryBackend();
    const tabB = createGuestListStore(withBackend<unknown>(listBackend), unguarded, createGuestPhotoStore(withBackend<unknown>(memoryBackend())));
    expect((await tabB.save(listFor(PLAN_A, { title: "B's" }), null)).kind).toBe("saved");
    const opened = await tabB.open(PLAN_A);
    if (opened.kind !== "ready") throw new Error(opened.kind);
    // Another tab read the list before B's save and wrote after it: the same count, another moment.
    await withBackend<unknown>(listBackend).put(PLAN_A, listFor(PLAN_A, { title: "Out of turn", revision: opened.list.revision, updatedAt: "2026-11-13T09:59:00.000Z" }));
    const answer = await tabB.save({ ...opened.list, title: "B again" }, stampOf(opened.list));
    expect(answer.kind).toBe("saved-over-other");
  });

  // A save without the lock reads the stored list, and the plan's mark, one after the other: another tab's
  // Delete can land between them. The mark it answers with, for the page to take with a list, is the one
  // read before the stored list, as `open` answers: a Delete after that read leaves the page a view that
  // refuses the list's portraits, and its next save finds the list removed.
  const thirdList = listFor(PLAN_A, { updatedAt: "2026-11-13T12:00:00.000Z", guests: [guestAt(8, null, null, "A third guest")] });

  /** A read the test holds once it has read: the `nth` after `arm`, until `release`. */
  function heldRead(nth: number): { readonly arm: () => void; readonly passed: () => Promise<void>; readonly isHeld: () => boolean; readonly release: () => void } {
    let armed = false;
    let reads = 0;
    let held = false;
    let letGo: () => void = () => undefined;
    const goes = new Promise<void>((resolve) => { letGo = resolve; });
    return {
      arm: () => {
        armed = true;
        reads = 0;
      },
      passed: async () => {
        if (!armed) return;
        reads += 1;
        if (reads !== nth) return;
        armed = false;
        held = true;
        await goes;
      },
      isHeld: () => held,
      release: () => { letGo(); },
    };
  }

  /** Tab A, with the lock as this browser gives it, and tab B without it, whose reads of the list and of the mark pass through the test. */
  function tabsWithHeldReads(onListRead: () => Promise<void>, onMarkRead: () => Promise<void> = () => Promise.resolve()): {
    readonly listBackend: CacheBackend;
    readonly photoBackend: CacheBackend;
    readonly photosB: GuestPhotoStore;
    readonly tabA: GuestListStore;
    readonly tabB: GuestListStore;
  } {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const photosB = createGuestPhotoStore(withBackend<unknown>(through(photoBackend, {
      get: async (key) => {
        const value = await photoBackend.get(key);
        if (key === `#erased:${PLAN_A}`) await onMarkRead();
        return value;
      },
    })));
    const tabB = createGuestListStore(withBackend<unknown>(through(listBackend, {
      get: async (key) => {
        const value = await listBackend.get(key);
        if (key === PLAN_A) await onListRead();
        return value;
      },
    })), unguarded, photosB);
    const tabA = createGuestListStore(withBackend<unknown>(listBackend), undefined, createGuestPhotoStore(withBackend<unknown>(photoBackend)));
    return { listBackend, photoBackend, photosB, tabA, tabB };
  }

  it("without the lock, a list the save finds, deleted in another tab before the mark is read, is carried with the mark read before it: its portraits are refused, and the next save writes nothing back", async () => {
    const hold = heldRead(1);
    const { listBackend, photoBackend, photosB, tabA, tabB } = tabsWithHeldReads(hold.passed);
    expect((await tabA.save(deletedList, null)).kind).toBe("saved");
    const opened = await tabB.open(PLAN_A);
    if (opened.kind !== "ready") throw new Error(opened.kind);
    tabB.adoptView(PLAN_A, opened.view);
    // A deletes the list B loaded and starts another: B's save finds its own list removed.
    await tabA.erase(PLAN_A);
    expect((await tabA.save(startedList, null)).kind).toBe("saved");
    const before = await photosB.readView(PLAN_A);
    hold.arm();
    const saving = tabB.save({ ...deletedList, title: "Typed before the Delete" }, stampOf(opened.list));
    await vi.waitFor(() => { expect(hold.isHeld()).toBe(true); });
    // B has read A's list. Before B reads the mark, A deletes that list too and starts a third.
    await tabA.erase(PLAN_A);
    expect((await tabA.save(thirdList, null)).kind).toBe("saved");
    expect(await photosB.readView(PLAN_A)).not.toBe(before);
    hold.release();
    const answer = await saving;
    if (answer.kind !== "removed-elsewhere" || answer.list === undefined) throw new Error(answer.kind);
    // The list B read is carried, with the mark as it stood before B read it.
    expect(answer.list.guests.map((one) => one.name)).toEqual(["A new guest"]);
    expect(answer.view).toBe(before);
    // B takes it up, as the page does: a portrait for that list, deleted since, is refused.
    tabB.adoptView(PLAN_A, answer.view);
    expect(await photosB.putForList(PLAN_A, uuid(96), PORTRAIT, photosB.viewOf(PLAN_A))).toBe("erased");
    expect(await planRows(photoBackend, PLAN_A)).toEqual([]);
    // Its next save, still without the lock, finds that list removed too, and writes nothing over the third.
    const next = await tabB.save({ ...answer.list, title: "Changed after the take-up" }, stampOf(answer.list));
    expect(next.kind).toBe("removed-elsewhere");
    expect(await storedNames(listBackend)).toEqual(["A third guest"]);
  });

  it("without the lock, a copy a save gives way to, deleted in another tab after the save's check and before its answer, is carried with the mark read before the copy: its portraits are refused, and the next save writes nothing back", async () => {
    let listRead = false;
    const hold = heldRead(1);
    const { listBackend, photoBackend, photosB, tabA, tabB } = tabsWithHeldReads(
      () => {
        listRead = true;
        return Promise.resolve();
      },
      () => (listRead ? hold.passed() : Promise.resolve()),
    );
    expect((await tabA.save(deletedList, null)).kind).toBe("saved");
    const opened = await tabB.open(PLAN_A);
    if (opened.kind !== "ready") throw new Error(opened.kind);
    tabB.adoptView(PLAN_A, opened.view);
    // A saves a later copy of the list B loaded: B's save, asked to give way, gives way to it.
    expect((await tabA.save({ ...opened.list, title: "Changed in A", updatedAt: "2026-11-13T10:30:00.000Z" }, stampOf(opened.list))).kind).toBe("saved");
    const before = await photosB.readView(PLAN_A);
    listRead = false;
    hold.arm();
    const saving = tabB.save({ ...opened.list, title: "Printed in B" }, stampOf(opened.list), { yieldToOther: true });
    await vi.waitFor(() => { expect(hold.isHeld()).toBe(true); });
    // B has read A's copy and found it not removed. Before B answers, A deletes that copy and starts another.
    await tabA.erase(PLAN_A);
    expect((await tabA.save(startedList, null)).kind).toBe("saved");
    hold.release();
    const answer = await saving;
    if (answer.kind !== "other-kept") throw new Error(answer.kind);
    expect(answer.list.title).toBe("Changed in A");
    expect(answer.view).toBe(before);
    tabB.adoptView(PLAN_A, answer.view);
    expect(await photosB.putForList(PLAN_A, uuid(97), PORTRAIT, photosB.viewOf(PLAN_A))).toBe("erased");
    expect(await planRows(photoBackend, PLAN_A)).toEqual([]);
    // Its next save, an ordinary one, finds that copy removed, and writes nothing over the list started since.
    const next = await tabB.save({ ...answer.list, title: "Changed after giving way" }, stampOf(answer.list));
    expect(next.kind).toBe("removed-elsewhere");
    expect(await storedNames(listBackend)).toEqual(["A new guest"]);
  });

  it("without the lock, a save's own list, deleted in another tab after the save read it back, is answered with the mark read before the stored list: its portraits are refused, and the next save writes nothing back", async () => {
    const hold = heldRead(2);
    const { listBackend, photoBackend, photosB, tabA, tabB } = tabsWithHeldReads(hold.passed);
    expect((await tabA.save(deletedList, null)).kind).toBe("saved");
    const opened = await tabB.open(PLAN_A);
    if (opened.kind !== "ready") throw new Error(opened.kind);
    tabB.adoptView(PLAN_A, opened.view);
    const before = await photosB.readView(PLAN_A);
    hold.arm();
    const saving = tabB.save({ ...opened.list, title: "Changed in B" }, stampOf(opened.list));
    // B has written its list and read it back. Before B reads the mark, A deletes it and starts another.
    await vi.waitFor(() => { expect(hold.isHeld()).toBe(true); });
    await tabA.erase(PLAN_A);
    expect((await tabA.save(startedList, null)).kind).toBe("saved");
    hold.release();
    const answer = await saving;
    if (answer.kind !== "saved") throw new Error(answer.kind);
    expect(answer.view).toBe(before);
    tabB.adoptView(PLAN_A, answer.view);
    expect(await photosB.putForList(PLAN_A, uuid(98), PORTRAIT, photosB.viewOf(PLAN_A))).toBe("erased");
    expect(await planRows(photoBackend, PLAN_A)).toEqual([]);
    const next = await tabB.save({ ...opened.list, title: "Changed in B again" }, answer.stamp);
    expect(next.kind).toBe("removed-elsewhere");
    expect(await storedNames(listBackend)).toEqual(["A new guest"]);
  });
});

describe("guest list store: a read that finds the list answers the mark as it stood before the list was read", () => {
  it("a Delete that lands just after the list is read leaves the tab a view that refuses its portraits", async () => {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const photosB = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    // Tab B's read of the list holds once the list has been read, while tab A deletes it.
    let holdAfterRead = false;
    let held = false;
    let release: () => void = () => undefined;
    const reading = new Promise<void>((resolve) => { release = resolve; });
    const tabB = createGuestListStore(withBackend<unknown>(through(listBackend, {
      get: async (key) => {
        const value = await listBackend.get(key);
        if (holdAfterRead && key === PLAN_A) {
          holdAfterRead = false;
          held = true;
          await reading;
        }
        return value;
      },
    })), undefined, photosB);
    const tabA = createGuestListStore(withBackend<unknown>(listBackend), undefined, createGuestPhotoStore(withBackend<unknown>(photoBackend)));
    expect((await tabA.save(listFor(PLAN_A, { guests: [guestAt(1, null, null, "Ada Canary")] }), null)).kind).toBe("saved");
    holdAfterRead = true;
    const opening = tabB.open(PLAN_A);
    await vi.waitFor(() => { expect(held).toBe(true); });
    await tabA.erase(PLAN_A);
    release();
    const opened = await opening;
    // The list read before the Delete is answered, with the mark as it stood before that read.
    expect(opened.kind).toBe("ready");
    if (opened.kind !== "ready") return;
    expect(await photosB.putForList(PLAN_A, uuid(94), PORTRAIT, opened.view)).toBe("erased");
    expect(await planRows(photoBackend, PLAN_A)).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// A plan's mark of erasure is a tab's view of the list stored for the plan: it
// stays while that list is stored, however long, so a mark gone never reads as
// another Delete.
// ---------------------------------------------------------------------------

describe("guest list store: a plan's mark of erasure is kept while the plan has a stored list", () => {
  /** The browser's lock, granted: the save runs alone, and knows it. */
  const guarded: Exclusive = async (work) => ({ ran: true, value: await work(true) });

  it("a sweep thirty-one days after a Delete keeps the mark of the list started since, so a held save meets that list's later copy as another tab's, not as a removal", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const start = Date.parse(NOW);
      vi.setSystemTime(start);
      const listBackend = memoryBackend();
      const photoBackend = memoryBackend();
      const photosB = createGuestPhotoStore(withBackend<unknown>(photoBackend));
      const tabA = createGuestListStore(withBackend<unknown>(listBackend), guarded, createGuestPhotoStore(withBackend<unknown>(photoBackend)));
      const tabB = createGuestListStore(withBackend<unknown>(listBackend), guarded, photosB);
      expect((await tabA.save(listFor(PLAN_A, { guests: [guestAt(1, null, null, "Ada Canary")] }), null)).kind).toBe("saved");
      await tabA.erase(PLAN_A);
      const started = await tabA.save(listFor(PLAN_A, { guests: [guestAt(7, null, null, "A new guest")] }), null);
      if (started.kind !== "saved") throw new Error(started.kind);
      // B takes up the list started since, and with it the Delete's mark as its view.
      const opened = await tabB.open(PLAN_A);
      if (opened.kind !== "ready") throw new Error(opened.kind);
      tabB.adoptView(PLAN_A, opened.view);
      const mark = photosB.viewOf(PLAN_A);
      expect(mark).toEqual(expect.any(String));
      // Thirty-one days on, a page's sweep runs: the plan's list is stored, so its mark stays.
      vi.setSystemTime(start + 31 * DAY_MS);
      expect(await tabA.sweep(Date.now())).toEqual([]);
      expect(await photosB.readView(PLAN_A)).toBe(mark);
      // A saves a change; then B's held save lands, over a later copy of the very list it loaded.
      expect((await tabA.save({ ...opened.list, title: "Changed in A", updatedAt: "2026-12-14T10:00:00.000Z" }, started.stamp)).kind).toBe("saved");
      const answer = await tabB.save({ ...opened.list, title: "Changed in B" }, stampOf(opened.list));
      expect(answer.kind).toBe("saved-over-other");
      const stored = await tabA.open(PLAN_A);
      expect(stored.kind === "ready" ? stored.list.title : null).toBe("Changed in B");
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("guest list store: a tab that has loaded no copy of the list has none that could have been removed", () => {
  const guarded: Exclusive = async (work) => ({ ran: true, value: await work(true) });

  it("its first save, after another tab's Delete and new list, keeps the list typed there over that list, as before", async () => {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const photosB = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    const tabB = createGuestListStore(withBackend<unknown>(listBackend), guarded, photosB);
    const tabA = createGuestListStore(withBackend<unknown>(listBackend), guarded, createGuestPhotoStore(withBackend<unknown>(photoBackend)));
    // B opens with nothing stored, and takes the mark as it stands.
    const opened = await tabB.open(PLAN_A);
    if (opened.kind !== "new") throw new Error(opened.kind);
    tabB.adoptView(PLAN_A, opened.view);
    // Another tab deletes (a new mark) and starts a list of its own before B's first save.
    await tabA.erase(PLAN_A);
    expect((await tabA.save(listFor(PLAN_A, { guests: [guestAt(7, null, null, "A new guest")] }), null)).kind).toBe("saved");
    expect(await photosB.readView(PLAN_A)).not.toBe(photosB.viewOf(PLAN_A));
    const answer = await tabB.save(listFor(PLAN_A, { title: "Typed in B", guests: [guestAt(2, null, null, "Typed guest")] }), null);
    expect(answer.kind).toBe("saved-over-other");
    const stored = await tabA.open(PLAN_A);
    expect(stored.kind === "ready" ? stored.list.guests.map((one) => one.name) : null).toEqual(["Typed guest"]);
  });
});

// ---------------------------------------------------------------------------
// The portraits of a list taken up as removed leave the device, but never one
// the list stored now names: a live list read as removed costs it no picture.
// ---------------------------------------------------------------------------

describe("guest list store: a removed list's portraits are removed only where the list stored now does not name them", () => {
  const first = uuid(201);
  const second = uuid(202);
  const third = uuid(203);

  async function threePortraits(): Promise<{ readonly listBackend: CacheBackend; readonly photoBackend: CacheBackend; readonly photos: GuestPhotoStore }> {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const photos = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    for (const photoId of [first, second, third]) expect(await keep(photos, PLAN_A, photoId, PORTRAIT)).toBe(true);
    return { listBackend, photoBackend, photos };
  }

  const rows = async (photoBackend: CacheBackend): Promise<readonly string[]> => [...(await planRows(photoBackend, PLAN_A))].sort();

  it("keeps every portrait the stored list names, and removes the rest", async () => {
    const { listBackend, photoBackend, photos } = await threePortraits();
    const store = createGuestListStore(withBackend<unknown>(listBackend), undefined, photos);
    const named: readonly Guest[] = [{ ...guestAt(1, null, null), photoId: first }, { ...guestAt(2, null, null), photoId: second }];
    expect((await store.save(listFor(PLAN_A, { guests: [...named] }), null)).kind).toBe("saved");
    await store.forgetPortraits(PLAN_A, new Set([first, second, third]));
    expect(await rows(photoBackend)).toEqual([`${PLAN_A}:${first}`, `${PLAN_A}:${second}`]);
  });

  it("removes them all when no list is stored", async () => {
    const { listBackend, photoBackend, photos } = await threePortraits();
    const store = createGuestListStore(withBackend<unknown>(listBackend), undefined, photos);
    await store.forgetPortraits(PLAN_A, new Set([first, second, third]));
    expect(await rows(photoBackend)).toEqual([]);
  });

  it("removes none while what is stored cannot be read as a list: the tidy-up decides", async () => {
    const { listBackend, photoBackend, photos } = await threePortraits();
    await withBackend<unknown>(listBackend).put(PLAN_A, { junk: true });
    const store = createGuestListStore(withBackend<unknown>(listBackend), undefined, photos);
    await store.forgetPortraits(PLAN_A, new Set([first, second, third]));
    expect(await rows(photoBackend)).toEqual([`${PLAN_A}:${first}`, `${PLAN_A}:${second}`, `${PLAN_A}:${third}`]);
  });

  it("removes none when another tab holds the lock past the bound, so no save can land between the read and the removal", async () => {
    const { listBackend, photoBackend, photos } = await threePortraits();
    const busy: Exclusive = () => Promise.resolve({ ran: false } as const);
    const store = createGuestListStore(withBackend<unknown>(listBackend), busy, photos);
    await store.forgetPortraits(PLAN_A, new Set([first, second, third]));
    expect(await rows(photoBackend)).toEqual([`${PLAN_A}:${first}`, `${PLAN_A}:${second}`, `${PLAN_A}:${third}`]);
  });
});

// ---------------------------------------------------------------------------
// The browser's own lock runner, with stand-ins for the browser's lock manager:
// a save learns that it holds the lock only from a granted request.
// ---------------------------------------------------------------------------

describe("guest list store: the browser's own lock runner tells a save whether it holds the lock", () => {
  type Answer = "granted" | "dropped";

  /** A lock manager that grants or drops each request in turn, as a browser can; past the list, it grants. */
  function lockManager(answers: readonly Answer[]): LockManager {
    let asked = 0;
    const request: LockManager["request"] = (_name: string, second: LockOptions | LockGrantedCallback, third?: LockGrantedCallback): Promise<unknown> => {
      const granted = typeof second === "function" ? second : third;
      const answer = answers[asked] ?? "granted";
      asked += 1;
      if (answer === "dropped" || granted === undefined) return Promise.reject(new DOMException("The request was dropped.", "AbortError"));
      return Promise.resolve().then((): unknown => granted(null));
    };
    return { request, query: () => Promise.resolve({ held: [], pending: [] }) };
  }

  function useLocks(locks: LockManager): void {
    Object.defineProperty(navigator, "locks", { value: locks, configurable: true, writable: true });
  }

  afterEach(() => {
    Reflect.deleteProperty(navigator, "locks");
  });

  /** Storage full for a mark: the plan's range can still be deleted, but the mark cannot be written. */
  const fullForMarks = (backend: CacheBackend): CacheBackend => through(backend, {
    deletePrefix: (prefix, mark) => (mark === undefined ? backend.deletePrefix?.(prefix) ?? Promise.resolve() : Promise.reject(new Error("quota"))),
  });

  /**
   * Tab B takes up the stored list; tab A deletes it with storage full for the mark, and starts a new
   * one. B's held save can then know the list was removed only by its count, read only under the lock.
   */
  async function heldAcrossAnUnwrittenMark(): Promise<{ readonly listBackend: CacheBackend; readonly tabB: GuestListStore; readonly loaded: Stamp }> {
    useLocks(lockManager([]));
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const photosB = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    // Both tabs use the runner every page uses: the browser's own lock.
    const tabB = createGuestListStore(withBackend<unknown>(listBackend), undefined, photosB);
    const tabA = createGuestListStore(withBackend<unknown>(listBackend), undefined, createGuestPhotoStore(withBackend<unknown>(fullForMarks(photoBackend))));
    expect((await tabA.save(listFor(PLAN_A, { guests: [guestAt(1, null, null, "Ada Canary")] }), null)).kind).toBe("saved");
    const opened = await tabB.open(PLAN_A);
    if (opened.kind !== "ready") throw new Error(opened.kind);
    tabB.adoptView(PLAN_A, opened.view);
    await tabA.erase(PLAN_A);
    expect((await tabA.save(listFor(PLAN_A, { updatedAt: "2026-11-13T11:00:00.000Z", guests: [guestAt(7, null, null, "A new guest")] }), null)).kind).toBe("saved");
    return { listBackend, tabB, loaded: stampOf(opened.list) };
  }

  async function storedTitle(listBackend: CacheBackend): Promise<string | null> {
    const opened = await createGuestListStore(withBackend<unknown>(listBackend)).open(PLAN_A);
    return opened.kind === "ready" ? opened.list.title : null;
  }

  for (const answers of [["granted"], ["dropped", "granted"]] as const) {
    it(`a request answered ${answers.join(", then ")} runs the save holding the lock: across an unwritten mark, the count shows the removal`, async () => {
      const { listBackend, tabB, loaded } = await heldAcrossAnUnwrittenMark();
      useLocks(lockManager(answers));
      const answer = await tabB.save(listFor(PLAN_A, { title: "Typed before the Delete", guests: [guestAt(1, null, null, "Ada Canary")] }), loaded);
      expect(answer.kind).toBe("removed-elsewhere");
      expect(await storedTitle(listBackend)).toBe("");
    });
  }

  it("a request dropped twice runs the save without the lock, which reads no count: it goes over the stored list, as before", async () => {
    const { listBackend, tabB, loaded } = await heldAcrossAnUnwrittenMark();
    useLocks(lockManager(["dropped", "dropped"]));
    const answer = await tabB.save(listFor(PLAN_A, { title: "Typed before the Delete", guests: [guestAt(1, null, null, "Ada Canary")] }), loaded);
    expect(answer.kind).toBe("saved-over-other");
    expect(await storedTitle(listBackend)).toBe("Typed before the Delete");
  });
});
