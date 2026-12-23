import { afterEach, beforeEach, describe, it, expect, vi } from "vitest";
import { memoryBackend, withBackend, type CacheBackend } from "../../lib/idb-cache.js";
import { emptyGuestList, LIST_VERSION, printedFromOlderCopy, type Guest, type GuestList } from "../../lib/guest-list/model.js";
import { markPrinted } from "../../lib/guest-list/paper.js";
import {
  createGuestListStore,
  createGuestPhotoStore,
  stampOf,
  type Exclusive,
  type GuestListStore,
  type Opened,
  type Saved,
  type Stamp,
} from "../../lib/guest-list/store.js";
import { AUTOSAVE_MS, UNDO_STEPS, useGuestListStore } from "../guest-list-store.js";

const PLAN_A = "5b0a6f0e-7f0b-4d7e-9c3a-2f6f6f0a1b11";
const PLAN_B = "6c1b7a1f-8a1c-4e8f-8d4b-3a7a7a1b2c22";
const START = "2026-11-13T10:00:00.000Z";
const CANARY = "CANARY-Q7";

function uuid(n: number): string {
  return `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
}

function guest(n: number, tableId: string | null = null, seat: number | null = null): Guest {
  return { id: uuid(1000 + n), name: `Guest ${String(n)}`, party: "", tableId, seat };
}

/** A clock that moves on one second each time it is read. */
function clock(): () => string {
  let ms = Date.parse(START);
  return () => {
    ms += 1000;
    return new Date(ms).toISOString();
  };
}

function device(): { backend: CacheBackend; store: GuestListStore } {
  const backend = memoryBackend();
  return { backend, store: createGuestListStore(withBackend<unknown>(backend)) };
}

const state = () => useGuestListStore.getState();

const titled = (title: string) => (list: GuestList): GuestList => ({ ...list, title });

/** What another device store over the same backend finds: what a reload would open. */
async function reopened(backend: CacheBackend, planId: string): Promise<Opened> {
  return createGuestListStore(withBackend<unknown>(backend)).open(planId);
}

function storedTitle(opened: Opened): string | null {
  return opened.kind === "ready" ? opened.list.title : null;
}

/** Another tab of the same browser: a device store of its own over the same storage, used directly. */
function otherTabOn(backend: CacheBackend): GuestListStore {
  return createGuestListStore(withBackend<unknown>(backend));
}

/** What a tab holds after opening the plan: the list and the stamp of the copy it loaded. */
async function loadedBy(tab: GuestListStore, planId: string): Promise<{ readonly list: GuestList; readonly stamp: Stamp }> {
  const opened = await tab.open(planId);
  if (opened.kind !== "ready") throw new Error("nothing stored to load");
  return { list: opened.list, stamp: stampOf(opened.list) };
}

/** A clock that gives each of `moments` in turn, then stays on the last. */
function clockOf(moments: readonly string[]): () => string {
  let at = 0;
  return () => {
    const moment = moments[Math.min(at, moments.length - 1)] ?? START;
    at += 1;
    return moment;
  };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  state().reset();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

/**
 * A wait for the lock that a case holds a save on. Each is let go as its case
 * ends, so a case that fails before letting go cannot leave every later case
 * waiting on that save.
 */
const lockWaits: { readonly resolve: (value: undefined) => void }[] = [];
function aLockWait(): { readonly promise: Promise<undefined>; readonly resolve: (value: undefined) => void } {
  const wait = deferred<undefined>();
  lockWaits.push(wait);
  return wait;
}
afterEach(() => {
  for (const wait of lockWaits.splice(0)) wait.resolve(undefined);
});

describe("guest list page state: constants", () => {
  it("saves within 600 ms and keeps thirty undo steps", () => {
    expect(AUTOSAVE_MS).toBe(600);
    expect(UNDO_STEPS).toBe(30);
  });
});

describe("guest list page state: opening", () => {
  it("opens a new list in memory and writes nothing until the first change", async () => {
    const { backend, store } = device();
    const save = vi.spyOn(store, "save");
    const opening = state().open(PLAN_A, store, clock());
    expect(state().planId).toBe(PLAN_A);
    expect(state().phase).toBe("opening");
    await opening;

    expect(state().phase).toBe("ready");
    expect(state().kept).toBe(true);
    expect(state().list).toEqual(emptyGuestList(PLAN_A, "2026-11-13T10:00:01.000Z"));
    expect(state().canUndo).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).not.toHaveBeenCalled();
    expect(await reopened(backend, PLAN_A)).toEqual({ kind: "new" });
  });

  it("opens a stored list as it was kept", async () => {
    const { store } = device();
    const kept = { ...emptyGuestList(PLAN_A, START), title: "Dinner", guests: [guest(1)] };
    expect((await store.save(kept, null)).kind).toBe("saved");

    await state().open(PLAN_A, store, clock());
    expect(state().phase).toBe("ready");
    expect(state().list).toEqual({ ...kept, revision: 1 });
    expect(state().kept).toBe(true);
    expect(state().notice).toBeNull();
  });

  it("says how many guests a repair put back to seat, and saves the repaired list", async () => {
    const { backend, store } = device();
    const table = { id: uuid(1), number: 1, name: "", seats: 2 };
    const broken = {
      ...emptyGuestList(PLAN_A, START),
      tables: [table],
      guests: [guest(1, table.id, 1), guest(2, uuid(99), 1), guest(3, table.id, 5)],
    };
    await withBackend<unknown>(backend).put(PLAN_A, broken);
    const save = vi.spyOn(store, "save");

    await state().open(PLAN_A, store, clock());
    expect(state().notice).toEqual({ kind: "repaired", unseated: 2 });
    await state().flush();
    expect(save).toHaveBeenCalledTimes(1);
    const again = await reopened(backend, PLAN_A);
    expect(again.kind === "ready" ? again.repaired : -1).toBe(0);
    expect(again.kind === "ready" ? again.list.guests.map((g) => g.tableId) : []).toEqual([
      table.id,
      null,
      null,
    ]);

    state().dismissNotice();
    expect(state().notice).toBeNull();
  });

  it("leaves the list empty while what is stored cannot be read, until start again", async () => {
    const { backend, store } = device();
    await withBackend<unknown>(backend).put(PLAN_A, { planId: PLAN_A, guests: "not a list" });

    await state().open(PLAN_A, store, clock());
    expect(state().phase).toBe("unreadable");
    expect(state().list).toBeNull();
    state().apply(titled("Ignored"));
    expect(state().list).toBeNull();
    expect(state().canUndo).toBe(false);

    await state().startAgain();
    expect(state().phase).toBe("ready");
    expect(state().list?.planId).toBe(PLAN_A);
    expect(state().list?.guests).toEqual([]);
    expect(await backend.get(PLAN_A)).toBeNull();
  });

  it("works in memory when storage refuses, and says the list is not kept", async () => {
    const refuse = (): Promise<never> => Promise.reject(new Error(`refused ${CANARY}`));
    const refusing: CacheBackend = { get: refuse, put: refuse, delete: refuse, deleteIf: refuse, upsert: refuse, list: refuse };
    const store = createGuestListStore(withBackend<unknown>(refusing));

    await state().open(PLAN_A, store, clock());
    expect(state().phase).toBe("ready");
    expect(state().kept).toBe(false);
    state().apply(titled("Dinner"));
    await state().flush();
    expect(state().kept).toBe(false);
    expect(state().list?.title).toBe("Dinner");
  });

  it("does not let an older open's answer overwrite a newer open", async () => {
    const { store } = device();
    const slow = deferred<Opened>();
    vi.spyOn(store, "open").mockImplementation((planId) =>
      planId === PLAN_A ? slow.promise : Promise.resolve({ kind: "new" }),
    );

    const first = state().open(PLAN_A, store, clock());
    await state().open(PLAN_B, store, clock());
    slow.resolve({ kind: "ready", list: emptyGuestList(PLAN_A, START), repaired: 3 });
    await first;

    expect(state().planId).toBe(PLAN_B);
    expect(state().phase).toBe("ready");
    expect(state().list?.planId).toBe(PLAN_B);
    expect(state().notice).toBeNull();
  });

  it("does not let an older open's answer overwrite a newer open of the same plan", async () => {
    const { store } = device();
    const slow = deferred<Opened>();
    const fresh = { ...emptyGuestList(PLAN_A, START), title: "Newer" };
    vi.spyOn(store, "open")
      .mockImplementationOnce(() => slow.promise)
      .mockImplementationOnce(() => Promise.resolve({ kind: "ready", list: fresh, repaired: 0 }));

    const first = state().open(PLAN_A, store, clock());
    await state().open(PLAN_A, store, clock());
    slow.resolve({ kind: "unreadable" });
    await first;

    expect(state().phase).toBe("ready");
    expect(state().list?.title).toBe("Newer");
  });
});

describe("guest list page state: changes and autosave", () => {
  it("saves a change within 600 ms", async () => {
    const { backend, store } = device();
    const save = vi.spyOn(store, "save");
    await state().open(PLAN_A, store, clock());

    state().apply(titled("Dinner"));
    expect(state().list?.title).toBe("Dinner");
    expect(state().list?.updatedAt).toBe("2026-11-13T10:00:02.000Z");
    expect(state().canUndo).toBe(true);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 1);
    expect(save).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(save).toHaveBeenCalledTimes(1);
    await state().flush();

    expect(state().kept).toBe(true);
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Dinner");
  });

  it("makes one save holding the later list for two changes inside 600 ms, without restarting the timer", async () => {
    const { backend, store } = device();
    const save = vi.spyOn(store, "save");
    await state().open(PLAN_A, store, clock());

    state().apply(titled("First"));
    await vi.advanceTimersByTimeAsync(400);
    state().apply(titled("Second"));
    await vi.advanceTimersByTimeAsync(200);
    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[0].title).toBe("Second");
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(1);
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Second");
  });

  it("passes the stamp of the copy it opened or last saved, so another tab's copy is noticed", async () => {
    const { store } = device();
    const save = vi.spyOn(store, "save");
    await state().open(PLAN_A, store, clock());
    state().apply(titled("One"));
    await state().flush();
    const firstSaved = state().list?.updatedAt;
    state().apply(titled("Two"));
    await state().flush();
    const secondSaved = state().list?.updatedAt;
    state().apply(titled("Three"));
    await state().flush();

    expect(save.mock.calls[0]?.[1]).toBeNull();
    expect(save.mock.calls[1]?.[1]).toEqual({ revision: 1, updatedAt: firstSaved });
    expect(save.mock.calls[2]?.[1]).toEqual({ revision: 2, updatedAt: secondSaved });
  });

  it("opens a stored list and passes its stamp with the first save", async () => {
    const { backend, store } = device();
    await withBackend<unknown>(backend).put(PLAN_A, { ...emptyGuestList(PLAN_A, START), title: "Kept", revision: 7 });
    const save = vi.spyOn(store, "save");
    await state().open(PLAN_A, store, clock());
    state().apply(titled("Changed"));
    await state().flush();

    expect(save.mock.calls[0]?.[1]).toEqual({ revision: 7, updatedAt: START });
    expect(state().notice).toBeNull();
    expect((await loadedBy(otherTabOn(backend), PLAN_A)).stamp.revision).toBe(8);
  });

  it("never reads the revision from the page's list: its own saves are not mistaken for another tab's", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    for (const title of ["One", "Two", "Three"]) {
      state().apply(titled(title));
      await state().flush();
      expect(state().notice).toBeNull();
    }
    // The device counts three saves.
    expect((await loadedBy(otherTabOn(backend), PLAN_A)).stamp.revision).toBe(3);

    // Whatever the page's list says its revision is, the save goes by the stamp of the copy loaded.
    state().apply((list) => ({ ...list, title: "Four", revision: 99 }));
    await state().flush();
    expect(state().notice).toBeNull();
    expect((await loadedBy(otherTabOn(backend), PLAN_A)).stamp.revision).toBe(4);
  });

  it("makes no undo step and no save for a change that changes nothing", async () => {
    const { store } = device();
    const save = vi.spyOn(store, "save");
    await state().open(PLAN_A, store, clock());
    const before = state().list;

    state().apply((list) => list);
    expect(state().list).toBe(before);
    expect(state().canUndo).toBe(false);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).not.toHaveBeenCalled();
  });

  it("makes no undo step when asked not to, and still saves", async () => {
    const { store } = device();
    const save = vi.spyOn(store, "save");
    await state().open(PLAN_A, store, clock());

    state().apply(titled("Dinner"), { undo: false });
    expect(state().list?.title).toBe("Dinner");
    expect(state().canUndo).toBe(false);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("saves at once on flush when a save is waiting", async () => {
    const { backend, store } = device();
    const save = vi.spyOn(store, "save");
    await state().open(PLAN_A, store, clock());

    state().apply(titled("Dinner"));
    await state().flush();
    expect(save).toHaveBeenCalledTimes(1);
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Dinner");
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("waits on flush for a save already running, then saves what changed meanwhile", async () => {
    const { backend, store } = device();
    const gate = deferred<undefined>();
    const real = store.save.bind(store);
    const save = vi.spyOn(store, "save").mockImplementationOnce(async (list, loaded) => {
      await gate.promise;
      return real(list, loaded);
    });
    await state().open(PLAN_A, store, clock());

    state().apply(titled("First"));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(save).toHaveBeenCalledTimes(1);
    state().apply(titled("Second"));
    let flushed = false;
    const flushing = state().flush().then(() => {
      flushed = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(flushed).toBe(false);
    expect(save).toHaveBeenCalledTimes(1);

    gate.resolve(undefined);
    await flushing;
    expect(save).toHaveBeenCalledTimes(2);
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Second");
  });

  it("keeps the list in memory when a save is not kept, and tries again after the next change", async () => {
    const { backend, store } = device();
    const save = vi.spyOn(store, "save").mockResolvedValueOnce({ kind: "not-kept" });
    await state().open(PLAN_A, store, clock());

    state().apply(titled("First"));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(save).toHaveBeenCalledTimes(1);
    expect(state().kept).toBe(false);
    expect(state().list?.title).toBe("First");
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).toHaveBeenCalledTimes(1);

    state().apply(titled("Second"));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    await state().flush();
    expect(save).toHaveBeenCalledTimes(2);
    expect(state().kept).toBe(true);
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Second");
  });

  it("says when another tab had kept a copy this tab had not loaded, and keeps this one", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply(titled("Ours"));
    await state().flush();

    // Another tab saves a later copy of the same list.
    const otherTab = createGuestListStore(withBackend<unknown>(backend));
    const theirs = { ...emptyGuestList(PLAN_A, "2026-11-14T09:00:00.000Z"), title: "Theirs" };
    expect((await otherTab.save(theirs, null)).kind).toBe("saved-over-other");

    state().apply(titled("Ours again"));
    await state().flush();
    expect(state().notice).toEqual({ kind: "other-tab" });
    expect(state().kept).toBe(true);
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Ours again");
  });

  it("saves a change still waiting when another plan is opened, before reading the new plan", async () => {
    const { backend, store } = device();
    const gate = deferred<undefined>();
    const real = store.save.bind(store);
    const save = vi.spyOn(store, "save").mockImplementationOnce(async (list, loaded) => {
      await gate.promise;
      return real(list, loaded);
    });
    const open = vi.spyOn(store, "open");
    await state().open(PLAN_A, store, clock());
    state().apply(titled("Plan A dinner"));

    const opening = state().open(PLAN_B, store, clock());
    expect(save).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(0);
    expect(open).toHaveBeenCalledTimes(1);
    let flushed = false;
    const flushing = state().flush().then(() => {
      flushed = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(flushed).toBe(false);

    gate.resolve(undefined);
    await opening;
    await flushing;
    expect(open).toHaveBeenCalledTimes(2);
    expect(state().list?.planId).toBe(PLAN_B);
    expect(state().list?.title).toBe("");
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Plan A dinner");
  });

  it("does nothing, and throws nothing, when a change throws", async () => {
    const { store } = device();
    await state().open(PLAN_A, store, clock());
    const before = state().list;

    expect(() => {
      state().apply(() => {
        throw new Error(CANARY);
      });
    }).not.toThrow();
    expect(state().list).toBe(before);
    expect(state().canUndo).toBe(false);
  });
});

describe("guest list page state: whether a change is still waiting to be kept", () => {
  it("is true from a change until its save has finished, and false before and after", async () => {
    const { store } = device();
    const gate = deferred<undefined>();
    const real = store.save.bind(store);
    vi.spyOn(store, "save").mockImplementationOnce(async (list, loaded, opts) => {
      await gate.promise;
      return real(list, loaded, opts);
    });
    expect(state().changeWaiting()).toBe(false);
    await state().open(PLAN_A, store, clock());
    expect(state().changeWaiting()).toBe(false);

    // Waiting to be kept: inside the autosave's 600 ms.
    state().apply(titled("Dinner"));
    expect(state().changeWaiting()).toBe(true);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 1);
    expect(state().changeWaiting()).toBe(true);

    // Being kept: the save has started and has not answered.
    await vi.advanceTimersByTimeAsync(1);
    expect(state().changeWaiting()).toBe(true);

    gate.resolve(undefined);
    await state().flush();
    expect(state().changeWaiting()).toBe(false);
  });

  it("is true while a list left for another plan is still being kept", async () => {
    const { store } = device();
    const gate = deferred<undefined>();
    const real = store.save.bind(store);
    vi.spyOn(store, "save").mockImplementationOnce(async (list, loaded, opts) => {
      await gate.promise;
      return real(list, loaded, opts);
    });
    await state().open(PLAN_A, store, clock());
    state().apply(titled("Plan A dinner"));
    const opening = state().open(PLAN_B, store, clock());
    expect(state().changeWaiting()).toBe(true);
    gate.resolve(undefined);
    await opening;
    await state().flush();
    expect(state().changeWaiting()).toBe(false);
  });

  it("stays true while the device is not keeping the change, and is false once the page state is reset", async () => {
    const { store } = device();
    vi.spyOn(store, "save").mockResolvedValue({ kind: "not-kept" });
    await state().open(PLAN_A, store, clock());
    state().apply(titled("Dinner"));
    await state().flush();
    expect(state().kept).toBe(false);
    expect(state().changeWaiting()).toBe(true);
    state().reset();
    expect(state().changeWaiting()).toBe(false);
  });
});

describe("guest list page state: undo", () => {
  it("returns to the opened list after thirty changes and thirty-one undos", async () => {
    const { store } = device();
    await state().open(PLAN_A, store, clock());
    const opened = state().list;

    for (let i = 1; i <= 30; i += 1) {
      state().apply((list) => ({ ...list, title: `Step ${String(i)}`, guests: [...list.guests, guest(i)] }));
    }
    expect(state().list?.guests).toHaveLength(30);
    for (let i = 0; i < 31; i += 1) state().undo();

    expect(state().canUndo).toBe(false);
    expect(state().list?.title).toBe(opened?.title);
    expect(state().list?.guests).toEqual(opened?.guests);
    expect(state().list?.tables).toEqual(opened?.tables);
  });

  it("keeps thirty undo steps from thirty-one changes, dropping the oldest", async () => {
    const { store } = device();
    await state().open(PLAN_A, store, clock());

    for (let i = 1; i <= 31; i += 1) state().apply(titled(`Step ${String(i)}`));
    for (let i = 0; i < 30; i += 1) {
      expect(state().canUndo).toBe(true);
      state().undo();
    }
    expect(state().canUndo).toBe(false);
    expect(state().list?.title).toBe("Step 1");
  });

  it("keeps the paper version and printed time on undo after a print, and marks the list changed since", async () => {
    const { store } = device();
    const save = vi.spyOn(store, "save");
    await state().open(PLAN_A, store, clock());

    state().apply((list) => ({ ...list, title: "Dinner", eventDate: "2027-02-14", sortBy: "first-word" }));
    state().apply(
      (list) => ({
        ...list,
        paperVersion: list.paperVersion + 1,
        printedAt: "2026-11-13T12:00:00.000Z",
        changedSincePrint: false,
      }),
      { undo: false },
    );
    await state().flush();
    const printedUpdatedAt = state().list?.updatedAt;

    state().undo();
    const undone = state().list;
    expect(undone?.title).toBe("");
    expect(undone?.eventDate).toBeNull();
    expect(undone?.sortBy).toBe("last-word");
    expect(undone?.paperVersion).toBe(1);
    expect(undone?.printedAt).toBe("2026-11-13T12:00:00.000Z");
    expect(undone?.changedSincePrint).toBe(true);
    expect(undone?.updatedAt).not.toBe(printedUpdatedAt);
    expect(state().canUndo).toBe(false);

    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(save).toHaveBeenCalledTimes(2);
    expect(save.mock.calls[1]?.[0]).toEqual(undone);
  });

  it("does nothing on undo with nothing to undo", async () => {
    const { store } = device();
    const save = vi.spyOn(store, "save");
    await state().open(PLAN_A, store, clock());
    const before = state().list;

    state().undo();
    expect(state().list).toBe(before);
    await vi.advanceTimersByTimeAsync(2000);
    expect(save).not.toHaveBeenCalled();
  });
});

describe("guest list page state: erasing and resetting", () => {
  it("erases the stored list and leaves a new empty list with no undo and no notice", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply(titled("Dinner"));
    await state().flush();
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    useGuestListStore.setState({ notice: { kind: "other-tab" } });

    await state().eraseList();
    expect(await backend.get(PLAN_A)).toBeNull();
    expect(state().phase).toBe("ready");
    expect(state().list?.planId).toBe(PLAN_A);
    expect(state().list?.title).toBe("");
    expect(state().list?.guests).toEqual([]);
    expect(state().canUndo).toBe(false);
    expect(state().notice).toBeNull();

    await vi.advanceTimersByTimeAsync(5000);
    await state().flush();
    expect(await backend.get(PLAN_A)).toBeNull();
  });

  it("waits for a running save before erasing, so nothing is left stored", async () => {
    const { backend, store } = device();
    const gate = deferred<undefined>();
    const real = store.save.bind(store);
    vi.spyOn(store, "save").mockImplementationOnce(async (list, loaded) => {
      await gate.promise;
      return real(list, loaded);
    });
    await state().open(PLAN_A, store, clock());
    state().apply(titled("Dinner"));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);

    const erasing = state().eraseList();
    gate.resolve(undefined);
    await erasing;
    await vi.advanceTimersByTimeAsync(5000);
    expect(await backend.get(PLAN_A)).toBeNull();
    expect(state().list?.title).toBe("");
  });

  it("cancels a waiting save on reset and returns to the start", async () => {
    const { backend, store } = device();
    const save = vi.spyOn(store, "save");
    await state().open(PLAN_A, store, clock());
    state().apply(titled("Dinner"));

    state().reset();
    expect(state().planId).toBeNull();
    expect(state().phase).toBe("opening");
    expect(state().list).toBeNull();
    expect(state().kept).toBe(true);
    expect(state().notice).toBeNull();
    expect(state().canUndo).toBe(false);
    await vi.advanceTimersByTimeAsync(5000);
    expect(save).not.toHaveBeenCalled();
    expect(await backend.get(PLAN_A)).toBeNull();
  });
});

/** Refuses the first `count` reads, then works: storage that comes back after a failed open. */
function readsRefusedAtFirst(inner: CacheBackend, count: number): CacheBackend {
  let refusals = count;
  return {
    ...inner,
    get: (key) => {
      if (refusals > 0) {
        refusals -= 1;
        return Promise.reject(new Error(`refused ${CANARY}`));
      }
      return inner.get(key);
    },
  };
}

describe("guest list page state: a list the device could not read is never overwritten unread", () => {
  const storedList = {
    ...emptyGuestList(PLAN_A, START),
    title: "Kept dinner",
    guests: Array.from({ length: 200 }, (_, i) => guest(i + 1)),
  };

  it("writes nothing over a stored list it could not read at open", async () => {
    const inner = memoryBackend();
    await withBackend<unknown>(inner).put(PLAN_A, storedList);
    const before = JSON.stringify(await inner.get(PLAN_A));
    const store = createGuestListStore(withBackend<unknown>(readsRefusedAtFirst(inner, 1)));
    const save = vi.spyOn(store, "save");

    await state().open(PLAN_A, store, clock());
    expect(state().kept).toBe(false);
    expect(state().list?.guests).toEqual([]);
    state().apply((list) => ({ ...list, guests: [guest(900)] }));
    await state().flush();

    expect(JSON.stringify(await inner.get(PLAN_A))).toBe(before);
    expect(save).not.toHaveBeenCalled();
    expect(state().kept).toBe(false);
    expect(state().notice).toBeNull();
    expect(state().list?.guests).toEqual([guest(900)]);

    // Every later attempt reads again and still writes nothing.
    state().apply((list) => ({ ...list, guests: [...list.guests, guest(901)] }));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    await state().flush();
    expect(JSON.stringify(await inner.get(PLAN_A))).toBe(before);
    expect(save).not.toHaveBeenCalled();
    expect(state().kept).toBe(false);
  });

  it("writes nothing over an unreadable stored value it could not read at open", async () => {
    const inner = memoryBackend();
    await withBackend<unknown>(inner).put(PLAN_A, { planId: PLAN_A, guests: "not a list" });
    const before = JSON.stringify(await inner.get(PLAN_A));
    const store = createGuestListStore(withBackend<unknown>(readsRefusedAtFirst(inner, 1)));
    const save = vi.spyOn(store, "save");

    await state().open(PLAN_A, store, clock());
    expect(state().kept).toBe(false);
    state().apply(titled("Typed since"));
    await state().flush();

    expect(JSON.stringify(await inner.get(PLAN_A))).toBe(before);
    expect(save).not.toHaveBeenCalled();
    expect(state().kept).toBe(false);
    expect(state().notice).toBeNull();
  });

  it("saves as usual once a second read finds nothing stored", async () => {
    const inner = memoryBackend();
    const store = createGuestListStore(withBackend<unknown>(readsRefusedAtFirst(inner, 1)));
    const save = vi.spyOn(store, "save");

    await state().open(PLAN_A, store, clock());
    expect(state().kept).toBe(false);
    state().apply(titled("Dinner"));
    await state().flush();

    expect(save).toHaveBeenCalledTimes(1);
    expect(save.mock.calls[0]?.[1]).toBeNull();
    expect(storedTitle(await reopened(inner, PLAN_A))).toBe("Dinner");
    expect(state().kept).toBe(true);
    expect(state().notice).toBeNull();
  });

  it("writes nothing while reads keep failing, and tries again at the next change", async () => {
    const inner = memoryBackend();
    const store = createGuestListStore(withBackend<unknown>(readsRefusedAtFirst(inner, 1000)));
    const open = vi.spyOn(store, "open");
    const save = vi.spyOn(store, "save");

    await state().open(PLAN_A, store, clock());
    state().apply(titled("Dinner"));
    await state().flush();
    expect(open).toHaveBeenCalledTimes(2);
    expect(save).not.toHaveBeenCalled();
    expect(await inner.get(PLAN_A)).toBeNull();
    expect(state().kept).toBe(false);
    expect(state().list?.title).toBe("Dinner");

    // The next change's autosave reads again; the change stays unsaved, so flush reads once more.
    state().apply(titled("Dinner for two"));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(open).toHaveBeenCalledTimes(3);
    await state().flush();
    expect(open).toHaveBeenCalledTimes(4);
    expect(save).not.toHaveBeenCalled();
    expect(await inner.get(PLAN_A)).toBeNull();
    expect(state().kept).toBe(false);
  });

  it("says the session is unread until a read succeeds, and a browser with no storage is not unread", async () => {
    const inner = memoryBackend();
    const store = createGuestListStore(withBackend<unknown>(readsRefusedAtFirst(inner, 1)));
    await state().open(PLAN_A, store, clock());
    expect(state().unread).toBe(true);
    expect(state().kept).toBe(false);
    state().apply(titled("Dinner"));
    await state().flush();
    // The second read found nothing stored, so the session is read and kept.
    expect(state().unread).toBe(false);
    expect(state().kept).toBe(true);
    state().reset();
    expect(state().unread).toBe(false);

    const noStorage: GuestListStore = {
      open: () => Promise.resolve({ kind: "no-storage" }),
      save: () => Promise.resolve({ kind: "not-kept" }),
      erase: () => Promise.resolve(),
      eraseUnreadable: () => Promise.resolve(),
      sweep: () => Promise.resolve([]),
      adoptView: () => undefined,
      forgetPortraits: () => Promise.resolve(),
    };
    await state().open(PLAN_A, noStorage, clock());
    expect(state().phase).toBe("ready");
    expect(state().list?.guests).toEqual([]);
    expect(state().kept).toBe(false);
    expect(state().unread).toBe(false);
  });

  it("while unread, erasing clears the page only and never touches the device", async () => {
    const inner = memoryBackend();
    await withBackend<unknown>(inner).put(PLAN_A, storedList);
    const before = JSON.stringify(await inner.get(PLAN_A));
    const store = createGuestListStore(withBackend<unknown>(readsRefusedAtFirst(inner, 1)));
    const erase = vi.spyOn(store, "erase");

    await state().open(PLAN_A, store, clock());
    expect(state().unread).toBe(true);
    state().apply((list) => ({ ...list, guests: [guest(900)] }));
    await state().eraseList();

    expect(erase).not.toHaveBeenCalled();
    expect(JSON.stringify(await inner.get(PLAN_A))).toBe(before);
    expect(state().list?.guests).toEqual([]);
    expect(state().canUndo).toBe(false);
    expect(state().unread).toBe(true);
    expect(state().kept).toBe(false);
  });

  it("lets a second read that answers after reset change nothing and write nothing", async () => {
    const { backend, store } = device();
    const slow = deferred<Opened>();
    vi.spyOn(store, "open")
      .mockImplementationOnce(() => Promise.resolve({ kind: "not-kept" }))
      .mockImplementationOnce(() => slow.promise);
    const save = vi.spyOn(store, "save");

    await state().open(PLAN_A, store, clock());
    state().apply(titled("Dinner"));
    const flushing = state().flush();
    state().reset();
    slow.resolve({ kind: "new" });
    await flushing;

    expect(save).not.toHaveBeenCalled();
    expect(await backend.get(PLAN_A)).toBeNull();
    expect(state().planId).toBeNull();
    expect(state().list).toBeNull();
  });
});

describe("guest list page state: another tab's changes are taken up", () => {
  /** What another tab of the same browser writes: a later copy of the list, from the copy it had. Answers the list as stored. */
  async function otherTabSaves(backend: CacheBackend, patch: Partial<GuestList>, updatedAt: string): Promise<GuestList> {
    const tab = otherTabOn(backend);
    const before = await loadedBy(tab, PLAN_A);
    const answer = await tab.save({ ...before.list, ...patch, updatedAt }, before.stamp);
    expect(answer.kind).toBe("saved");
    return (await loadedBy(tab, PLAN_A)).list;
  }

  it("takes a newer stored list when nothing is unsaved, clears undo, and saves the next change quietly", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply(titled("Ours"));
    await state().flush();
    expect(state().canUndo).toBe(true);

    await otherTabSaves(backend, { title: "Theirs", guests: [guest(1)] }, "2026-11-14T09:00:00.000Z");
    await state().refresh();
    expect(state().list?.title).toBe("Theirs");
    expect(state().list?.guests).toEqual([guest(1)]);
    expect(state().list?.updatedAt).toBe("2026-11-14T09:00:00.000Z");
    expect(state().canUndo).toBe(false);

    state().apply((list) => ({ ...list, guests: [...list.guests, guest(2)] }));
    await state().flush();
    expect(state().notice).toBeNull();
    const kept = await reopened(backend, PLAN_A);
    expect(kept.kind === "ready" ? kept.list.guests : null).toEqual([guest(1), guest(2)]);
    expect(storedTitle(kept)).toBe("Theirs");
  });

  it("a print stamps updatedAt like any other change, so the 90 days count from it, and takes no undo step", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();
    const before = state().list?.updatedAt;
    state().reset();

    await state().open(PLAN_A, store, clock());
    state().apply((list) => markPrinted(list, "2026-11-14T09:00:00.000Z"), { undo: false });
    expect(state().canUndo).toBe(false);
    expect(state().list?.updatedAt).not.toBe(before);
    await state().flush();
    const kept = await reopened(backend, PLAN_A);
    expect(kept.kind === "ready" ? [kept.list.paperVersion, kept.list.updatedAt] : null).toEqual([1, state().list?.updatedAt]);
  });

  it("takes nothing when the stored list is the one last opened or saved", async () => {
    const { store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply(titled("Ours"));
    await state().flush();
    const before = state().list;
    await state().refresh();
    expect(state().list).toBe(before);
    expect(state().canUndo).toBe(true);
  });

  it("with a change unsaved, reads nothing and keeps this tab's change; the save then says another tab changed it", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply(titled("Ours"));
    await state().flush();
    await otherTabSaves(backend, { title: "Theirs" }, "2026-11-14T09:00:00.000Z");

    state().apply(titled("Ours again"));
    const open = vi.spyOn(store, "open");
    await state().refresh();
    expect(open).not.toHaveBeenCalled();
    expect(state().list?.title).toBe("Ours again");
    await state().flush();
    expect(state().notice).toEqual({ kind: "other-tab" });
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Ours again");
  });

  it("a change made while the device is read goes first: the stored list is not taken", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply(titled("Ours"));
    await state().flush();
    const theirs = await otherTabSaves(backend, { title: "Theirs" }, "2026-11-14T09:00:00.000Z");

    const slow = deferred<Opened>();
    vi.spyOn(store, "open").mockImplementationOnce(() => slow.promise);
    const refreshing = state().refresh();
    state().apply(titled("Typed meanwhile"));
    slow.resolve({ kind: "ready", list: theirs, repaired: 0 });
    await refreshing;
    expect(state().list?.title).toBe("Typed meanwhile");
    expect(state().canUndo).toBe(true);
  });

  it("never lowers the paper's version: a print in another tab, then a change here", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();

    // The other tab prints: version 1, printed, unchanged since.
    await otherTabSaves(backend, { paperVersion: 1, changedSincePrint: false, printedAt: "2026-11-14T09:00:00.000Z" }, "2026-11-14T09:00:00.000Z");
    await state().refresh();
    state().apply((list) => ({ ...list, guests: [...list.guests, guest(2)], changedSincePrint: true }));
    await state().flush();

    const kept = await reopened(backend, PLAN_A);
    if (kept.kind !== "ready") throw new Error("the list was not kept");
    expect(kept.list.paperVersion).toBe(1);
    expect(kept.list.printedAt).toBe("2026-11-14T09:00:00.000Z");
    expect(kept.list.changedSincePrint).toBe(true);
    expect(kept.list.guests).toEqual([guest(1), guest(2)]);
  });

  it("an unread session takes the stored list once a read works, and is then read and kept", async () => {
    const inner = memoryBackend();
    const stored = { ...emptyGuestList(PLAN_A, START), title: "Kept dinner", guests: [guest(1)] };
    await withBackend<unknown>(inner).put(PLAN_A, stored);
    const store = createGuestListStore(withBackend<unknown>(readsRefusedAtFirst(inner, 1)));
    await state().open(PLAN_A, store, clock());
    expect(state().unread).toBe(true);

    await state().refresh();
    expect(state().unread).toBe(false);
    expect(state().kept).toBe(true);
    expect(state().list?.title).toBe("Kept dinner");

    // Nothing stored at all: the session is read, and the next change is kept.
    state().reset();
    const empty = createGuestListStore(withBackend<unknown>(readsRefusedAtFirst(memoryBackend(), 1)));
    await state().open(PLAN_A, empty, clock());
    expect(state().unread).toBe(true);
    await state().refresh();
    expect(state().unread).toBe(false);
    expect(state().kept).toBe(true);
  });

  it("counts each take-up, so a page can clear what it was saying", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply(titled("Ours"));
    await state().flush();
    expect(state().takeUps).toBe(0);

    await state().refresh();
    expect(state().takeUps).toBe(0);
    await otherTabSaves(backend, { title: "Theirs" }, "2026-11-14T09:00:00.000Z");
    await state().refresh();
    expect(state().takeUps).toBe(1);
    await otherTabSaves(backend, { title: "Theirs again" }, "2026-11-14T10:00:00.000Z");
    await state().refresh();
    expect(state().takeUps).toBe(2);
  });

  it("takes an empty list when another tab deleted it, clears undo, says so, and never writes the names back", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, title: "Ours", guests: [guest(1), guest(2)] }));
    await state().flush();
    expect(state().canUndo).toBe(true);

    await createGuestListStore(withBackend<unknown>(backend)).erase(PLAN_A);
    await state().refresh();
    expect(state().list?.guests).toEqual([]);
    expect(state().list?.title).toBe("");
    expect(state().list?.planId).toBe(PLAN_A);
    expect(state().canUndo).toBe(false);
    expect(state().kept).toBe(true);
    expect(state().notice).toEqual({ kind: "removed-elsewhere" });
    expect(state().takeUps).toBe(1);
    // Nothing is written by the take itself.
    await state().flush();
    expect((await reopened(backend, PLAN_A)).kind).toBe("new");

    // The next change stores the empty list, not the names this tab had.
    state().apply(titled("A new start"));
    await state().flush();
    const kept = await reopened(backend, PLAN_A);
    expect(kept.kind === "ready" ? [kept.list.title, kept.list.guests] : null).toEqual(["A new start", []]);
  });

  it("with a change unsaved, a list deleted elsewhere is not read: this tab's list stands, as before", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();
    await createGuestListStore(withBackend<unknown>(backend)).erase(PLAN_A);

    state().apply(titled("Ours again"));
    const open = vi.spyOn(store, "open");
    await state().refresh();
    expect(open).not.toHaveBeenCalled();
    expect(state().list?.title).toBe("Ours again");
    expect(state().list?.guests).toEqual([guest(1)]);
    expect(state().canUndo).toBe(true);
    expect(state().notice).toBeNull();
    expect(state().takeUps).toBe(0);
  });

  it("a session that never opened or saved a list takes nothing when nothing is stored", async () => {
    const { store } = device();
    await state().open(PLAN_A, store, clock());
    const before = state().list;
    await state().refresh();
    expect(state().list).toBe(before);
    expect(state().notice).toBeNull();
    expect(state().takeUps).toBe(0);
  });

  it("changes nothing when the read answers after reset or after another plan is opened", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply(titled("Ours"));
    await state().flush();
    const theirs = await otherTabSaves(backend, { title: "Theirs" }, "2026-11-14T09:00:00.000Z");

    const slow = deferred<Opened>();
    vi.spyOn(store, "open").mockImplementationOnce(() => slow.promise);
    const refreshing = state().refresh();
    state().reset();
    slow.resolve({ kind: "ready", list: theirs, repaired: 0 });
    await refreshing;
    expect(state().planId).toBeNull();
    expect(state().list).toBeNull();
  });
});

describe("guest list page state: a list deleted elsewhere is never written back", () => {
  /** This tab holds a kept list of two guests; another tab then deletes it from the device. */
  async function keptThenDeletedElsewhere(): Promise<{ readonly backend: CacheBackend; readonly store: GuestListStore }> {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, title: "Ours", guests: [guest(1), guest(2)] }));
    await state().flush();
    await otherTabOn(backend).erase(PLAN_A);
    return { backend, store };
  }

  it("with a change waiting when another tab deletes the list, the autosave writes nothing and the page takes an empty list and says so", async () => {
    const { backend, store } = await keptThenDeletedElsewhere();
    const put = vi.spyOn(backend, "put");
    state().apply((list) => ({ ...list, guests: [...list.guests, guest(3)] }));
    expect(state().canUndo).toBe(true);

    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    await state().flush();

    expect(put).not.toHaveBeenCalled();
    expect(await backend.get(PLAN_A)).toBeNull();
    expect(state().list?.guests).toEqual([]);
    expect(state().list?.title).toBe("");
    expect(state().list?.planId).toBe(PLAN_A);
    expect(state().notice).toEqual({ kind: "removed-elsewhere" });
    expect(state().canUndo).toBe(false);
    expect(state().kept).toBe(true);
    expect(state().takeUps).toBe(1);

    // Nothing is left unsaved: no later save brings the names back.
    const save = vi.spyOn(store, "save");
    await vi.advanceTimersByTimeAsync(5000);
    await state().flush();
    expect(save).not.toHaveBeenCalled();
    expect(await backend.get(PLAN_A)).toBeNull();
    // Undo has nothing of the deleted list to bring back.
    state().undo();
    expect(state().list?.guests).toEqual([]);

    // The next change here starts a new list.
    state().apply(titled("A new start"));
    await state().flush();
    const kept = await loadedBy(otherTabOn(backend), PLAN_A);
    expect([kept.list.title, kept.list.guests, kept.stamp.revision]).toEqual(["A new start", [], 1]);
    expect(state().notice).toEqual({ kind: "removed-elsewhere" });
  });

  it("drops a change made while that save was running, with the rest of the deleted list", async () => {
    const { backend, store } = await keptThenDeletedElsewhere();
    const gate = deferred<undefined>();
    const real = store.save.bind(store);
    vi.spyOn(store, "save").mockImplementationOnce(async (list, loaded) => {
      await gate.promise;
      return real(list, loaded);
    });
    state().apply(titled("Typed first"));
    const flushing = state().flush();
    state().apply(titled("Typed while saving"));
    gate.resolve(undefined);
    await flushing;
    await vi.advanceTimersByTimeAsync(5000);
    await state().flush();

    expect(state().list?.title).toBe("");
    expect(state().list?.guests).toEqual([]);
    expect(state().notice).toEqual({ kind: "removed-elsewhere" });
    expect(await backend.get(PLAN_A)).toBeNull();
  });

  it("a session left with a change waiting drops it when the list was deleted elsewhere, and the plan opened next is not told", async () => {
    const { backend, store } = await keptThenDeletedElsewhere();
    state().apply(titled("Typed before leaving"));
    await state().open(PLAN_B, store, clock());
    await state().flush();

    expect(await backend.get(PLAN_A)).toBeNull();
    expect(state().planId).toBe(PLAN_B);
    expect(state().notice).toBeNull();
    expect(state().takeUps).toBe(0);
    expect(state().list?.planId).toBe(PLAN_B);
  });
});

describe("guest list page state: a list that comes back after it was deleted here is said", () => {
  /** This tab holds a kept list and deletes it; another tab, which holds no copy, then stores a list. */
  async function deletedHereThenAddedElsewhere(): Promise<{ readonly backend: CacheBackend; readonly store: GuestListStore }> {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();
    await state().eraseList();
    expect(await backend.get(PLAN_A)).toBeNull();
    expect(state().notice).toBeNull();
    return { backend, store };
  }

  async function anotherTabStoresAList(backend: CacheBackend, title: string): Promise<void> {
    const answer = await otherTabOn(backend).save({ ...emptyGuestList(PLAN_A, "2026-11-14T09:00:00.000Z"), title, guests: [guest(7)] }, null);
    expect(answer.kind).toBe("saved");
  }

  it("takes up a list another tab stored after the delete here, and says names were added", async () => {
    const { backend } = await deletedHereThenAddedElsewhere();
    await anotherTabStoresAList(backend, "Theirs");

    await state().refresh();
    expect(state().list?.title).toBe("Theirs");
    expect(state().list?.guests).toEqual([guest(7)]);
    expect(state().notice).toEqual({ kind: "added-after-delete" });
    expect(state().takeUps).toBe(1);
    expect(state().canUndo).toBe(false);
  });

  it("a delete the device refuses leaves the list on the page and says it could not be deleted; one that then takes clears both", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();
    // The device refuses the delete, so the list is still stored afterwards.
    const refusal = vi.spyOn(backend, "delete").mockRejectedValue(new Error("refused"));
    expect(await state().eraseList()).toBe(false);
    expect(await backend.get(PLAN_A)).not.toBeNull();

    // The page does not show an empty list over names that are still kept: it shows them, and says why.
    expect(state().list?.guests).toEqual([guest(1)]);
    expect(state().notice).toEqual({ kind: "not-deleted" });
    expect(state().canUndo).toBe(false);

    // A later read finds the very copy the page shows: nothing to take, and no word of names added elsewhere.
    await state().refresh();
    expect(state().list?.guests).toEqual([guest(1)]);
    expect(state().notice).toEqual({ kind: "not-deleted" });
    // A change is kept over that same copy, as an ordinary save.
    state().apply((list) => ({ ...list, title: "Still here" }));
    await state().flush();
    expect(state().notice).toEqual({ kind: "not-deleted" });
    expect(state().kept).toBe(true);

    // Tried again once the device allows it, the delete takes: an empty list, and the words go.
    refusal.mockRestore();
    expect(await state().eraseList()).toBe(true);
    expect(await backend.get(PLAN_A)).toBeNull();
    expect(state().list?.guests).toEqual([]);
    expect(state().notice).toBeNull();
  });

  it("a delete that cannot be seen to have taken, because the device cannot be read afterwards, leaves the page's list and says so", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();
    const refusal = vi.spyOn(backend, "delete").mockRejectedValue(new Error("refused"));
    const unread = vi.spyOn(backend, "get").mockRejectedValue(new Error("refused"));
    expect(await state().eraseList()).toBe(false);
    refusal.mockRestore();
    unread.mockRestore();

    expect(state().list?.guests).toEqual([guest(1)]);
    expect(state().notice).toEqual({ kind: "not-deleted" });
    expect(await backend.get(PLAN_A)).not.toBeNull();
    // The next read finds the copy this page had loaded: nothing to take, nothing said of another tab.
    await state().refresh();
    expect(state().list?.guests).toEqual([guest(1)]);
    expect(state().notice).toEqual({ kind: "not-deleted" });
  });

  it("a delete that finds another tab's list in place of the one asked about takes that one up, and removes nothing", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();
    const other = otherTabOn(backend);
    const { list, stamp } = await loadedBy(other, PLAN_A);
    await other.save({ ...list, guests: [guest(1), guest(2)], updatedAt: "2026-11-14T09:00:00.000Z" }, stamp);

    expect(await state().eraseList()).toBe(false);
    expect(state().list?.guests).toEqual([guest(1), guest(2)]);
    expect(state().takeUps).toBe(1);
    expect(state().notice).toBeNull();
    expect(state().deleting).toBe(false);
    // Now it is the list on the page, and goes.
    expect(await state().eraseList()).toBe(true);
    expect(await backend.get(PLAN_A)).toBeNull();
  });

  it("says it once: the mark clears on that take-up", async () => {
    const { backend } = await deletedHereThenAddedElsewhere();
    await anotherTabStoresAList(backend, "Theirs");
    await state().refresh();
    state().dismissNotice();

    const tab = otherTabOn(backend);
    const theirs = await loadedBy(tab, PLAN_A);
    expect((await tab.save({ ...theirs.list, title: "Theirs again", updatedAt: "2026-11-14T10:00:00.000Z" }, theirs.stamp)).kind).toBe("saved");
    await state().refresh();
    expect(state().list?.title).toBe("Theirs again");
    expect(state().notice).toBeNull();
  });

  it("the mark clears when this tab next stores a list itself", async () => {
    const { backend } = await deletedHereThenAddedElsewhere();
    state().apply(titled("A new start here"));
    await state().flush();
    expect(state().notice).toBeNull();

    const tab = otherTabOn(backend);
    const ours = await loadedBy(tab, PLAN_A);
    expect((await tab.save({ ...ours.list, title: "Changed elsewhere", updatedAt: "2026-11-14T10:00:00.000Z" }, ours.stamp)).kind).toBe("saved");
    await state().refresh();
    expect(state().list?.title).toBe("Changed elsewhere");
    expect(state().notice).toBeNull();
  });

  it("with nothing stored after the delete here, a read takes nothing and says nothing", async () => {
    await deletedHereThenAddedElsewhere();
    const before = state().list;
    await state().refresh();
    expect(state().list).toBe(before);
    expect(state().notice).toBeNull();
    expect(state().takeUps).toBe(0);
  });

  it("a delete that never touched the device (the list here was never read) leaves no mark", async () => {
    const inner = memoryBackend();
    await withBackend<unknown>(inner).put(PLAN_A, { ...emptyGuestList(PLAN_A, START), title: "Kept dinner", guests: [guest(1)] });
    const store = createGuestListStore(withBackend<unknown>(readsRefusedAtFirst(inner, 1)));
    await state().open(PLAN_A, store, clock());
    expect(state().unread).toBe(true);
    await state().eraseList();

    await state().refresh();
    expect(state().list?.title).toBe("Kept dinner");
    expect(state().notice).toBeNull();
  });
});

describe("guest list page state: a list this page's own sweep removed is said to be removed under the rule", () => {
  const SWEPT = { sweptHere: true } as const;

  it("a fresh open after the sweep removed the list shows an empty list and says why", async () => {
    const { store } = device();
    await state().open(PLAN_A, store, clock(), SWEPT);
    expect(state().phase).toBe("ready");
    expect(state().list?.guests).toEqual([]);
    expect(state().notice).toEqual({ kind: "removed-by-rule" });
    expect(state().kept).toBe(true);
  });

  it("a fresh open says nothing of the rule when the sweep removed nothing, or when a list is stored after all", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock(), { sweptHere: false });
    expect(state().notice).toBeNull();
    state().reset();

    // Another tab stored a list between this page's sweep and its read: that list is shown, as it is.
    await otherTabOn(backend).save({ ...emptyGuestList(PLAN_A, START), title: "Stored since", guests: [guest(1)] }, null);
    await state().open(PLAN_A, store, clock(), SWEPT);
    expect(state().list?.title).toBe("Stored since");
    expect(state().notice).toBeNull();
  });

  it("a page mounted again over its list takes an empty list and says the rule removed it, not another tab", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, title: "Ours", guests: [guest(1), guest(2)] }));
    await state().flush();
    // The mount's sweep removes the list from the device, then the mount reads.
    await otherTabOn(backend).erase(PLAN_A);

    await state().refresh(SWEPT);
    expect(state().list?.guests).toEqual([]);
    expect(state().list?.title).toBe("");
    expect(state().notice).toEqual({ kind: "removed-by-rule" });
    expect(state().canUndo).toBe(false);
    expect(state().takeUps).toBe(1);

    // A change then does not bring the old names back.
    state().apply(titled("A new start"));
    await state().flush();
    const kept = await loadedBy(otherTabOn(backend), PLAN_A);
    expect([kept.list.title, kept.list.guests]).toEqual(["A new start", []]);
  });

  it("with a change unsaved, the mount's read takes nothing; the save then writes nothing and says the rule removed the list", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();
    state().apply(titled("Typed before leaving"));
    await otherTabOn(backend).erase(PLAN_A);

    const open = vi.spyOn(store, "open");
    await state().refresh(SWEPT);
    expect(open).not.toHaveBeenCalled();
    expect(state().list?.title).toBe("Typed before leaving");
    expect(state().notice).toBeNull();

    await state().flush();
    expect(await backend.get(PLAN_A)).toBeNull();
    expect(state().list?.guests).toEqual([]);
    expect(state().list?.title).toBe("");
    expect(state().notice).toEqual({ kind: "removed-by-rule" });
  });

  it("says it once: a later removal elsewhere is not laid at the rule's door", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock(), SWEPT);
    state().apply(titled("A new start"));
    await state().flush();
    state().dismissNotice();
    await otherTabOn(backend).erase(PLAN_A);
    await state().refresh();
    expect(state().notice).toEqual({ kind: "removed-elsewhere" });
  });

  it("a read with no word about the sweep is as before: a list gone is removed elsewhere", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply(titled("Ours"));
    await state().flush();
    await otherTabOn(backend).erase(PLAN_A);
    await state().refresh({ sweptHere: false });
    expect(state().notice).toEqual({ kind: "removed-elsewhere" });
  });
});

describe("guest list page state: a print gives way to another tab's list", () => {
  const PRINTED_AT = "2026-11-15T10:00:00.000Z";

  /** A print, recorded as the paper page records it: it gives way, and says how it stands on their copy. */
  function recordPrint(): void {
    let printed = 0;
    state().apply(
      (list) => {
        const next = markPrinted(list, PRINTED_AT);
        printed = next.paperVersion;
        return next;
      },
      { undo: false, ifOtherCopy: (theirs) => printedFromOlderCopy(theirs, printed, PRINTED_AT) },
    );
  }

  /** This tab holds a kept list of one guest; another tab then changes it, and this tab is not told. */
  async function changedElsewhereUnseen(patch: Partial<GuestList> = {}): Promise<{ readonly backend: CacheBackend; readonly store: GuestListStore }> {
    const { backend, store } = device();
    await otherTabOn(backend).save({ ...emptyGuestList(PLAN_A, START), title: "Older", guests: [guest(1)] }, null);
    await state().open(PLAN_A, store, clock());
    const tab = otherTabOn(backend);
    const theirs = await loadedBy(tab, PLAN_A);
    const answer = await tab.save(
      { ...theirs.list, title: "Theirs", guests: [guest(1), guest(2)], updatedAt: "2026-11-14T09:00:00.000Z", ...patch },
      theirs.stamp,
    );
    expect(answer.kind).toBe("saved");
    return { backend, store };
  }

  it("asks the device to give way only while every change waiting is one that gives way", async () => {
    const { store } = device();
    const save = vi.spyOn(store, "save");
    await state().open(PLAN_A, store, clock());

    recordPrint();
    await state().flush();
    expect(save.mock.calls[0]?.[2]).toEqual({ yieldToOther: true });

    state().apply(titled("Ordinary"));
    await state().flush();
    expect(save.mock.calls[1]?.[2]).toEqual({ yieldToOther: false });

    // An ordinary change before the print, and one after it, each make the save an ordinary one.
    state().apply(titled("Before the print"));
    recordPrint();
    await state().flush();
    expect(save.mock.calls[2]?.[2]).toEqual({ yieldToOther: false });
    state().apply((list) => ({ ...list, changedSincePrint: true }));
    await state().flush();
    recordPrint();
    state().apply(titled("After the print"));
    await state().flush();
    expect(save.mock.calls[4]?.[2]).toEqual({ yieldToOther: false });
    expect(save).toHaveBeenCalledTimes(5);
  });

  it("a print alone gives way: their list is taken up and kept, with the print recorded as made from an older copy", async () => {
    const { backend } = await changedElsewhereUnseen();
    expect(state().list?.title).toBe("Older");

    recordPrint();
    // The sheet laid out now carries version 1, from the older copy.
    expect(state().list?.paperVersion).toBe(1);
    expect(state().list?.title).toBe("Older");
    await state().flush();

    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
    expect(state().takeUps).toBe(1);
    expect(state().canUndo).toBe(false);
    expect(state().kept).toBe(true);
    expect(state().list?.title).toBe("Theirs");
    expect(state().list?.guests).toEqual([guest(1), guest(2)]);

    const kept = await loadedBy(otherTabOn(backend), PLAN_A);
    expect(kept.list.title).toBe("Theirs");
    expect(kept.list.guests).toEqual([guest(1), guest(2)]);
    // The number that was on the stale sheet, this print's moment, and marked changed since.
    expect(kept.list.paperVersion).toBe(1);
    expect(kept.list.printedAt).toBe(PRINTED_AT);
    expect(kept.list.changedSincePrint).toBe(true);
    // Their copy was revision 2; the print recorded on it is one quiet save more.
    expect(kept.stamp.revision).toBe(3);

    // Nothing is left waiting, and the next change here is an ordinary, quiet one.
    state().dismissNotice();
    state().apply(titled("Ours now"));
    await state().flush();
    expect(state().notice).toBeNull();
  });

  it("gives no later sheet the stale sheet's number: the larger of the two versions is kept", async () => {
    const { backend } = await changedElsewhereUnseen({ paperVersion: 4, printedAt: "2026-11-14T09:00:00.000Z", changedSincePrint: false });
    recordPrint();
    expect(state().list?.paperVersion).toBe(1);
    await state().flush();

    const kept = await loadedBy(otherTabOn(backend), PLAN_A);
    expect(kept.list.paperVersion).toBe(4);
    expect(kept.list.printedAt).toBe(PRINTED_AT);
    expect(kept.list.changedSincePrint).toBe(true);
    // So the next print of the list as it now stands is version 5, a number no sheet has carried.
    expect(markPrinted(kept.list, "2026-11-16T10:00:00.000Z").paperVersion).toBe(5);
  });

  it("an ordinary change waiting with the print keeps this tab's list and says so, as before", async () => {
    const { backend } = await changedElsewhereUnseen();
    state().apply(titled("Ours"));
    recordPrint();
    await state().flush();

    expect(state().notice).toEqual({ kind: "other-tab" });
    expect(state().takeUps).toBe(0);
    const kept = await loadedBy(otherTabOn(backend), PLAN_A);
    expect([kept.list.title, kept.list.guests, kept.list.paperVersion]).toEqual(["Ours", [guest(1)], 1]);
  });

  it("an ordinary change made while the print's save is running keeps this tab's list too", async () => {
    const { backend, store } = await changedElsewhereUnseen();
    const gate = deferred<undefined>();
    const real = store.save.bind(store);
    vi.spyOn(store, "save").mockImplementationOnce(async (list, loaded, opts) => {
      await gate.promise;
      return real(list, loaded, opts);
    });
    recordPrint();
    const flushing = state().flush();
    state().apply(titled("Typed while the print was being kept"));
    gate.resolve(undefined);
    await flushing;
    await state().flush();

    expect(state().notice).toEqual({ kind: "other-tab" });
    expect(state().list?.title).toBe("Typed while the print was being kept");
    const kept = await loadedBy(otherTabOn(backend), PLAN_A);
    expect([kept.list.title, kept.list.guests, kept.list.paperVersion]).toEqual(["Typed while the print was being kept", [guest(1)], 1]);
  });

  it("a print whose save was not kept still gives way at the next try", async () => {
    const { store } = device();
    const save = vi.spyOn(store, "save").mockResolvedValueOnce({ kind: "not-kept" });
    await state().open(PLAN_A, store, clock());
    recordPrint();
    await state().flush();
    expect(state().kept).toBe(false);
    await state().flush();
    expect(save.mock.calls.map((call) => call[2])).toEqual([{ yieldToOther: true }, { yieldToOther: true }]);
    expect(state().kept).toBe(true);
  });

  it("a session left with only a print waiting gives way as well, and records the print on their list", async () => {
    const { backend, store } = await changedElsewhereUnseen();
    recordPrint();
    await state().open(PLAN_B, store, clock());
    await state().flush();

    expect(state().planId).toBe(PLAN_B);
    expect(state().notice).toBeNull();
    const kept = await loadedBy(otherTabOn(backend), PLAN_A);
    expect([kept.list.title, kept.list.guests, kept.list.paperVersion, kept.list.changedSincePrint]).toEqual(["Theirs", [guest(1), guest(2)], 1, true]);
  });

  // The record of the print on their list gives way too, until it lands: three tabs on one device.

  /** A third tab opens what is kept and saves a change to it. */
  async function thirdTabSaves(backend: CacheBackend): Promise<string> {
    const third = otherTabOn(backend);
    const held = await loadedBy(third, PLAN_A);
    const answer = await third.save(
      { ...held.list, title: "Third", guests: [guest(1), guest(2), guest(3)], updatedAt: "2026-11-14T09:30:00.000Z" },
      held.stamp,
    );
    return answer.kind;
  }

  it("a third tab's copy, stored before the print's record is saved on the second tab's list, is taken up in turn with the print recorded on it", async () => {
    // This page holds "Older"; a second tab has saved "Theirs", unseen here.
    const { backend, store } = await changedElsewhereUnseen();
    const real = store.save.bind(store);
    const thirdSaved: string[] = [];
    let saves = 0;
    // The third tab saves just before this page's second save: the record of the print on the second tab's list.
    const save = vi.spyOn(store, "save").mockImplementation(async (list, loaded, opts) => {
      saves += 1;
      if (saves === 2) thirdSaved.push(await thirdTabSaves(backend));
      return real(list, loaded, opts);
    });

    recordPrint();
    await state().flush();

    expect(thirdSaved).toEqual(["saved"]);
    // The device holds the third tab's content, with the print recorded on it as made from an older copy.
    const kept = await loadedBy(otherTabOn(backend), PLAN_A);
    expect([kept.list.title, kept.list.guests]).toEqual(["Third", [guest(1), guest(2), guest(3)]]);
    expect([kept.list.paperVersion, kept.list.printedAt, kept.list.changedSincePrint]).toEqual([1, PRINTED_AT, true]);
    // The page shows that list, and still says the printout was made from an older copy.
    expect(state().list?.title).toBe("Third");
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
    expect(state().takeUps).toBe(2);
    expect(state().kept).toBe(true);
    expect(state().changeWaiting()).toBe(false);
    // The print, and its record on each list taken up, all asked to give way.
    expect(save.mock.calls.map((call) => call[2])).toEqual([{ yieldToOther: true }, { yieldToOther: true }, { yieldToOther: true }]);
  });

  it("an ordinary change made here while the print's record is being saved still makes the next save an ordinary one", async () => {
    const { backend, store } = await changedElsewhereUnseen();
    const real = store.save.bind(store);
    const reached = deferred<undefined>();
    const gate = deferred<undefined>();
    let saves = 0;
    // The second save, the record on their list, is held on its way to the device.
    const save = vi.spyOn(store, "save").mockImplementation(async (list, loaded, opts) => {
      saves += 1;
      if (saves === 2) {
        reached.resolve(undefined);
        await gate.promise;
      }
      return real(list, loaded, opts);
    });

    recordPrint();
    const flushing = state().flush();
    await reached.promise;
    state().apply(titled("Typed while the record was being kept"));
    gate.resolve(undefined);
    await flushing;
    await state().flush();

    expect(save.mock.calls.map((call) => call[2])).toEqual([{ yieldToOther: true }, { yieldToOther: true }, { yieldToOther: false }]);
    const kept = await loadedBy(otherTabOn(backend), PLAN_A);
    // Their guests, this tab's change on top, and the print recorded on it.
    expect([kept.list.title, kept.list.guests, kept.list.paperVersion]).toEqual(["Typed while the record was being kept", [guest(1), guest(2)], 1]);
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
  });

  it("the word that a printout was made from an older copy is never replaced by the word that this tab's version was kept", async () => {
    const { backend } = await changedElsewhereUnseen();
    recordPrint();
    await state().flush();
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });

    // Another tab saves again, unseen here; an ordinary change here is then kept over its copy.
    const other = otherTabOn(backend);
    const held = await loadedBy(other, PLAN_A);
    expect((await other.save({ ...held.list, title: "Theirs again", updatedAt: "2026-11-14T11:00:00.000Z" }, held.stamp)).kind).toBe("saved");
    state().apply(titled("Ours"));
    await state().flush();

    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Ours");
    // The planner is still told to print again: that word is not put away for the other.
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
  });
});

describe("guest list page state: tabs are told apart by the copy loaded, never by the clock", () => {
  const SAME_MOMENT = "2026-11-13T10:00:05.000Z";

  /** This tab opens and saves once at SAME_MOMENT; another tab then saves a change carrying that same millisecond. */
  async function bothSaveInOneMillisecond(): Promise<{ readonly backend: CacheBackend; readonly store: GuestListStore }> {
    const { backend, store } = device();
    await state().open(PLAN_A, store, () => SAME_MOMENT);
    state().apply(titled("Ours"));
    await state().flush();
    expect(state().list?.updatedAt).toBe(SAME_MOMENT);

    const other = otherTabOn(backend);
    const theirs = await loadedBy(other, PLAN_A);
    expect(theirs.stamp).toEqual({ revision: 1, updatedAt: SAME_MOMENT });
    const answer = await other.save({ ...theirs.list, title: "Theirs", guests: [guest(1)], updatedAt: SAME_MOMENT }, theirs.stamp);
    expect(answer).toEqual({ kind: "saved", stamp: { revision: 2, updatedAt: SAME_MOMENT } });
    return { backend, store };
  }

  it("takes up another tab's save that carries the same millisecond as this tab's last save", async () => {
    await bothSaveInOneMillisecond();
    await state().refresh();
    expect(state().list?.title).toBe("Theirs");
    expect(state().list?.guests).toEqual([guest(1)]);
    expect(state().canUndo).toBe(false);
    expect(state().takeUps).toBe(1);
    // Read again: the copy stored is now the one loaded, so nothing more is taken.
    await state().refresh();
    expect(state().takeUps).toBe(1);
  });

  it("with the same millisecond and a change here first, the save says it went over another tab's copy", async () => {
    const { backend } = await bothSaveInOneMillisecond();
    state().apply(titled("Ours again"));
    await state().flush();
    expect(state().notice).toEqual({ kind: "other-tab" });
    expect(state().kept).toBe(true);
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Ours again");
  });

  it("a clock that steps back five minutes between this tab's two saves does not hide the later save from another tab", async () => {
    const { backend, store } = device();
    // The empty list, the first change, then the clock steps back five minutes before the second.
    await state().open(PLAN_A, store, clockOf(["2026-11-13T10:00:00.000Z", "2026-11-13T10:00:10.000Z", "2026-11-13T09:55:10.000Z"]));
    state().apply(titled("First"));
    await state().flush();
    const other = otherTabOn(backend);
    const seen = await loadedBy(other, PLAN_A);
    expect(seen.stamp).toEqual({ revision: 1, updatedAt: "2026-11-13T10:00:10.000Z" });

    state().apply(titled("Second"));
    await state().flush();
    expect(state().list?.updatedAt).toBe("2026-11-13T09:55:10.000Z");

    // Reading again, the other tab finds a copy that is not the one it loaded, though it is stamped earlier.
    const later = await loadedBy(other, PLAN_A);
    expect(later.stamp).toEqual({ revision: 2, updatedAt: "2026-11-13T09:55:10.000Z" });
    expect(later.list.title).toBe("Second");
    // Saving from the copy it loaded, it is told it went over another's.
    const answer = await other.save({ ...seen.list, title: "Theirs", updatedAt: "2026-11-13T09:55:20.000Z" }, seen.stamp);
    expect(answer.kind).toBe("saved-over-other");
  });

  /** Another tab saves, this tab opens, then the other tab's clock steps back five minutes and it saves again. */
  async function otherTabSavesAfterItsClockStepsBack(): Promise<{ readonly backend: CacheBackend }> {
    const { backend, store } = device();
    const other = otherTabOn(backend);
    const first = await other.save({ ...emptyGuestList(PLAN_A, "2026-11-13T10:00:00.000Z"), title: "First" }, null);
    if (first.kind !== "saved") throw new Error("the first save was not kept");
    await state().open(PLAN_A, store, clock());
    expect(state().list?.title).toBe("First");

    const second = await other.save(
      { ...emptyGuestList(PLAN_A, "2026-11-13T09:55:01.000Z"), title: "Second", guests: [guest(2)] },
      first.stamp,
    );
    expect(second).toEqual({ kind: "saved", stamp: { revision: 2, updatedAt: "2026-11-13T09:55:01.000Z" } });
    return { backend };
  }

  it("takes up another tab's later save though it is stamped five minutes before the copy loaded here", async () => {
    await otherTabSavesAfterItsClockStepsBack();
    await state().refresh();
    expect(state().list?.title).toBe("Second");
    expect(state().list?.guests).toEqual([guest(2)]);
    expect(state().takeUps).toBe(1);
  });

  it("says its save went over another tab's later save though that one is stamped before the copy loaded here", async () => {
    const { backend } = await otherTabSavesAfterItsClockStepsBack();
    state().apply(titled("Ours"));
    await state().flush();
    expect(state().notice).toEqual({ kind: "other-tab" });
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Ours");
  });

  it("opens a list kept without a revision, and its first save here stores revision 1 quietly", async () => {
    const { backend, store } = device();
    const { revision, ...keptBefore } = { ...emptyGuestList(PLAN_A, START), title: "Kept before", guests: [guest(1)] };
    expect(revision).toBe(0);
    await withBackend<unknown>(backend).put(PLAN_A, keptBefore);

    await state().open(PLAN_A, store, clock());
    expect(state().phase).toBe("ready");
    expect(state().list?.title).toBe("Kept before");
    expect(state().list?.guests).toEqual([guest(1)]);
    state().apply(titled("Changed"));
    await state().flush();

    expect(state().notice).toBeNull();
    expect(state().kept).toBe(true);
    const kept = await loadedBy(otherTabOn(backend), PLAN_A);
    expect(kept.stamp.revision).toBe(1);
    expect(kept.list.title).toBe("Changed");
  });
});

describe("guest list page state: nothing rejects and no name escapes", () => {
  it("resolves every action when every store call rejects, and logs nothing", async () => {
    const reject = (): Promise<never> => Promise.reject(new Error(`refused ${CANARY}`));
    const save = (_list: GuestList, _loaded: Stamp | null): Promise<Saved> => reject();
    const store: GuestListStore = {
      open: reject,
      save,
      erase: reject,
      eraseUnreadable: reject,
      sweep: reject,
      adoptView: () => { throw new Error(`refused ${CANARY}`); },
      forgetPortraits: reject,
    };
    const logs = [
      vi.spyOn(console, "log"),
      vi.spyOn(console, "warn"),
      vi.spyOn(console, "error"),
      vi.spyOn(console, "info"),
      vi.spyOn(console, "debug"),
    ];

    await expect(state().open(PLAN_A, store, clock())).resolves.toBeUndefined();
    expect(state().phase).toBe("ready");
    expect(state().kept).toBe(false);
    state().apply((list) => ({ ...list, guests: [{ ...guest(1), name: CANARY }] }));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    // It answers, and what it answers holds nothing of the list: no tab was busy.
    await expect(state().flush()).resolves.toEqual({ busy: false });
    expect(state().kept).toBe(false);
    await expect(state().refresh()).resolves.toBe(false);
    await expect(state().compareWithKept()).resolves.toBe("not-seen");
    // This session never read the device (its read was refused), so only the page is cleared.
    await expect(state().eraseList()).resolves.toBe(true);

    for (const log of logs) expect(log).not.toHaveBeenCalled();
  });
});

// ---------------------------------------------------------------------------
// Found by a second, independent read of the two-tab code before it was pushed.
// ---------------------------------------------------------------------------

describe("guest list page state: what a second read of the two-tab code found", () => {
  it("a save that goes over another tab's printed copy keeps that print's number, on the device and on the page", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, guests: [guest(1)], paperVersion: 3, changedSincePrint: true }));
    await state().flush();
    // The other tab prints that copy as version 4, and saves.
    const other = otherTabOn(backend);
    const theirs = await loadedBy(other, PLAN_A);
    const printed = markPrinted(theirs.list, "2026-11-14T09:00:00.000Z");
    expect(printed.paperVersion).toBe(4);
    expect((await other.save({ ...printed, updatedAt: "2026-11-14T09:00:00.000Z" }, theirs.stamp)).kind).toBe("saved");

    // This tab has not seen that. Its change goes over their copy, and says so.
    state().apply(titled("Changed here"));
    await state().flush();
    expect(state().notice).toEqual({ kind: "other-tab" });
    const kept = await reopened(backend, PLAN_A);
    if (kept.kind !== "ready") throw new Error("nothing is kept");
    expect([kept.list.title, kept.list.paperVersion, kept.list.printedAt, kept.list.changedSincePrint])
      .toEqual(["Changed here", 4, "2026-11-14T09:00:00.000Z", true]);
    // The page has the number too: its next print is 5, and no later sheet is given 4.
    const onPage = state().list;
    if (onPage === null) throw new Error("no list on the page");
    expect([onPage.paperVersion, onPage.printedAt, onPage.changedSincePrint]).toEqual([4, "2026-11-14T09:00:00.000Z", true]);
    expect(markPrinted(onPage, "2026-11-15T09:00:00.000Z").paperVersion).toBe(5);
    // The page's list is the copy kept: nothing more is waiting.
    expect(state().changeWaiting()).toBe(false);
  });

  it("a take-up puts away what the page was saying about the copy before", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();
    // Another tab deletes the list: this page takes an empty one and says it is no longer kept.
    await otherTabOn(backend).erase(PLAN_A);
    await state().refresh();
    expect(state().notice).toEqual({ kind: "removed-elsewhere" });
    // Then another tab stores a list again. Taking it up, the page no longer says the list is not kept.
    const again = { ...emptyGuestList(PLAN_A, "2026-11-14T09:00:00.000Z"), guests: [guest(7)] };
    expect((await otherTabOn(backend).save(again, null)).kind).toBe("saved");
    await state().refresh();
    expect(state().list?.guests).toEqual([guest(7)]);
    expect(state().notice).toBeNull();
  });

  it("a take-up keeps the word that a printout was made from an older copy, which is still true", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();
    const other = otherTabOn(backend);
    const first = await loadedBy(other, PLAN_A);
    expect((await other.save({ ...first.list, title: "Theirs", updatedAt: "2026-11-14T09:00:00.000Z" }, first.stamp)).kind).toBe("saved");
    // A print here gives way to their list.
    state().apply((list) => markPrinted(list, "2026-11-14T10:00:00.000Z"), {
      undo: false,
      ifOtherCopy: (theirs) => printedFromOlderCopy(theirs, 1, "2026-11-14T10:00:00.000Z"),
    });
    await state().flush();
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
    // They change it again. This page takes that up too, and the printout is still of an older copy.
    const second = await loadedBy(other, PLAN_A);
    expect((await other.save({ ...second.list, title: "Theirs again", updatedAt: "2026-11-14T11:00:00.000Z" }, second.stamp)).kind).toBe("saved");
    await state().refresh();
    expect(state().list?.title).toBe("Theirs again");
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
  });

  it("starting again over a value that could not be read takes up a list another tab has stored since, and erases nothing", async () => {
    const { backend, store } = device();
    await backend.put(PLAN_A, { storedAt: START, value: { junk: true } });
    await state().open(PLAN_A, store, clock());
    expect(state().phase).toBe("unreadable");
    // Another tab starts a new list there, over the value that could not be read, and saves it.
    const theirs = { ...emptyGuestList(PLAN_A, "2026-11-14T09:00:00.000Z"), guests: [guest(7)] };
    expect((await otherTabOn(backend).save(theirs, null)).kind).toBe("saved-over-other");

    await state().startAgain();
    expect(state().phase).toBe("ready");
    expect(state().list?.guests).toEqual([guest(7)]);
    const kept = await reopened(backend, PLAN_A);
    expect(kept.kind === "ready" ? kept.list.guests : null).toEqual([guest(7)]);
    // A change here is then an ordinary save over the copy this page holds.
    state().apply(titled("Kept"));
    await state().flush();
    expect(state().notice).toBeNull();
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Kept");
  });

  it("a change still waiting when the page goes to another plan is kept over another tab's copy, and the plan says so when it is next opened", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();
    // Another tab saves a change this page does not see.
    const other = otherTabOn(backend);
    const theirs = await loadedBy(other, PLAN_A);
    expect((await other.save({ ...theirs.list, guests: [guest(1), guest(7)], updatedAt: "2026-11-14T09:00:00.000Z" }, theirs.stamp)).kind).toBe("saved");
    // A change here, and within the autosave's wait the page opens another plan.
    state().apply(titled("Changed here"));
    await state().open(PLAN_B, store, clock());
    expect(state().notice).toBeNull();
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Changed here");

    // Back on the first plan, the page says its version was kept over the other tab's.
    await state().open(PLAN_A, store, clock());
    expect(state().list?.title).toBe("Changed here");
    expect(state().notice).toEqual({ kind: "other-tab" });
    // It is said once.
    await state().open(PLAN_B, store, clock());
    await state().open(PLAN_A, store, clock());
    expect(state().notice).toBeNull();
  });
});

describe("guest list page state: another tab is busy with the list", () => {
  it("writes nothing, says so, keeps the change on the page and saves it again shortly", async () => {
    const { backend, store } = device();
    let busy = false;
    // The device store's answer when another tab holds the list's lock past the bound.
    const waits: GuestListStore = {
      ...store,
      save: (list, loaded, opts) => (busy ? Promise.resolve({ kind: "busy" }) : store.save(list, loaded, opts)),
    };
    await state().open(PLAN_A, waits, clock());
    // The save is tried again only while a kit page is there.
    state().pageHere();
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();

    busy = true;
    state().apply(titled("Waiting"));
    await state().flush();
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    expect(state().list?.title).toBe("Waiting");
    expect(state().changeWaiting()).toBe(true);
    expect(storedTitle(await reopened(backend, PLAN_A))).not.toBe("Waiting");

    // The other tab finishes: the change is saved without another keystroke, and the words go.
    busy = false;
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    await state().flush();
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Waiting");
    expect(state().notice).toBeNull();
    expect(state().changeWaiting()).toBe(false);
  });

  it("stops trying again when the page goes: nothing stays scheduled, the change waits on the page, and is kept once a page is back", async () => {
    const { backend, store } = device();
    let busy = false;
    let saves = 0;
    const waits: GuestListStore = {
      ...store,
      save: (list, loaded, opts) => {
        saves += 1;
        return busy ? Promise.resolve({ kind: "busy" }) : store.save(list, loaded, opts);
      },
    };
    await state().open(PLAN_A, waits, clock());
    state().pageHere();
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();

    busy = true;
    state().apply(titled("Waiting"));
    await state().flush();
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    // With the page there, the save is to be tried again shortly.
    expect(vi.getTimerCount()).toBe(1);

    // The page goes. Its one attempt meets the busy tab too, and nothing is left scheduled.
    state().pageGone();
    await state().flush();
    expect(vi.getTimerCount()).toBe(0);
    expect(state().list?.title).toBe("Waiting");
    expect(state().changeWaiting()).toBe(true);
    const tried = saves;
    await vi.advanceTimersByTimeAsync(5 * AUTOSAVE_MS);
    expect(saves).toBe(tried);
    expect(vi.getTimerCount()).toBe(0);
    expect(storedTitle(await reopened(backend, PLAN_A))).not.toBe("Waiting");

    // The other tab finishes, and a page is there again: the change is kept shortly, and the words go.
    busy = false;
    state().pageHere();
    expect(vi.getTimerCount()).toBe(1);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 1);
    expect(saves).toBe(tried);
    await vi.advanceTimersByTimeAsync(1);
    expect(saves).toBe(tried + 1);
    await state().flush();
    expect(saves).toBe(tried + 1);
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Waiting");
    expect(state().notice).toBeNull();
    expect(state().changeWaiting()).toBe(false);
  });

  it("keeps an ordinary change made a moment before the page goes, at once, and leaves nothing scheduled", async () => {
    const { backend, store } = device();
    const save = vi.spyOn(store, "save");
    await state().open(PLAN_A, store, clock());
    state().pageHere();
    state().apply(titled("Kept as the page went"));
    expect(vi.getTimerCount()).toBe(1);

    // Within the autosave's wait, the page goes: the save is asked for at once, and the wait is cleared.
    state().pageGone();
    expect(save).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
    await state().flush();
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Kept as the page went");
    expect(save).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("drops a change another tab was busy over when the page goes to another plan, schedules nothing, and says so once when the plan is next opened", async () => {
    const { backend, store } = device();
    let busy = false;
    const waits: GuestListStore = {
      ...store,
      save: (list, loaded, opts) => (busy ? Promise.resolve({ kind: "busy" }) : store.save(list, loaded, opts)),
    };
    await state().open(PLAN_A, waits, clock());
    state().pageHere();
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();

    busy = true;
    state().apply(titled("Waiting"));
    await state().flush();
    expect(state().notice).toEqual({ kind: "other-tab-busy" });

    // The page goes to another plan while the other tab is still at work: the change is not kept, and nothing is tried again.
    await state().open(PLAN_B, waits, clock());
    expect(vi.getTimerCount()).toBe(0);
    expect(state().planId).toBe(PLAN_B);
    expect(state().notice).toBeNull();
    expect(state().changeWaiting()).toBe(false);
    await vi.advanceTimersByTimeAsync(5 * AUTOSAVE_MS);
    const kept = await reopened(backend, PLAN_A);
    if (kept.kind !== "ready") throw new Error("nothing is kept");
    expect(kept.list.title).not.toBe("Waiting");
    expect(kept.list.guests).toEqual([guest(1)]);

    // Back on the first plan, the page says its last change was not kept. It is said once.
    busy = false;
    await state().open(PLAN_A, waits, clock());
    expect(state().list?.title).not.toBe("Waiting");
    expect(state().notice).toEqual({ kind: "last-change-not-kept" });
    await state().open(PLAN_B, waits, clock());
    await state().open(PLAN_A, waits, clock());
    expect(state().notice).toBeNull();
  });

  it("says the last change was not kept on opening a plan whose first change was dropped so, with nothing stored", async () => {
    const { backend, store } = device();
    const waits: GuestListStore = { ...store, save: () => Promise.resolve({ kind: "busy" }) };
    await state().open(PLAN_A, waits, clock());
    state().pageHere();
    state().apply(titled("Never kept"));
    await state().flush();
    expect(state().notice).toEqual({ kind: "other-tab-busy" });

    await state().open(PLAN_B, waits, clock());
    expect(vi.getTimerCount()).toBe(0);
    expect(await reopened(backend, PLAN_A)).toEqual({ kind: "new" });
    await state().open(PLAN_A, store, clock());
    expect(state().list?.title).toBe("");
    expect(state().notice).toEqual({ kind: "last-change-not-kept" });
  });
});

// ---------------------------------------------------------------------------
// A change that waits on a busy tab is not tried again once the kit's pages
// have gone, so the tab must not be closed over it without a word. While
// anything waits, the page state itself asks the browser to confirm leaving,
// whatever page of the app is showing. It asks; it does not try again.
// ---------------------------------------------------------------------------

describe("guest list page state: the browser is asked before the tab goes while a change waits, whatever page is showing", () => {
  /** The browser's question on closing or reloading the tab: whether it was asked to confirm. */
  function asked(): boolean {
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    return leaving.defaultPrevented;
  }

  /**
   * A device on which another tab holds the list's lock past the bound: every
   * save answers busy until that tab has finished. A save made after
   * `waitFor(gate)` waits for the gate first, as a save waits for the lock.
   */
  function busyDevice(store: GuestListStore): {
    readonly waits: GuestListStore;
    readonly tries: () => number;
    readonly finish: () => void;
    readonly waitFor: (gate: Promise<undefined>) => void;
  } {
    let busy = true;
    let tries = 0;
    let lock: Promise<undefined> | null = null;
    const waits: GuestListStore = {
      ...store,
      save: async (list, loaded, opts) => {
        tries += 1;
        const waiting = lock;
        lock = null;
        if (waiting !== null) await waiting;
        return busy ? { kind: "busy" } : store.save(list, loaded, opts);
      },
    };
    return { waits, tries: () => tries, finish: () => { busy = false; }, waitFor: (gate) => { lock = gate; } };
  }

  it("leaving within the autosave's wait: asked while the one try runs and after its busy answer, nothing tried again, and not asked once a page is back and the save lands", async () => {
    const { backend, store } = device();
    const lockWait = aLockWait();
    const { waits, tries, finish, waitFor } = busyDevice(store);
    await state().open(PLAN_A, waits, clock());
    state().pageHere();
    expect(asked()).toBe(false);

    // A change, and the planner goes to another page of the app before the autosave's 600 ms are out.
    waitFor(lockWait.promise);
    state().apply(titled("Typed a moment before leaving"));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS - 1);
    expect(tries()).toBe(0);
    state().pageGone();
    // The one try is made as the page goes, and waits for the lock.
    expect(tries()).toBe(1);
    expect(asked()).toBe(true);

    // The bound runs out and the try is answered busy: the change still waits, in this tab's memory only.
    lockWait.resolve(undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    expect(asked()).toBe(true);
    // Nothing tries again, however long; the browser is still asked.
    await vi.advanceTimersByTimeAsync(10 * AUTOSAVE_MS);
    expect(tries()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(asked()).toBe(true);

    // A kit page is back and the other tab has finished: the save lands, and the browser is no longer asked.
    finish();
    state().pageHere();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(tries()).toBe(2);
    await state().flush();
    expect(tries()).toBe(2);
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Typed a moment before leaving");
    expect(state().changeWaiting()).toBe(false);
    expect(asked()).toBe(false);
  });

  it("leaving while the save waits for the lock: asked then and after its busy answer, and nothing is tried again", async () => {
    const { store } = device();
    const lockWait = aLockWait();
    const { waits, tries, waitFor } = busyDevice(store);
    await state().open(PLAN_A, waits, clock());
    state().pageHere();

    // The autosave's save is waiting for the lock when the planner goes to another page of the app.
    waitFor(lockWait.promise);
    state().apply(titled("Being kept as the page goes"));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(tries()).toBe(1);
    state().pageGone();
    expect(tries()).toBe(1);
    expect(asked()).toBe(true);

    // The bound runs out after the page has gone: nobody is there to be told, and the change still waits.
    lockWait.resolve(undefined);
    await vi.advanceTimersByTimeAsync(0);
    expect(state().changeWaiting()).toBe(true);
    expect(asked()).toBe(true);
    await vi.advanceTimersByTimeAsync(10 * AUTOSAVE_MS);
    expect(tries()).toBe(1);
    expect(vi.getTimerCount()).toBe(0);
    expect(asked()).toBe(true);
  });

  it("leaving after the busy answer: the page had said so, the one try as it goes is answered busy too, and the browser is asked from then on", async () => {
    const { store } = device();
    const { waits, tries } = busyDevice(store);
    await state().open(PLAN_A, waits, clock());
    state().pageHere();

    state().apply(titled("Waiting"));
    expect(await state().flush()).toEqual({ busy: true });
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    expect(tries()).toBe(1);
    expect(asked()).toBe(true);

    // The planner goes to another page of the app: one try as the page goes, and no more.
    state().pageGone();
    expect(tries()).toBe(2);
    await vi.advanceTimersByTimeAsync(0);
    expect(asked()).toBe(true);
    await vi.advanceTimersByTimeAsync(10 * AUTOSAVE_MS);
    expect(tries()).toBe(2);
    expect(vi.getTimerCount()).toBe(0);
    expect(state().changeWaiting()).toBe(true);
    expect(asked()).toBe(true);
  });

  it("asks while a repair made on opening is on its way to the device, though the planner has changed nothing", async () => {
    const { backend, store } = device();
    const table = { id: uuid(1), number: 1, name: "", seats: 2 };
    // A guest is kept at a table that is not on the list: opening puts that guest back to seat, and keeps the repair at once.
    await withBackend<unknown>(backend).put(PLAN_A, {
      ...emptyGuestList(PLAN_A, START),
      tables: [table],
      guests: [guest(1, table.id, 1), guest(2, uuid(99), 1)],
    });
    const lockWait = aLockWait();
    const real = store.save.bind(store);
    const save = vi.spyOn(store, "save").mockImplementationOnce(async (list, loaded, opts) => {
      await lockWait.promise;
      return real(list, loaded, opts);
    });
    expect(asked()).toBe(false);

    await state().open(PLAN_A, store, clock());
    expect(state().notice).toEqual({ kind: "repaired", unseated: 1 });
    expect(save).toHaveBeenCalledTimes(1);
    expect(state().changeWaiting()).toBe(true);
    expect(asked()).toBe(true);

    lockWait.resolve(undefined);
    await state().flush();
    expect(state().changeWaiting()).toBe(false);
    expect(asked()).toBe(false);
    const kept = await reopened(backend, PLAN_A);
    expect(kept.kind === "ready" ? kept.repaired : -1).toBe(0);
  });

  // A delete asked for in this tab waits for the lock like a save. Closed during that wait, the tab
  // would leave on the device the very names the planner asked to remove, so the browser is asked.

  /**
   * A device whose delete waits, as for the lock another tab holds, until it is
   * let go. With `refuses`, the delete then removes nothing.
   */
  function slowDelete(store: GuestListStore, refuses = false): { readonly waits: GuestListStore; readonly letGo: () => void } {
    const lock = aLockWait();
    const waits: GuestListStore = {
      ...store,
      erase: async (planId) => {
        await lock.promise;
        if (!refuses) await store.erase(planId);
      },
    };
    return { waits, letGo: () => { lock.resolve(undefined); } };
  }

  /** Answers how many listeners for the browser's question are on the window, counted from now. */
  function leaveListeners(): () => number {
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    const forLeaving = (calls: readonly (readonly unknown[])[]): number => calls.filter((call) => call[0] === "beforeunload").length;
    return () => forLeaving(added.mock.calls) - forLeaving(removed.mock.calls);
  }

  /** A list of one guest, kept on the device for a plan. */
  async function keptList(store: GuestListStore, planId: string): Promise<void> {
    expect((await store.save({ ...emptyGuestList(planId, START), guests: [guest(1)] }, null)).kind).toBe("saved");
  }

  it("asks while a delete asked for here is still going, through one listener, and no longer once it has ended: refused, or done", async () => {
    const { backend, store } = device();
    await keptList(store, PLAN_A);
    const listeners = leaveListeners();
    // First a delete the device then refuses; then one that takes.
    for (const refuses of [true, false]) {
      const { waits, letGo } = slowDelete(store, refuses);
      await state().open(PLAN_A, waits, clock());
      expect(asked()).toBe(false);
      expect(listeners()).toBe(0);

      // The planner confirms the delete, and it waits for the lock another tab holds.
      const deleting = state().eraseList();
      await vi.advanceTimersByTimeAsync(0);
      expect(asked()).toBe(true);
      expect(state().changeWaiting()).toBe(true);
      expect(listeners()).toBe(1);
      expect((await reopened(backend, PLAN_A)).kind).toBe("ready");

      letGo();
      expect(await deleting).toBe(!refuses);
      expect(asked()).toBe(false);
      expect(state().changeWaiting()).toBe(false);
      expect(listeners()).toBe(0);
      expect(state().notice).toEqual(refuses ? { kind: "not-deleted" } : null);
      expect((await reopened(backend, PLAN_A)).kind).toBe(refuses ? "ready" : "new");
    }
  });

  it("still asks when another plan's list is opened while the delete is going, until the delete ends", async () => {
    const { backend, store } = device();
    await keptList(store, PLAN_A);
    const listeners = leaveListeners();
    const { waits, letGo } = slowDelete(store);
    await state().open(PLAN_A, waits, clock());
    const deleting = state().eraseList();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked()).toBe(true);

    // The planner opens another plan's list while the delete still waits for the lock.
    await state().open(PLAN_B, store, clock());
    expect(state().planId).toBe(PLAN_B);
    expect(asked()).toBe(true);
    expect(state().changeWaiting()).toBe(true);
    expect(listeners()).toBe(1);
    expect((await reopened(backend, PLAN_A)).kind).toBe("ready");

    letGo();
    expect(await deleting).toBe(true);
    expect(asked()).toBe(false);
    expect(state().changeWaiting()).toBe(false);
    expect(listeners()).toBe(0);
    expect((await reopened(backend, PLAN_A)).kind).toBe("new");
    // The other plan's page is as it was.
    expect([state().planId, state().phase, state().notice]).toEqual([PLAN_B, "ready", null]);
  });

  it("does not ask after a reset with a delete still going, and the delete ending afterwards changes nothing", async () => {
    const { store } = device();
    await keptList(store, PLAN_A);
    const listeners = leaveListeners();
    const { waits, letGo } = slowDelete(store);
    await state().open(PLAN_A, waits, clock());
    const deleting = state().eraseList();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked()).toBe(true);
    expect(listeners()).toBe(1);

    state().reset();
    expect(asked()).toBe(false);
    expect(state().changeWaiting()).toBe(false);
    expect(listeners()).toBe(0);

    letGo();
    await deleting;
    expect(asked()).toBe(false);
    expect(state().changeWaiting()).toBe(false);
    expect(listeners()).toBe(0);
    expect([state().planId, state().phase, state().list, state().notice]).toEqual([null, "opening", null, null]);
  });

  it("asks while Start a new list is removing a value that cannot be read, and no longer once that has ended", async () => {
    const { backend, store } = device();
    // What is kept for this plan cannot be read as a list. It may hold names all the same.
    await backend.put(PLAN_A, { storedAt: START, value: { junk: true } });
    const listeners = leaveListeners();
    const lock = aLockWait();
    // The removal waits, as for the lock another tab holds, until it is let go.
    const waits: GuestListStore = {
      ...store,
      eraseUnreadable: async (planId) => {
        await lock.promise;
        await store.eraseUnreadable(planId);
      },
    };
    await state().open(PLAN_A, waits, clock());
    expect(state().phase).toBe("unreadable");
    expect(asked()).toBe(false);
    expect(listeners()).toBe(0);

    // The planner starts a new list, and the removal waits. Closed now, the tab would leave that value on the device.
    const starting = state().startAgain();
    await vi.advanceTimersByTimeAsync(0);
    expect(asked()).toBe(true);
    expect(state().changeWaiting()).toBe(true);
    expect(listeners()).toBe(1);
    expect(await backend.get(PLAN_A)).not.toBeNull();

    lock.resolve(undefined);
    await starting;
    expect(asked()).toBe(false);
    expect(state().changeWaiting()).toBe(false);
    expect(listeners()).toBe(0);
    expect(state().phase).toBe("ready");
    expect(await backend.get(PLAN_A)).toBeNull();
  });

  // On a device that is not keeping the list, the page says to download it before leaving. Once
  // the planner has, the file stands in for the list (its names, parties, table numbers and seats),
  // and the browser's question over that same list would be a dead end: it is not asked again until
  // the list changes.

  /** A print's record, as the paper page makes one: it gives way to another tab's copy, and changes nothing a downloaded file holds. */
  function recordsAPrint(at: string): void {
    let printed = 0;
    state().apply(
      (list) => {
        const next = markPrinted(list, at);
        printed = next.paperVersion;
        return next;
      },
      { undo: false, ifOtherCopy: (theirs) => printedFromOlderCopy(theirs, printed, at) },
    );
  }

  it("on a device that is not keeping the list, does not ask over a list the planner has downloaded, until the list changes; a print's record is not such a change", async () => {
    const { store } = device();
    const listeners = leaveListeners();
    // The device refuses every save: the list is in this tab's memory only.
    const waits: GuestListStore = { ...store, save: () => Promise.resolve({ kind: "not-kept" }) };
    await state().open(PLAN_A, waits, clock());

    // A change, which the device refuses to keep: the browser is asked.
    state().apply(titled("Dinner"));
    expect(await state().flush()).toEqual({ busy: false });
    expect(state().kept).toBe(false);
    expect(asked()).toBe(true);
    expect(listeners()).toBe(1);

    // The planner downloads the list, as the page asks: the file holds it, and the browser is not asked.
    state().listDownloaded();
    expect(asked()).toBe(false);
    expect(listeners()).toBe(0);
    // The change still waits, as far as the page state goes.
    expect(state().changeWaiting()).toBe(true);

    // A print's record changes nothing the file holds: still not asked, before its save is tried and after.
    recordsAPrint("2026-11-14T10:00:00.000Z");
    expect(asked()).toBe(false);
    expect(await state().flush()).toEqual({ busy: false });
    expect(asked()).toBe(false);
    expect(listeners()).toBe(0);
    expect(state().changeWaiting()).toBe(true);

    // The planner changes the list: the file no longer holds it, and the browser is asked again.
    state().apply(titled("Supper"));
    expect(asked()).toBe(true);
    expect(listeners()).toBe(1);
    expect(await state().flush()).toEqual({ busy: false });
    expect(asked()).toBe(true);
  });

  it("on a device that is keeping the list, a download changes nothing: a change waiting on a busy tab is still asked about", async () => {
    const { store } = device();
    const listeners = leaveListeners();
    const { waits } = busyDevice(store);
    await state().open(PLAN_A, waits, clock());
    state().apply(titled("Waiting"));
    expect(await state().flush()).toEqual({ busy: true });
    expect(state().kept).toBe(true);
    expect(asked()).toBe(true);

    state().listDownloaded();
    expect(asked()).toBe(true);
    expect(listeners()).toBe(1);
    expect(state().changeWaiting()).toBe(true);
  });

  it("asks again, after a download, once the device is keeping the list: a print's record that then waits on a busy tab is asked about", async () => {
    const { backend, store } = device();
    let answer: "not-kept" | "busy" | "as-kept" = "not-kept";
    const waits: GuestListStore = {
      ...store,
      save: (list, loaded, opts) => (answer === "as-kept" ? store.save(list, loaded, opts) : Promise.resolve({ kind: answer })),
    };
    await state().open(PLAN_A, waits, clock());
    state().apply(titled("Dinner"));
    await state().flush();
    expect(state().kept).toBe(false);
    state().listDownloaded();
    expect(asked()).toBe(false);

    // The device keeps the list after all: the next save lands.
    answer = "as-kept";
    recordsAPrint("2026-11-14T10:00:00.000Z");
    expect(await state().flush()).toEqual({ busy: false });
    expect(state().kept).toBe(true);
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Dinner");
    expect(asked()).toBe(false);

    // Another tab is then busy as a print is recorded: that record waits, and the browser is asked.
    answer = "busy";
    recordsAPrint("2026-11-14T11:00:00.000Z");
    expect(await state().flush()).toEqual({ busy: true });
    expect(state().changeWaiting()).toBe(true);
    expect(asked()).toBe(true);
  });

  // A downloaded file stops the question only while this device is not keeping the list. Wherever
  // the page finds, without a save of its own landing, that the device is keeping a list after all,
  // the browser is asked again about whatever then waits. A read alone is not that: a device can
  // answer reads and refuse this tab's writes.

  /** A device that answers its saves as told: it refuses them, another tab is busy with the list, or they are tried for real. */
  function toldDevice(store: GuestListStore): {
    readonly waits: GuestListStore;
    readonly say: (answer: "not-kept" | "busy" | "as-kept") => void;
  } {
    let answer: "not-kept" | "busy" | "as-kept" = "as-kept";
    const waits: GuestListStore = {
      ...store,
      save: (list, loaded, opts) => (answer === "as-kept" ? store.save(list, loaded, opts) : Promise.resolve({ kind: answer })),
    };
    return { waits, say: (next) => { answer = next; } };
  }

  /** The browser's own Print command then records a print, and its record meets a busy tab: the browser is asked, through one listener. */
  async function aPrintsRecordThatWaitsIsAskedAbout(say: (answer: "busy") => void, listeners: () => number): Promise<void> {
    say("busy");
    recordsAPrint("2026-11-14T12:00:00.000Z");
    expect(await state().flush()).toEqual({ busy: true });
    expect(state().changeWaiting()).toBe(true);
    expect(asked()).toBe(true);
    expect(listeners()).toBe(1);
  }

  it("asks again, after a download, once a save gives way to a list another tab has kept: the device is keeping the list, and the print's record that then waits on a busy tab is asked about", async () => {
    const { backend, store } = device();
    await keptList(store, PLAN_A);
    const listeners = leaveListeners();
    let refuses = true;
    let otherTabBusy = true;
    let gaveWay = false;
    const waits: GuestListStore = {
      ...store,
      save: async (list, loaded, opts) => {
        if (refuses) return { kind: "not-kept" };
        // Once a save here has given way to the other tab's copy, a tab holds the lock past the bound, until it has finished.
        if (gaveWay && otherTabBusy) return { kind: "busy" };
        const answer = await store.save(list, loaded, opts);
        if (answer.kind === "other-kept") gaveWay = true;
        return answer;
      },
    };
    await state().open(PLAN_A, waits, clock());

    // The device refuses writes. The browser's own Print command sends out version 1; its record is refused.
    recordsAPrint("2026-11-14T10:00:00.000Z");
    expect(await state().flush()).toEqual({ busy: false });
    expect(state().kept).toBe(false);
    expect(asked()).toBe(true);

    // The planner downloads the list, as the page asks: the question stops.
    state().listDownloaded();
    expect(asked()).toBe(false);
    expect(listeners()).toBe(0);

    // The device recovers, and another tab saves.
    refuses = false;
    const other = otherTabOn(backend);
    const held = await loadedBy(other, PLAN_A);
    expect((await other.save({ ...held.list, title: "Theirs", updatedAt: "2026-11-14T11:00:00.000Z" }, held.stamp)).kind).toBe("saved");

    // The next try gives way to their list, which the device is keeping; the record on their list then meets a busy tab.
    expect(await state().flush()).toEqual({ busy: true });
    expect([state().kept, state().list?.title, state().list?.paperVersion]).toEqual([true, "Theirs", 1]);
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
    expect(state().changeWaiting()).toBe(true);
    // The file no longer stands in for anything: closing the tab now would lose that sheet's record.
    expect(asked()).toBe(true);
    expect(listeners()).toBe(1);

    // The other tab finishes: the record is kept, and the browser is no longer asked.
    otherTabBusy = false;
    expect(await state().flush()).toEqual({ busy: false });
    expect(asked()).toBe(false);
    expect(listeners()).toBe(0);
    const stored = await reopened(backend, PLAN_A);
    expect(stored.kind === "ready" ? [stored.list.title, stored.list.paperVersion] : null).toEqual(["Theirs", 1]);
  });

  it("does not ask again, after a download, when a save meets another tab's list without giving way to it and is then refused: the file still holds what the page shows, and the device keeps none of it", async () => {
    const { backend, store } = device();
    await keptList(store, PLAN_A);
    const listeners = leaveListeners();
    const lockWait = aLockWait();
    let lock: Promise<undefined> | null = null;
    let anotherTabHasSaved = false;
    // The device answers reads and refuses this tab's writes. A save that gives way to another tab's copy
    // writes nothing, so it is answered as the device answers; a save made while `lock` is set waits for it first.
    const waits: GuestListStore = {
      ...store,
      save: async (list, loaded, opts) => {
        const waiting = lock;
        lock = null;
        if (waiting !== null) await waiting;
        if (anotherTabHasSaved && opts?.yieldToOther === true) return store.save(list, loaded, opts);
        return { kind: "not-kept" };
      },
    };
    await state().open(PLAN_A, waits, clock());

    // The browser's own Print command sends out version 1; the device refuses its record.
    recordsAPrint("2026-11-14T10:00:00.000Z");
    expect(await state().flush()).toEqual({ busy: false });
    expect(state().kept).toBe(false);
    expect(asked()).toBe(true);

    // Another tab saves. The next try of the record waits, as for the lock.
    const other = otherTabOn(backend);
    const held = await loadedBy(other, PLAN_A);
    expect((await other.save({ ...held.list, title: "Theirs", updatedAt: "2026-11-14T11:00:00.000Z" }, held.stamp)).kind).toBe("saved");
    anotherTabHasSaved = true;
    lock = lockWait.promise;
    const trying = state().flush();
    await vi.advanceTimersByTimeAsync(0);

    // While it waits, the planner changes the list, and then downloads it, as the page asks. A try is running: the browser is asked.
    state().apply(titled("Dinner, with a change"));
    state().listDownloaded();
    expect(asked()).toBe(true);

    // The try meets the other tab's list. A change was made here while it ran, so it does not give way,
    // and the ordinary save that follows is refused: the device keeps nothing of this tab's.
    lockWait.resolve(undefined);
    expect(await trying).toEqual({ busy: false });
    expect([state().kept, state().list?.title, state().list?.paperVersion]).toEqual([false, "Dinner, with a change", 1]);
    expect(state().changeWaiting()).toBe(true);
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Theirs");
    // Nothing has changed since the file was made: the question would be a dead end again.
    expect(asked()).toBe(false);
    expect(listeners()).toBe(0);

    // The next change is asked about, as ever.
    state().apply(titled("Supper"));
    expect(asked()).toBe(true);
    expect(listeners()).toBe(1);
  });

  it("asks again, after a download on a device that could not be read, once a later read takes up the list kept there", async () => {
    const inner = memoryBackend();
    await withBackend<unknown>(inner).put(PLAN_A, { ...emptyGuestList(PLAN_A, START), title: "Kept dinner", guests: [guest(1)] });
    const listeners = leaveListeners();
    const { waits, say } = toldDevice(createGuestListStore(withBackend<unknown>(readsRefusedAtFirst(inner, 1))));
    await state().open(PLAN_A, waits, clock());
    expect(state().unread).toBe(true);

    // The planner downloads what the page shows. (With a change of their own waiting, no later read would be made.)
    state().listDownloaded();
    expect(asked()).toBe(false);

    // A later read works, and takes up the list the device holds.
    await state().refresh();
    expect([state().unread, state().kept, state().list?.title]).toEqual([false, true, "Kept dinner"]);

    await aPrintsRecordThatWaitsIsAskedAbout(say, listeners);
  });

  it("asks again, after a download on a device that could not be read, once a later read finds that nothing is kept there", async () => {
    const listeners = leaveListeners();
    const { waits, say } = toldDevice(createGuestListStore(withBackend<unknown>(readsRefusedAtFirst(memoryBackend(), 1))));
    await state().open(PLAN_A, waits, clock());
    expect(state().unread).toBe(true);
    state().listDownloaded();
    expect(asked()).toBe(false);

    // A later read works: nothing is stored, and the device can keep the list.
    await state().refresh();
    expect([state().unread, state().kept]).toEqual([false, true]);

    await aPrintsRecordThatWaitsIsAskedAbout(say, listeners);
  });

  it("asks again, after a download, once a save finds the list removed from a device that answers after all", async () => {
    const { backend, store } = device();
    await keptList(store, PLAN_A);
    const listeners = leaveListeners();
    const { waits, say } = toldDevice(store);
    await state().open(PLAN_A, waits, clock());

    // The device refuses a change, and the planner downloads the list.
    say("not-kept");
    state().apply(titled("Dinner"));
    await state().flush();
    expect(state().kept).toBe(false);
    state().listDownloaded();
    expect(asked()).toBe(false);

    // Another tab deletes the list, and the device answers again: the next try finds the list gone.
    await otherTabOn(backend).erase(PLAN_A);
    say("as-kept");
    await state().flush();
    expect(state().notice).toEqual({ kind: "removed-elsewhere" });
    expect([state().kept, state().changeWaiting()]).toEqual([true, false]);

    await aPrintsRecordThatWaitsIsAskedAbout(say, listeners);
  });

  it("asks again, after a download, once a delete the device refuses shows that it holds the list", async () => {
    const { store } = device();
    await keptList(store, PLAN_A);
    const listeners = leaveListeners();
    // The device removes nothing when asked to delete.
    const { waits, say } = toldDevice({ ...store, erase: () => Promise.resolve() });
    await state().open(PLAN_A, waits, clock());

    // The device refuses a change, and the planner downloads the list.
    say("not-kept");
    state().apply(titled("Dinner"));
    await state().flush();
    expect(state().kept).toBe(false);
    state().listDownloaded();
    expect(asked()).toBe(false);

    // The planner then asks for the delete. The device refuses it, and the read after it shows the list still kept.
    expect(await state().eraseList()).toBe(false);
    expect(state().notice).toEqual({ kind: "not-deleted" });
    expect([state().kept, state().changeWaiting()]).toEqual([true, false]);

    await aPrintsRecordThatWaitsIsAskedAbout(say, listeners);
  });

  it("a download with no plan open does nothing", () => {
    expect(() => { state().listDownloaded(); }).not.toThrow();
    expect(asked()).toBe(false);
  });

  it("listens for the browser's question only while something waits: not for an open plan, from a change until its save lands, and not after a reset", async () => {
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    const forLeaving = (calls: readonly (readonly unknown[])[]): number => calls.filter((call) => call[0] === "beforeunload").length;
    const { store } = device();
    await state().open(PLAN_A, store, clock());
    expect(forLeaving(added.mock.calls)).toBe(0);
    expect(asked()).toBe(false);

    // One listener from the change, through the autosave's wait and the save itself.
    state().apply(titled("Dinner"));
    expect(forLeaving(added.mock.calls)).toBe(1);
    expect(asked()).toBe(true);
    // Engines from before the preventDefault rule ask on a truthy return value: an empty string asks nothing.
    const leaving = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(leaving);
    expect(leaving.defaultPrevented).toBe(true);
    expect(Reflect.get(leaving, "returnValue")).toBe(true);
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    await state().flush();
    expect(forLeaving(added.mock.calls)).toBe(1);
    expect(forLeaving(removed.mock.calls)).toBe(1);
    expect(asked()).toBe(false);

    // A change again, and the page state is reset before it is saved: the listener goes with it.
    state().apply(titled("Supper"));
    expect(forLeaving(added.mock.calls)).toBe(2);
    expect(forLeaving(removed.mock.calls)).toBe(1);
    state().reset();
    expect(forLeaving(removed.mock.calls)).toBe(2);
    expect(asked()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// flush() answers how the last run of saves it waited for ended: whether that
// run stopped on another tab being busy, with the change still waiting. The
// answer is that run's own, so a try another caller starts as the run ends
// cannot change it.
// ---------------------------------------------------------------------------

describe("guest list page state: a flush answers how the run of saves it waited for ended", () => {
  it("answers busy when its save found another tab busy and the change still waits", async () => {
    const { backend, store } = device();
    const waits: GuestListStore = { ...store, save: () => Promise.resolve({ kind: "busy" }) };
    await state().open(PLAN_A, waits, clock());

    state().apply(titled("Waiting"));
    expect(await state().flush()).toEqual({ busy: true });
    expect(state().changeWaiting()).toBe(true);
    expect(await reopened(backend, PLAN_A)).toEqual({ kind: "new" });
  });

  it("answers not busy with nothing to save, after a save that landed, and after one the device refused", async () => {
    const { backend, store } = device();
    const save = vi.spyOn(store, "save");
    // No plan is open, and then one is with nothing changed: no run is waited for.
    expect(await state().flush()).toEqual({ busy: false });
    await state().open(PLAN_A, store, clock());
    expect(await state().flush()).toEqual({ busy: false });
    expect(save).not.toHaveBeenCalled();

    state().apply(titled("Kept"));
    expect(await state().flush()).toEqual({ busy: false });
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Kept");

    save.mockResolvedValueOnce({ kind: "not-kept" });
    state().apply(titled("Refused"));
    expect(await state().flush()).toEqual({ busy: false });
    expect(state().kept).toBe(false);
    expect(state().changeWaiting()).toBe(true);
  });

  it("answers not busy when the run it found going answered busy and its own second try landed", async () => {
    const { backend, store } = device();
    const gate = deferred<undefined>();
    const save = vi.spyOn(store, "save").mockImplementationOnce(async () => {
      await gate.promise;
      return { kind: "busy" };
    });
    await state().open(PLAN_A, store, clock());

    // The autosave's own run is going when flush is called.
    state().apply(titled("Waiting"));
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(save).toHaveBeenCalledTimes(1);
    const flushing = state().flush();
    gate.resolve(undefined);

    expect(await flushing).toEqual({ busy: false });
    expect(save).toHaveBeenCalledTimes(2);
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Waiting");
    expect(state().changeWaiting()).toBe(false);
  });

  it("keeps the answer of its own run, though another caller's flush has started the next try by the time it is read", async () => {
    const { backend, store } = device();
    const gate = deferred<undefined>();
    const save = vi.spyOn(store, "save").mockImplementationOnce(async () => {
      await gate.promise;
      return { kind: "busy" };
    });
    await state().open(PLAN_A, store, clock());

    // Flush A starts the save and waits on it.
    state().apply(titled("Waiting"));
    const a = state().flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(save).toHaveBeenCalledTimes(1);
    // Flush B is called while that save runs, as the one the browser's own Print command makes is.
    const b = state().flush();
    gate.resolve(undefined);

    const answerA = await a;
    // B has already started the next try: what the page state holds now is that try's, not A's.
    expect(save).toHaveBeenCalledTimes(2);
    expect(answerA).toEqual({ busy: true });
    expect(await b).toEqual({ busy: false });
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Waiting");
  });
});

// ---------------------------------------------------------------------------
// Two tabs can each print a sheet under the same number. A save that meets the
// other tab's copy of that number takes its record up, marked changed since,
// so the next print takes the next number.
// ---------------------------------------------------------------------------

describe("guest list page state: another tab's sheet under the same number", () => {
  it("a save that goes over another tab's print of the same number marks the list changed since that print, on the device and on the page", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, guests: [guest(1)], paperVersion: 3, changedSincePrint: true }));
    await state().flush();
    // The other tab prints that copy as version 4, and saves.
    const other = otherTabOn(backend);
    const theirs = await loadedBy(other, PLAN_A);
    const printed = markPrinted(theirs.list, "2026-11-14T09:00:00.000Z");
    expect(printed.paperVersion).toBe(4);
    expect((await other.save({ ...printed, updatedAt: "2026-11-14T09:00:00.000Z" }, theirs.stamp)).kind).toBe("saved");

    // This tab has not seen that. It changes the list and prints it an hour later, as version 4 too.
    // An ordinary change is waiting with the print, so the save keeps this tab's list.
    state().apply(titled("Changed here"));
    state().apply((list) => markPrinted(list, "2026-11-14T10:00:00.000Z"), {
      undo: false,
      ifOtherCopy: (theirList) => printedFromOlderCopy(theirList, 4, "2026-11-14T10:00:00.000Z"),
    });
    expect(state().list?.paperVersion).toBe(4);
    await state().flush();

    expect(state().notice).toEqual({ kind: "other-tab" });
    const kept = await reopened(backend, PLAN_A);
    if (kept.kind !== "ready") throw new Error("nothing is kept");
    // This tab's content stands. Number 4 is on the other tab's sheet too, which was not this list.
    expect([kept.list.title, kept.list.paperVersion, kept.list.printedAt, kept.list.changedSincePrint])
      .toEqual(["Changed here", 4, "2026-11-14T09:00:00.000Z", true]);
    // The page has that record too: its next print is version 5, a number neither sheet has.
    const onPage = state().list;
    if (onPage === null) throw new Error("no list on the page");
    expect([onPage.paperVersion, onPage.printedAt, onPage.changedSincePrint]).toEqual([4, "2026-11-14T09:00:00.000Z", true]);
    expect(markPrinted(onPage, "2026-11-15T09:00:00.000Z").paperVersion).toBe(5);
    expect(state().changeWaiting()).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Start again removes only a value that still cannot be read, compared and
// deleted in one step of the device: never a list another tab has stored.
// ---------------------------------------------------------------------------

describe("guest list page state: start again never erases a list", () => {
  /** A device on which another tab saves a list, once, just as it is asked to delete: after this tab's read, before its delete. */
  function savedJustBeforeTheDelete(backend: CacheBackend, theirs: GuestList): { readonly racing: CacheBackend; readonly arm: () => void; readonly saved: string[] } {
    let armed = false;
    const saved: string[] = [];
    const between = async (): Promise<void> => {
      if (!armed) return;
      armed = false;
      saved.push((await otherTabOn(backend).save(theirs, null)).kind);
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
    return { racing, arm: () => { armed = true; }, saved };
  }

  it("a list another tab stores between this tab's read and its delete is kept, and taken up", async () => {
    const backend = memoryBackend();
    const theirs = { ...emptyGuestList(PLAN_A, "2026-11-14T09:00:00.000Z"), guests: [guest(7)] };
    const { racing, arm, saved } = savedJustBeforeTheDelete(backend, theirs);
    await backend.put(PLAN_A, { storedAt: START, value: { junk: true } });
    await state().open(PLAN_A, createGuestListStore(withBackend<unknown>(racing)), clock());
    expect(state().phase).toBe("unreadable");

    arm();
    await state().startAgain();

    // The other tab's list went over the value that could not be read, and it is still kept.
    expect(saved).toEqual(["saved-over-other"]);
    const kept = await reopened(backend, PLAN_A);
    expect(kept.kind === "ready" ? kept.list.guests : null).toEqual([guest(7)]);
    // This page shows it, and its next change is an ordinary save over the copy it holds.
    expect(state().phase).toBe("ready");
    expect(state().list?.guests).toEqual([guest(7)]);
    expect(state().notice).toBeNull();
    state().apply(titled("Kept"));
    await state().flush();
    expect(state().notice).toBeNull();
    const after = await reopened(backend, PLAN_A);
    expect(after.kind === "ready" ? [after.list.title, after.list.guests] : null).toEqual(["Kept", [guest(7)]]);
  });

  it("still removes a value that cannot be read, and begins a new list", async () => {
    const backend = memoryBackend();
    const { racing } = savedJustBeforeTheDelete(backend, emptyGuestList(PLAN_A, START));
    await backend.put(PLAN_A, { storedAt: START, value: { junk: true } });
    await state().open(PLAN_A, createGuestListStore(withBackend<unknown>(racing)), clock());

    // No other tab saves this time.
    await state().startAgain();
    expect(await backend.get(PLAN_A)).toBeNull();
    expect(state().phase).toBe("ready");
    expect(state().list?.guests).toEqual([]);
    expect(state().notice).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// A list kept by a later version of the kit, which this version cannot read.
// A tab left open across a release still runs this code: it writes nothing
// over that list and does not erase it, and says its own list is not kept.
// ---------------------------------------------------------------------------

describe("guest list page state: a list kept by a later version of the kit", () => {
  /** What a later kit might keep for the plan, as the device holds it. */
  function keptByALaterKit(): { readonly storedAt: string; readonly value: Record<string, unknown> } {
    return {
      storedAt: "2026-11-14T09:00:00.000Z",
      value: { ...emptyGuestList(PLAN_A, "2026-11-14T09:00:00.000Z"), version: LIST_VERSION + 1, revision: 9, guests: [guest(1), guest(2)], courses: ["soup"] },
    };
  }

  it("a tab that held the list from before writes nothing over it, by a change or by a print, and says its list is not kept", async () => {
    const { backend, store } = device();
    await state().open(PLAN_A, store, clock());
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();
    expect(state().kept).toBe(true);
    // A newer tab, running a later kit, keeps the list in its own shape.
    const later = keptByALaterKit();
    await backend.put(PLAN_A, later);

    // A read here takes nothing: the value cannot be read.
    await state().refresh();
    expect(state().list?.guests).toEqual([guest(1)]);
    // A change here is not written over it.
    state().apply(titled("Typed in the older tab"));
    await state().flush();
    expect(state().kept).toBe(false);
    expect(await backend.get(PLAN_A)).toEqual(later);
    // Nor is a print's record, which gives way.
    state().apply((list) => markPrinted(list, "2026-11-15T10:00:00.000Z"), {
      undo: false,
      ifOtherCopy: (theirs) => printedFromOlderCopy(theirs, 1, "2026-11-15T10:00:00.000Z"),
    });
    await state().flush();
    expect(state().kept).toBe(false);
    expect(await backend.get(PLAN_A)).toEqual(later);
    expect(state().list?.title).toBe("Typed in the older tab");
  });

  it("start again does not erase it, and a list begun afterwards is not kept over it", async () => {
    const { backend, store } = device();
    const later = keptByALaterKit();
    await backend.put(PLAN_A, later);
    await state().open(PLAN_A, store, clock());
    expect(state().phase).toBe("unreadable");

    await state().startAgain();
    expect(await backend.get(PLAN_A)).toEqual(later);
    expect(state().phase).toBe("ready");
    state().apply(titled("Begun again"));
    await state().flush();
    expect(state().kept).toBe(false);
    expect(await backend.get(PLAN_A)).toEqual(later);
  });
});

describe("guest list page state: the older-copy words outlast a busy answer", () => {
  it("keeps saying the printout was of an older copy while its record waits on a busy tab, and after it lands", async () => {
    const { backend, store } = device();
    let saves = 0;
    // The third save (the print's record on the other tab's list) finds another tab busy.
    const waits: GuestListStore = {
      ...store,
      save: (list, loaded, opts) => {
        saves += 1;
        return saves === 3 ? Promise.resolve({ kind: "busy" }) : store.save(list, loaded, opts);
      },
    };
    await state().open(PLAN_A, waits, clock());
    state().pageHere();
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();
    const other = otherTabOn(backend);
    const theirs = await loadedBy(other, PLAN_A);
    expect((await other.save({ ...theirs.list, title: "Theirs", updatedAt: "2026-11-14T09:00:00.000Z" }, theirs.stamp)).kind).toBe("saved");

    state().apply((list) => markPrinted(list, "2026-11-14T10:00:00.000Z"), {
      undo: false,
      ifOtherCopy: (kept) => printedFromOlderCopy(kept, 1, "2026-11-14T10:00:00.000Z"),
    });
    await state().flush();
    expect(saves).toBe(3);
    expect(state().list?.title).toBe("Theirs");
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
    expect(state().changeWaiting()).toBe(true);

    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    await state().flush();
    expect(state().changeWaiting()).toBe(false);
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
    state().pageGone();
  });
});

// ---------------------------------------------------------------------------
// One press of the Print button is one object: what the press recorded, what
// it met, and what it saw just before it recorded. A press that ends with no
// dialog opened takes back, or puts away, only what it alone left. So no later
// save speaks of a printout that never left, and nothing another caller left
// waiting is lost.
// ---------------------------------------------------------------------------

describe("guest list page state: a press of the Print button", () => {
  type Answer = "busy" | "not-kept" | "as-kept";
  const PRESSED_AT = "2026-11-14T10:00:00.000Z";

  /**
   * A device whose saves answer as told: another tab holds the lock past the
   * bound, the device refuses, or the save is kept. It counts every try.
   */
  function answering(store: GuestListStore): {
    readonly waits: GuestListStore;
    readonly say: (answer: Answer) => void;
    readonly tries: () => number;
  } {
    let answer: Answer = "as-kept";
    let tries = 0;
    const waits: GuestListStore = {
      ...store,
      save: (list, loaded, opts) => {
        tries += 1;
        return answer === "as-kept" ? store.save(list, loaded, opts) : Promise.resolve({ kind: answer });
      },
    };
    return { waits, say: (next) => { answer = next; }, tries: () => tries };
  }

  /** A plan open on a kit page, with one guest kept. */
  async function openedWith(waits: GuestListStore): Promise<void> {
    await state().open(PLAN_A, waits, clock());
    state().pageHere();
    state().apply((list) => ({ ...list, guests: [guest(1)] }));
    await state().flush();
  }

  /** The record the paper page passes: a print of the list as it stands, which gives way to another tab's copy. */
  function printAt(at: string): () => void {
    return () => {
      let printed = 0;
      state().apply(
        (list) => {
          const next = markPrinted(list, at);
          printed = next.paperVersion;
          return next;
        },
        { undo: false, ifOtherCopy: (theirs) => printedFromOlderCopy(theirs, printed, at) },
      );
    };
  }

  /** Another tab changes the kept list, unseen by this page. Answers the list as the device then holds it. */
  async function otherTabChanges(backend: CacheBackend, planId: string, patch: Partial<GuestList> = {}): Promise<GuestList> {
    const other = otherTabOn(backend);
    const held = await loadedBy(other, planId);
    const answer = await other.save({ ...held.list, title: "Theirs", updatedAt: "2026-11-14T09:00:00.000Z", ...patch }, held.stamp);
    expect(answer.kind).toBe("saved");
    return (await loadedBy(otherTabOn(backend), planId)).list;
  }

  /** Every notice the page state holds from now on, in order. */
  function noticing(): { readonly kinds: string[]; readonly stop: () => void } {
    const kinds: string[] = [];
    const stop = useGuestListStore.subscribe((now) => {
      if (now.notice !== null) kinds.push(now.notice.kind);
    });
    return { kinds, stop };
  }

  it("begins with nothing recorded, and a press whose record is kept at once has nothing to take back or to say", async () => {
    const { backend, store } = device();
    const { waits } = answering(store);
    await openedWith(waits);
    const before = state().list;

    const press = state().beginPrint();
    expect(press).toEqual({ before: null, recorded: null, waitingBefore: false, olderCopySaid: false, otherPrint: false });
    state().recordPress(press, printAt(PRESSED_AT));
    expect(press.before).toBe(before);
    expect(press.recorded).toBe(state().list);
    expect(press.recorded?.paperVersion).toBe(1);
    expect([press.waitingBefore, press.olderCopySaid, press.otherPrint]).toEqual([false, false, false]);
    expect(await state().flush()).toEqual({ busy: false });

    state().printMade(press);
    expect(state().notice).toBeNull();
    expect(state().changeWaiting()).toBe(false);
    const stored = await reopened(backend, PLAN_A);
    expect(stored.kind === "ready" ? [stored.list.paperVersion, stored.list.printedAt] : null).toEqual([1, PRESSED_AT]);
  });

  it("a device that refuses to keep the list does not answer busy: the press goes on to print, and nothing more is said", async () => {
    const { store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);

    say("not-kept");
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    expect(await state().flush()).toEqual({ busy: false });
    expect(state().kept).toBe(false);
    expect(state().changeWaiting()).toBe(true);
    state().printMade(press);
    expect(state().notice).toBeNull();
    expect(state().list).toBe(press.recorded);
  });

  it("takes back the record of a press that met a busy tab: the page is as before the press, nothing waits or is tried again, and the page says nothing was printed", async () => {
    const { backend, store } = device();
    const { waits, say, tries } = answering(store);
    await openedWith(waits);
    const kept = tries();
    const before = state().list;

    say("busy");
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    expect(state().list?.paperVersion).toBe(1);
    expect(await state().flush()).toEqual({ busy: true });
    expect(state().changeWaiting()).toBe(true);
    // With a kit page there, the busy answer left a retry scheduled.
    expect(vi.getTimerCount()).toBe(1);

    await state().printNotMade(press, true, true);
    expect(state().notice).toEqual({ kind: "print-held" });
    // The very list the page held before the press: never printed.
    expect(state().list).toBe(before);
    expect(state().list?.paperVersion).toBe(0);
    expect(state().list?.printedAt).toBeNull();
    expect(state().changeWaiting()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    // However long the page stays, nothing of that print is tried again.
    expect(tries()).toBe(kept + 1);
    await vi.advanceTimersByTimeAsync(10 * AUTOSAVE_MS);
    expect(tries()).toBe(kept + 1);
    const stored = await reopened(backend, PLAN_A);
    expect(stored.kind === "ready" ? stored.list.paperVersion : null).toBe(0);

    // The next change is kept as any change is, over the copy this page still holds.
    say("as-kept");
    state().apply(titled("After the held press"));
    expect(await state().flush()).toEqual({ busy: false });
    expect(state().notice).toEqual({ kind: "print-held" });
    const after = await reopened(backend, PLAN_A);
    expect(after.kind === "ready" ? [after.list.title, after.list.paperVersion] : null).toEqual(["After the held press", 0]);
  });

  it("takes nothing back when a print was already waiting to be kept as the press recorded: that sheet's number is kept once the other tab has finished", async () => {
    const { backend, store } = device();
    const gate = aLockWait();
    let busy = false;
    let holdNext = false;
    const waits: GuestListStore = {
      ...store,
      save: async (list, loaded, opts) => {
        if (holdNext) {
          holdNext = false;
          await gate.promise;
        }
        return busy ? { kind: "busy" } : store.save(list, loaded, opts);
      },
    };
    await openedWith(waits);
    const noticed = noticing();

    // The browser's own Print command records a print: that sheet goes out as version 1, and its save is on its way.
    const press = state().beginPrint();
    busy = true;
    holdNext = true;
    printAt("2026-11-14T09:59:59.000Z")();
    const theirs = state().flush();
    await vi.advanceTimersByTimeAsync(0);
    expect(state().changeWaiting()).toBe(true);

    // The button then records its own print over it: the same number, a moment later.
    state().recordPress(press, printAt(PRESSED_AT));
    expect(press.waitingBefore).toBe(true);
    const recorded = state().list;
    expect(recorded?.paperVersion).toBe(1);
    const flushing = state().flush();
    gate.resolve(undefined);
    expect(await flushing).toEqual({ busy: true });
    await theirs;

    await state().printNotMade(press, true, true);
    expect(state().list).toBe(recorded);
    expect(state().changeWaiting()).toBe(true);
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    expect(noticed.kinds).not.toContain("print-held");

    // The other tab finishes: the page tries again, and the device holds the print's number.
    busy = false;
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(await state().flush()).toEqual({ busy: false });
    expect(state().changeWaiting()).toBe(false);
    const stored = await reopened(backend, PLAN_A);
    expect(stored.kind === "ready" ? stored.list.paperVersion : null).toBe(1);
    expect(noticed.kinds).not.toContain("print-held");
    noticed.stop();
  });

  it("takes nothing back when the browser's own Print command recorded a print during the press: that sheet did go out, and the busy word stands", async () => {
    const { backend, store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);

    say("busy");
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    // The browser's own Print fires while the button waits: the page marks the press, and that print is recorded too.
    press.otherPrint = true;
    printAt("2026-11-14T10:00:01.000Z")();
    expect(await state().flush()).toEqual({ busy: true });
    expect(state().list).not.toBe(press.recorded);

    await state().printNotMade(press, true, true);
    // The busy word says the change is not kept yet. Nothing says no sheet went out: one did.
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    expect(state().list?.paperVersion).toBe(1);
    expect(state().list?.printedAt).toBe("2026-11-14T10:00:01.000Z");
    expect(state().changeWaiting()).toBe(true);
    expect(vi.getTimerCount()).toBe(1);

    // It is tried again, and kept once the other tab has finished.
    say("as-kept");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    await state().flush();
    expect(state().changeWaiting()).toBe(false);
    const stored = await reopened(backend, PLAN_A);
    expect(stored.kind === "ready" ? [stored.list.paperVersion, stored.list.printedAt] : null).toEqual([1, "2026-11-14T10:00:01.000Z"]);
  });

  it("a press whose record gave way and then met a busy tab leaves their list on the page exactly as the device holds it, and nothing waiting", async () => {
    const { backend, store } = device();
    let tries = 0;
    let gaveWay = false;
    let finished = false;
    // Once a save here has given way to another tab's copy, a tab holds the lock past the bound until it has finished.
    const waits: GuestListStore = {
      ...store,
      save: async (list, loaded, opts) => {
        tries += 1;
        if (gaveWay && !finished) return { kind: "busy" };
        const answer = await store.save(list, loaded, opts);
        if (answer.kind === "other-kept") gaveWay = true;
        return answer;
      },
    };
    await openedWith(waits);
    // Another tab has printed its own version 2 and kept it, unseen here.
    const theirs = await otherTabChanges(backend, PLAN_A, {
      paperVersion: 2,
      printedAt: "2026-11-14T09:00:00.000Z",
      changedSincePrint: false,
    });

    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    expect(await state().flush()).toEqual({ busy: true });
    // The page took their list up with the print recorded on it as made from an older copy: that record is what waits.
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
    expect([state().list?.title, state().list?.printedAt, state().list?.changedSincePrint]).toEqual(["Theirs", PRESSED_AT, true]);
    expect(state().changeWaiting()).toBe(true);

    await state().printNotMade(press, true, true);
    // No sheet left, so there is no older printout to speak of, and no print to record on their list.
    expect(state().notice).toEqual({ kind: "print-held" });
    expect(state().list).toEqual(theirs);
    expect([state().list?.paperVersion, state().list?.printedAt, state().list?.changedSincePrint, state().list?.updatedAt])
      .toEqual([2, "2026-11-14T09:00:00.000Z", false, "2026-11-14T09:00:00.000Z"]);
    expect(state().changeWaiting()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);

    // The busy tab finishes, and time passes: no save is made, and no word of an older printout appears.
    const noticed = noticing();
    const tried = tries;
    finished = true;
    await vi.advanceTimersByTimeAsync(10 * AUTOSAVE_MS);
    expect(tries).toBe(tried);
    expect(noticed.kinds).not.toContain("print-of-older-copy");
    expect((await loadedBy(otherTabOn(backend), PLAN_A)).list).toEqual(theirs);
    noticed.stop();
  });

  it("never puts away the word of an earlier print made from an older copy: the press's own record is still taken back", async () => {
    const { backend, store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);
    // An earlier print, by the browser's own command, gave way to another tab's list: its record was kept, and the word is still open.
    await otherTabChanges(backend, PLAN_A);
    printAt("2026-11-14T09:30:00.000Z")();
    await state().flush();
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
    expect(state().changeWaiting()).toBe(false);
    const before = state().list;

    say("busy");
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    expect(press.olderCopySaid).toBe(true);
    expect(await state().flush()).toEqual({ busy: true });
    // The busy answer does not put that word away either.
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });

    await state().printNotMade(press, true, true);
    expect(state().list).toBe(before);
    expect(state().changeWaiting()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
  });

  it("a press stopped before it recorded anything leaves the older-copy word of a print whose record still waits on a busy tab", async () => {
    const { backend, store } = device();
    let saves = 0;
    // The third save (the print's record on the other tab's list) finds another tab busy, and so does every one after it.
    const waits: GuestListStore = {
      ...store,
      save: (list, loaded, opts) => {
        saves += 1;
        return saves >= 3 ? Promise.resolve({ kind: "busy" }) : store.save(list, loaded, opts);
      },
    };
    await openedWith(waits);
    await otherTabChanges(backend, PLAN_A);
    printAt(PRESSED_AT)();
    await state().flush();
    expect(saves).toBe(3);
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
    expect(state().changeWaiting()).toBe(true);

    // The button's first step is to keep what waits: it meets the busy tab, and the press stops with nothing recorded.
    const press = state().beginPrint();
    expect(await state().flush()).toEqual({ busy: true });
    await state().printNotMade(press, true, true);
    expect(press.recorded).toBeNull();
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
    expect(state().changeWaiting()).toBe(true);
    state().pageGone();
  });

  /**
   * The planner's own change waits on a busy tab, and a press of the Print
   * button is stopped by it at its first step, with nothing recorded.
   */
  async function heldByThePlannersOwnChange(say: (answer: Answer) => void): Promise<void> {
    say("busy");
    state().apply(titled("Waiting"));
    const press = state().beginPrint();
    expect(await state().flush()).toEqual({ busy: true });
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    await state().printNotMade(press, true, true);
  }

  it("a press stopped before it recorded anything, by the planner's own change waiting on a busy tab, says both in one sentence; a later busy answer leaves it, and once the change is kept the page still says to press Print again", async () => {
    const { backend, store } = device();
    const { waits, say, tries } = answering(store);
    await openedWith(waits);
    const noticed = noticing();

    await heldByThePlannersOwnChange(say);
    // One sentence: the change is not kept yet, and nothing was printed.
    expect(state().notice).toEqual({ kind: "other-tab-busy", printHeld: true });
    expect(noticed.kinds).not.toContain("print-held");
    expect(state().list?.title).toBe("Waiting");
    expect(state().changeWaiting()).toBe(true);
    expect(storedTitle(await reopened(backend, PLAN_A))).not.toBe("Waiting");

    // The next try is answered busy too. The sentence stays: it says the same, and more.
    const tried = tries();
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(tries()).toBe(tried + 1);
    expect(state().changeWaiting()).toBe(true);
    expect(state().notice).toEqual({ kind: "other-tab-busy", printHeld: true });

    // The other tab finishes and the change is kept. No press is going, so the cue to press Print again is kept.
    say("as-kept");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    await state().flush();
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Waiting");
    expect(state().changeWaiting()).toBe(false);
    expect(state().notice).toEqual({ kind: "print-held" });
    noticed.stop();
  });

  it("once the change is kept by the first step of the next press, nothing takes that sentence's place: the press is about to print", async () => {
    const { backend, store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);
    const noticed = noticing();

    await heldByThePlannersOwnChange(say);
    expect(state().notice).toEqual({ kind: "other-tab-busy", printHeld: true });

    // The other tab finishes, and the planner presses Print again: the press keeps the change first.
    say("as-kept");
    const again = state().beginPrint();
    expect(await state().flush()).toEqual({ busy: false });
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Waiting");
    expect(state().notice).toBeNull();
    expect(noticed.kinds).not.toContain("print-held");
    state().printMade(again);
    noticed.stop();
  });

  it("the browser's own Print command turns that sentence into the plain busy words: a sheet is going out now", async () => {
    const { store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);

    await heldByThePlannersOwnChange(say);
    expect(state().notice).toEqual({ kind: "other-tab-busy", printHeld: true });

    state().browserPrinting();
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    expect(state().changeWaiting()).toBe(true);
  });

  it("a press stopped by a print's record that was already waiting on a busy tab leaves the plain busy words: that sheet did go out", async () => {
    const { store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);
    const noticed = noticing();

    // The browser's own Print command printed a moment ago: its sheet went out, and its record waits on the busy tab.
    // That print's own flush has ended here, so no save is on its way as the button is pressed. (With
    // one still on its way, the record is in that save: the next case.)
    say("busy");
    printAt("2026-11-14T09:59:00.000Z")();
    expect(await state().flush()).toEqual({ busy: true });
    expect(state().notice).toEqual({ kind: "other-tab-busy" });

    // The Print button is then stopped at its first step, with nothing recorded.
    const press = state().beginPrint();
    expect(await state().flush()).toEqual({ busy: true });
    await state().printNotMade(press, true, true);
    // "Nothing was printed" is not said, in any form: a sheet's record is what waits.
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    expect(noticed.kinds).not.toContain("print-held");
    expect(state().list?.paperVersion).toBe(1);
    expect(state().changeWaiting()).toBe(true);
    noticed.stop();
  });

  it("a press stopped while a save that has taken a print's record is on its way leaves the plain busy words: nothing says that nothing was printed, then or once that save lands", async () => {
    const { backend, store } = device();
    const retry = aLockWait();
    const afterIt = aLockWait();
    let busy = false;
    let tries = 0;
    // Once another tab is busy: the first save is answered busy at once; its retry waits for the lock
    // until the bound runs out, and is answered busy too; the try after that waits, and then lands.
    const waits: GuestListStore = {
      ...store,
      save: async (list, loaded, opts) => {
        if (!busy) return store.save(list, loaded, opts);
        tries += 1;
        if (tries === 1) return { kind: "busy" };
        if (tries === 2) {
          await retry.promise;
          return { kind: "busy" };
        }
        await afterIt.promise;
        return store.save(list, loaded, opts);
      },
    };
    await openedWith(waits);
    const noticed = noticing();

    // The planner's change waits on a busy tab, and its retry is on its way.
    busy = true;
    state().apply(titled("Waiting"));
    expect(await state().flush()).toEqual({ busy: true });
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(tries).toBe(2);

    // The browser's own Print command: a sheet goes out as version 1, and its flush (which the
    // page does not wait for) waits for that retry.
    state().browserPrinting();
    printAt(PRESSED_AT)();
    const browserPrint = state().flush();
    // Then the Print button: its first step waits for that retry too.
    const press = state().beginPrint();
    const firstStep = state().flush();

    // The retry is answered busy. The browser print's flush starts the next try at once, and that
    // try takes the print's record with it; the button's flush answers busy, and the press stops.
    retry.resolve(undefined);
    const answer = await firstStep;
    expect(answer).toEqual({ busy: true });
    expect(tries).toBe(3);
    await state().printNotMade(press, true, answer.busy);

    // A save is on its way with a sheet's record in it: the busy words stand in their plain form.
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    expect(state().changeWaiting()).toBe(true);
    expect(state().list?.paperVersion).toBe(1);

    // The other tab finishes and that save lands: the change and the sheet's record are kept, and
    // nothing says, now or before, that nothing was printed.
    afterIt.resolve(undefined);
    expect(await browserPrint).toEqual({ busy: false });
    expect(state().changeWaiting()).toBe(false);
    const stored = await reopened(backend, PLAN_A);
    expect(stored.kind === "ready" ? [stored.list.title, stored.list.paperVersion, stored.list.printedAt] : null)
      .toEqual(["Waiting", 1, PRESSED_AT]);
    expect(state().notice).toBeNull();
    expect(noticed.kinds).not.toContain("print-held");
    noticed.stop();
  });

  it("the dialog of a later press turns that sentence into the plain busy words: a sheet is going out now, and what still waits is still said", async () => {
    const { store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);

    await heldByThePlannersOwnChange(say);
    expect(state().notice).toEqual({ kind: "other-tab-busy", printHeld: true });

    // The device then refuses to keep the list. Such a device still prints, so the next press reaches its dialog.
    say("not-kept");
    const again = state().beginPrint();
    expect(await state().flush()).toEqual({ busy: false });
    state().recordPress(again, printAt(PRESSED_AT));
    expect(await state().flush()).toEqual({ busy: false });
    expect(state().kept).toBe(false);
    state().printMade(again);

    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    expect(state().changeWaiting()).toBe(true);
  });

  it("goes by the answer of its own flush, not by the words on the page: closing them does not let the print go", async () => {
    const { store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);

    say("busy");
    state().apply(titled("Waiting"));
    expect(await state().flush()).toEqual({ busy: true });
    state().dismissNotice();
    expect(state().notice).toBeNull();
    // The press's own flush tries again, is answered busy again, and the words are back.
    expect(await state().flush()).toEqual({ busy: true });
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
  });

  it("a later busy answer puts the busy words in place of the print-held words; a save that lands leaves the print-held words showing", async () => {
    const { backend, store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);

    say("busy");
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    expect(await state().flush()).toEqual({ busy: true });
    await state().printNotMade(press, true, true);
    expect(state().notice).toEqual({ kind: "print-held" });

    // A change made while the other tab is still at work is not kept yet, and the page says that:
    // "nothing was printed" never stands in front of the words that a change is not kept.
    state().apply(titled("Waiting"));
    expect(await state().flush()).toEqual({ busy: true });
    expect(state().changeWaiting()).toBe(true);
    expect(state().notice).toEqual({ kind: "other-tab-busy" });

    // The other tab finishes and the change is kept: the busy words go.
    say("as-kept");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(await state().flush()).toEqual({ busy: false });
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Waiting");
    expect(state().changeWaiting()).toBe(false);
    expect(state().notice).toBeNull();

    // A press is held again, and then a change is kept at once: the print-held words still say what to do.
    say("busy");
    const again = state().beginPrint();
    state().recordPress(again, printAt("2026-11-14T10:05:00.000Z"));
    expect(await state().flush()).toEqual({ busy: true });
    await state().printNotMade(again, true, true);
    expect(state().notice).toEqual({ kind: "print-held" });
    say("as-kept");
    state().apply(titled("Kept at once"));
    expect(await state().flush()).toEqual({ busy: false });
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Kept at once");
    expect(state().notice).toEqual({ kind: "print-held" });
  });

  it("the browser's own Print command marks every press still going on this plan, and none that has ended or began on another plan", async () => {
    const { backend, store } = device();
    const { waits } = answering(store);
    // A press begun with no plan open, and one begun on another plan.
    const orphan = state().beginPrint();
    expect((await otherTabOn(backend).save({ ...emptyGuestList(PLAN_B, START), title: "Another plan" }, null)).kind).toBe("saved");
    await state().open(PLAN_B, waits, clock());
    const elsewhere = state().beginPrint();
    await openedWith(waits);

    const going = state().beginPrint();
    const recorded = state().beginPrint();
    state().recordPress(recorded, printAt(PRESSED_AT));
    // Two presses that have ended: one whose dialog opened, and one that opened none.
    const made = state().beginPrint();
    state().printMade(made);
    const notMade = state().beginPrint();
    await state().printNotMade(notMade, false, false);

    state().browserPrinting();
    expect([going.otherPrint, recorded.otherPrint]).toEqual([true, true]);
    expect([made.otherPrint, notMade.otherPrint, elsewhere.otherPrint, orphan.otherPrint]).toEqual([false, false, false, false]);
  });

  it("the browser's own Print command puts away the word that nothing was printed, as a sheet is going out now; any other word is left", async () => {
    const { store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);

    say("busy");
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    expect(await state().flush()).toEqual({ busy: true });
    await state().printNotMade(press, true, true);
    expect(state().notice).toEqual({ kind: "print-held" });

    state().browserPrinting();
    expect(state().notice).toBeNull();

    // The words that a change is not kept yet are not its to put away.
    state().apply(titled("Waiting"));
    expect(await state().flush()).toEqual({ busy: true });
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    state().browserPrinting();
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
  });

  it("a held press the browser's own Print command printed during is not followed by the word that nothing was printed, though nothing is left waiting", async () => {
    const { backend, store } = device();
    const { waits } = answering(store);
    await openedWith(waits);
    const noticed = noticing();

    // The press records and its record is kept. The browser's own command prints too, and that record is kept as well.
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    expect(await state().flush()).toEqual({ busy: false });
    state().browserPrinting();
    printAt("2026-11-14T10:00:01.000Z")();
    expect(await state().flush()).toEqual({ busy: false });
    expect(press.otherPrint).toBe(true);
    expect(state().changeWaiting()).toBe(false);

    // The button then stops with the paper still on the screen. Nothing waits, but a sheet did go out.
    await state().printNotMade(press, true, false);
    expect(state().notice).toBeNull();
    expect(noticed.kinds).not.toContain("print-held");
    const stored = await reopened(backend, PLAN_A);
    expect(stored.kind === "ready" ? [stored.list.paperVersion, stored.list.printedAt] : null).toEqual([1, "2026-11-14T10:00:01.000Z"]);
    noticed.stop();
  });

  it("reads the press again after its wait: a print the browser's own command recorded during that wait is not taken back, and its word is not put away", async () => {
    const { backend, store } = device();
    const first = aLockWait();
    const second = aLockWait();
    let busy = false;
    let tries = 0;
    // Once busy: the first save waits for the lock and is answered busy; the second waits, then gets
    // the lock (and meets what another tab has kept by then); every save after it is answered busy.
    const waits: GuestListStore = {
      ...store,
      save: async (list, loaded, opts) => {
        if (!busy) return store.save(list, loaded, opts);
        tries += 1;
        if (tries === 1) {
          await first.promise;
          return { kind: "busy" };
        }
        if (tries === 2) {
          await second.promise;
          return store.save(list, loaded, opts);
        }
        return { kind: "busy" };
      },
    };
    await openedWith(waits);
    const LATER = "2026-11-14T10:00:05.000Z";

    busy = true;
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    // Flush A is the press's own; flush B is another caller's, made while A's save runs.
    const a = state().flush();
    await vi.advanceTimersByTimeAsync(0);
    const b = state().flush();
    first.resolve(undefined);
    expect(await a).toEqual({ busy: true });
    expect(tries).toBe(2);

    // The planner has left the paper; the press, alone so far, waits for B's try before it ends.
    let ended = false;
    const ending = state().printNotMade(press, false, true).then(() => {
      ended = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(ended).toBe(false);

    // During that wait another tab saves, and the browser's own Print command records a print:
    // a sheet goes out, and its record is what waits now.
    await otherTabChanges(backend, PLAN_A);
    state().browserPrinting();
    printAt(LATER)();
    const c = state().flush();
    expect(press.otherPrint).toBe(true);

    // B's try gets the lock and gives way to the other tab's list, with the browser print's record
    // on it; the next try is answered busy.
    second.resolve(undefined);
    await ending;
    await b;
    await c;

    // Nothing is taken back: the record of the sheet that went out still waits, on their list.
    expect(state().changeWaiting()).toBe(true);
    expect([state().list?.title, state().list?.paperVersion, state().list?.printedAt, state().list?.changedSincePrint])
      .toEqual(["Theirs", 1, LATER, true]);
    // And the word that a printout was made from an older copy stays: it is true of that sheet.
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });

    // The other tab finishes: the device holds the print the browser's own command made.
    busy = false;
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    await state().flush();
    expect(state().changeWaiting()).toBe(false);
    const stored = await reopened(backend, PLAN_A);
    expect(stored.kind === "ready" ? [stored.list.title, stored.list.paperVersion, stored.list.printedAt, stored.list.changedSincePrint] : null)
      .toEqual(["Theirs", 1, LATER, true]);
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
  });

  it("answers not busy once a later try is refused by the device instead: such a device goes on printing", async () => {
    const { store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);

    say("busy");
    state().apply(titled("Waiting"));
    expect(await state().flush()).toEqual({ busy: true });

    say("not-kept");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    expect(state().kept).toBe(false);
    expect(state().changeWaiting()).toBe(true);
    expect(await state().flush()).toEqual({ busy: false });
  });

  it("answers not busy once the list is deleted here: nothing is waiting then", async () => {
    const { store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);

    say("busy");
    state().apply(titled("Waiting"));
    expect(await state().flush()).toEqual({ busy: true });

    expect(await state().eraseList()).toBe(true);
    expect(state().changeWaiting()).toBe(false);
    expect(await state().flush()).toEqual({ busy: false });
    expect(state().notice).toBeNull();
  });

  it("when the planner left the paper, takes the record back and says nothing: the busy word about it is put away", async () => {
    const { backend, store } = device();
    const { waits, say, tries } = answering(store);
    await openedWith(waits);
    const before = state().list;
    const noticed = noticing();

    say("busy");
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    expect(await state().flush()).toEqual({ busy: true });
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    // A kit page is here (the planner went from the paper to the list), so the busy answer left a
    // retry scheduled: a record left waiting would be tried again, and would show below.
    expect(vi.getTimerCount()).toBe(1);

    await state().printNotMade(press, false, true);
    expect(state().list).toBe(before);
    expect(state().changeWaiting()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(state().notice).toBeNull();
    expect(noticed.kinds).not.toContain("print-held");
    // With that page still here, no save is tried again however long.
    const tried = tries();
    await vi.advanceTimersByTimeAsync(10 * AUTOSAVE_MS);
    expect(tries()).toBe(tried);
    const stored = await reopened(backend, PLAN_A);
    expect(stored.kind === "ready" ? stored.list.paperVersion : null).toBe(0);
    noticed.stop();
  });

  it("when the planner left the paper after the press's record had given way and been kept, puts away the older-copy word it set", async () => {
    const { backend, store } = device();
    const { waits } = answering(store);
    await openedWith(waits);
    await otherTabChanges(backend, PLAN_A);
    const noticed = noticing();

    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    expect(press.olderCopySaid).toBe(false);
    expect(await state().flush()).toEqual({ busy: false });
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
    expect(state().changeWaiting()).toBe(false);
    const shown = state().list;

    await state().printNotMade(press, false, false);
    // No sheet left, so the word is of no printout. Nothing waits, and nothing is taken back.
    expect(state().notice).toBeNull();
    expect(noticed.kinds).not.toContain("print-held");
    expect(state().list).toBe(shown);
    expect(state().changeWaiting()).toBe(false);
    // The device keeps that record: a number used up.
    const stored = await reopened(backend, PLAN_A);
    expect(stored.kind === "ready" ? [stored.list.title, stored.list.paperVersion, stored.list.printedAt, stored.list.changedSincePrint] : null)
      .toEqual(["Theirs", 1, PRESSED_AT, true]);
    noticed.stop();
  });

  /** A change as the list page makes one: it also marks the list changed since its print. */
  const typed = (title: string) => (list: GuestList): GuestList => ({ ...list, title, changedSincePrint: true });

  it("takes only the print out of a record an ordinary change was made on top of: the change stays, is still tried again, and is kept with no print", async () => {
    const { backend, store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);
    const noticed = noticing();

    say("busy");
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    state().apply(typed("Typed during the press"));
    expect(await state().flush()).toEqual({ busy: true });
    expect([state().list?.paperVersion, state().list?.printedAt]).toEqual([1, PRESSED_AT]);

    await state().printNotMade(press, true, true);
    // No sheet went out: the list is as never printed again, and the planner's change is still on it, still waiting.
    expect([state().list?.title, state().list?.paperVersion, state().list?.printedAt, state().list?.changedSincePrint])
      .toEqual(["Typed during the press", 0, null, true]);
    expect(state().changeWaiting()).toBe(true);
    expect(vi.getTimerCount()).toBe(1);
    // The button stopped on the paper, and only the planner's change waits now: one sentence says both.
    expect(state().notice).toEqual({ kind: "other-tab-busy", printHeld: true });
    expect(noticed.kinds).not.toContain("print-held");

    say("as-kept");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    await state().flush();
    expect(state().changeWaiting()).toBe(false);
    const stored = await reopened(backend, PLAN_A);
    expect(stored.kind === "ready" ? [stored.list.title, stored.list.paperVersion, stored.list.printedAt, stored.list.changedSincePrint] : null)
      .toEqual(["Typed during the press", 0, null, true]);
    // The change is kept, and the page still says to press Print again.
    expect(state().notice).toEqual({ kind: "print-held" });
    noticed.stop();
  });

  it("takes no print out of a record that was kept before the planner's change was typed on top of it: the device holds that record", async () => {
    const { backend, store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);

    // The press's record is kept; the planner has left the paper by then, so no dialog opens.
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    expect(await state().flush()).toEqual({ busy: false });
    // A change typed on the list page then waits on a busy tab as the press ends.
    say("busy");
    state().apply(typed("Typed after the record was kept"));
    expect(await state().flush()).toEqual({ busy: true });

    await state().printNotMade(press, false, false);
    // The device holds the record, so the page's list keeps it: one number used up.
    expect([state().list?.title, state().list?.paperVersion, state().list?.printedAt])
      .toEqual(["Typed after the record was kept", 1, PRESSED_AT]);
    expect(state().changeWaiting()).toBe(true);

    say("as-kept");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    await state().flush();
    const stored = await reopened(backend, PLAN_A);
    expect(stored.kind === "ready" ? [stored.list.title, stored.list.paperVersion, stored.list.printedAt] : null)
      .toEqual(["Typed after the record was kept", 1, PRESSED_AT]);
  });

  it("takes no print out of a record that gave way to another tab's list and was kept on it before the planner's change met a busy tab: the paper version on the device does not go down", async () => {
    const { backend, store } = device();
    const lock = aLockWait();
    let pressed = false;
    let busy = false;
    let saves = 0;
    // From the press on: the first save is tried for real (it gives way); the second waits for the
    // lock, and then lands; the ones after it find another tab busy for as long as told.
    const waits: GuestListStore = {
      ...store,
      save: async (list, loaded, opts) => {
        if (!pressed) return store.save(list, loaded, opts);
        saves += 1;
        if (saves === 2) await lock.promise;
        if (saves >= 3 && busy) return { kind: "busy" };
        return store.save(list, loaded, opts);
      },
    };
    await openedWith(waits);
    // Another tab has changed the list, unseen here. Its copy has never been printed.
    await otherTabChanges(backend, PLAN_A);

    // The press's record gives way to their list, and the save of the record on their list waits for the lock.
    pressed = true;
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    const flushing = state().flush();
    for (let turn = 0; turn < 20 && saves < 2; turn += 1) await vi.advanceTimersByTimeAsync(0);
    expect(saves).toBe(2);
    expect([state().list?.title, state().list?.paperVersion]).toEqual(["Theirs", 1]);

    // The planner, on the list page by now, types a change during that wait.
    state().apply(typed("Typed while the record was being kept"));
    // The record on their list is then kept. The planner's change is tried next, and meets a busy tab as the press ends.
    busy = true;
    lock.resolve(undefined);
    const answer = await flushing;
    expect(answer).toEqual({ busy: true });
    expect(saves).toBe(3);
    const kept = await reopened(backend, PLAN_A);
    expect(kept.kind === "ready" ? [kept.list.title, kept.list.paperVersion, kept.list.printedAt] : null).toEqual(["Theirs", 1, PRESSED_AT]);

    await state().printNotMade(press, false, answer.busy);
    // The device holds the record, so nothing is taken out: the page keeps the record's number and print day.
    expect([state().list?.title, state().list?.paperVersion, state().list?.printedAt, state().list?.changedSincePrint])
      .toEqual(["Typed while the record was being kept", 1, PRESSED_AT, true]);
    expect(state().changeWaiting()).toBe(true);

    // The other tab finishes and the change lands: the paper version on the device has not gone down.
    busy = false;
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    await state().flush();
    expect(state().changeWaiting()).toBe(false);
    const stored = await reopened(backend, PLAN_A);
    expect(stored.kind === "ready" ? [stored.list.title, stored.list.paperVersion, stored.list.printedAt] : null)
      .toEqual(["Typed while the record was being kept", 1, PRESSED_AT]);
  });

  it("goes by the answer of the try it waits for as it ends: its own flush was not answered busy, that try is, and the plain busy words take the place of its own older-copy word at once", async () => {
    const { backend, store } = device();
    const lock = aLockWait();
    let busy = false;
    // While another tab is busy, a save waits for the lock until the bound runs out, and is then answered busy.
    const waits: GuestListStore = {
      ...store,
      save: async (list, loaded, opts) => {
        if (!busy) return store.save(list, loaded, opts);
        await lock.promise;
        return { kind: "busy" };
      },
    };
    await openedWith(waits);
    await otherTabChanges(backend, PLAN_A);

    // The press's record gives way to another tab's list and is kept on it: its own flush is not answered busy.
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    expect(await state().flush()).toEqual({ busy: false });
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
    expect(state().changeWaiting()).toBe(false);

    // The planner has left the paper and types a change. Another caller starts its save, which waits for the lock a tab now holds.
    busy = true;
    state().apply(typed("Typed as the press ends"));
    const theirFlush = state().flush();
    await vi.advanceTimersByTimeAsync(0);

    // The press ends, and waits for that try.
    let ended = false;
    const ending = state().printNotMade(press, false, false).then(() => {
      ended = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(ended).toBe(false);
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });

    // The try is answered busy. No sheet was made, so the press puts its own older-copy word away;
    // the change still waits on a busy tab, and the page says that at once, not at the next try.
    lock.resolve(undefined);
    await ending;
    expect(await theirFlush).toEqual({ busy: true });
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    expect(state().changeWaiting()).toBe(true);
    // The record was kept before the change was typed, so nothing is taken out.
    expect([state().list?.title, state().list?.paperVersion, state().list?.printedAt]).toEqual(["Typed as the press ends", 1, PRESSED_AT]);
  });

  it("takes no print out of a record the planner typed on top of when the browser's own Print command printed while the press waited to end", async () => {
    const { backend, store } = device();
    const first = aLockWait();
    const second = aLockWait();
    let busy = false;
    let tries = 0;
    // Once busy, each save waits for the lock until the bound runs out, then answers busy; the third and later answer at once.
    const waits: GuestListStore = {
      ...store,
      save: async (list, loaded, opts) => {
        if (!busy) return store.save(list, loaded, opts);
        tries += 1;
        if (tries === 1) await first.promise;
        if (tries === 2) await second.promise;
        return { kind: "busy" };
      },
    };
    await openedWith(waits);
    const LATER = "2026-11-14T10:00:05.000Z";

    busy = true;
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    // Flush A is the press's own. The planner, on the list page by now, types a change while its
    // save waits; flush B is that page's (it keeps a change as it goes out of sight).
    const a = state().flush();
    await vi.advanceTimersByTimeAsync(0);
    state().apply(typed("Typed during the press"));
    const b = state().flush();
    first.resolve(undefined);
    expect(await a).toEqual({ busy: true });
    expect(tries).toBe(2);

    // The press, alone so far, waits for B's try before it ends.
    let ended = false;
    const ending = state().printNotMade(press, false, true).then(() => {
      ended = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(ended).toBe(false);

    // During that wait the browser's own Print command prints: a sheet goes out as version 2.
    state().browserPrinting();
    printAt(LATER)();
    expect([state().list?.paperVersion, state().list?.printedAt]).toEqual([2, LATER]);

    second.resolve(undefined);
    await ending;
    await b;
    // That sheet did go out, so nothing is taken out of the list: its number and print day stand.
    expect([state().list?.title, state().list?.paperVersion, state().list?.printedAt, state().list?.changedSincePrint])
      .toEqual(["Typed during the press", 2, LATER, false]);
    expect(state().changeWaiting()).toBe(true);

    // The other tab finishes: the device holds that sheet's number.
    busy = false;
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    await state().flush();
    expect(state().changeWaiting()).toBe(false);
    const stored = await reopened(backend, PLAN_A);
    expect(stored.kind === "ready" ? [stored.list.title, stored.list.paperVersion, stored.list.printedAt] : null)
      .toEqual(["Typed during the press", 2, LATER]);
  });

  it("takes nothing back while a change that was waiting before the press waits with the record: that change is still tried again, and kept", async () => {
    const { backend, store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);

    // The device refuses a change, so it is still waiting when the print is recorded.
    say("not-kept");
    state().apply(titled("Typed before the press"));
    await state().flush();
    expect(state().changeWaiting()).toBe(true);
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    expect(press.waitingBefore).toBe(true);
    say("busy");
    expect(await state().flush()).toEqual({ busy: true });
    expect(state().list).toBe(press.recorded);

    await state().printNotMade(press, true, true);
    expect(state().list).toBe(press.recorded);
    expect(state().changeWaiting()).toBe(true);
    expect(state().notice).toEqual({ kind: "other-tab-busy" });

    say("as-kept");
    await vi.advanceTimersByTimeAsync(AUTOSAVE_MS);
    await state().flush();
    expect(state().changeWaiting()).toBe(false);
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Typed before the press");
  });

  it("a press belongs to the plan it began on: once another plan is open, it changes nothing there", async () => {
    const { backend, store } = device();
    const { waits, say } = answering(store);
    // A press begun with no plan open belongs to none.
    const orphan = state().beginPrint();
    await openedWith(waits);
    say("busy");
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    expect(await state().flush()).toEqual({ busy: true });

    // The page goes to another plan. There, an earlier print's word of an older copy is showing, and nothing waits.
    say("as-kept");
    expect((await otherTabOn(backend).save({ ...emptyGuestList(PLAN_B, START), title: "Older" }, null)).kind).toBe("saved");
    await state().open(PLAN_B, waits, clock());
    await otherTabChanges(backend, PLAN_B);
    printAt("2026-11-14T11:00:00.000Z")();
    await state().flush();
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });
    expect(state().changeWaiting()).toBe(false);
    const kept = state().list;
    for (const stale of [press, orphan]) {
      state().printMade(stale);
      await state().printNotMade(stale, true, true);
      await state().printNotMade(stale, false, true);
      expect(state().list).toBe(kept);
      expect(state().notice).toEqual({ kind: "print-of-older-copy" });
      expect(state().changeWaiting()).toBe(false);
    }

    // And with a print's record waiting there on a busy tab: it still waits, on the same list, under the same word.
    say("busy");
    printAt("2026-11-14T11:30:00.000Z")();
    expect(await state().flush()).toEqual({ busy: true });
    const waiting = state().list;
    for (const stale of [press, orphan]) {
      state().printMade(stale);
      await state().printNotMade(stale, true, true);
      await state().printNotMade(stale, false, true);
      expect(state().list).toBe(waiting);
      expect(state().notice).toEqual({ kind: "print-of-older-copy" });
      expect(state().changeWaiting()).toBe(true);
    }
  });

  it("as the dialog opens, puts away the word of an older printout; when the browser's own Print command printed during the press, the word names that printout instead; and nothing else", async () => {
    const { backend, store } = device();
    const { waits, say } = answering(store);
    await openedWith(waits);
    await otherTabChanges(backend, PLAN_A);
    printAt("2026-11-14T09:30:00.000Z")();
    await state().flush();
    expect(state().notice).toEqual({ kind: "print-of-older-copy" });

    // A sheet the browser's own command sent out during this press may be the one the word speaks
    // of. The word stays, and names that printout, so the sheet just printed is not doubted.
    const withOtherPrint = state().beginPrint();
    state().browserPrinting();
    expect(withOtherPrint.otherPrint).toBe(true);
    state().printMade(withOtherPrint);
    expect(state().notice).toEqual({ kind: "print-of-older-copy", byBrowserPrint: true });

    // A later press, with no such print during it, puts that word away like the plain one.
    const press = state().beginPrint();
    const shown = state().list;
    state().printMade(press);
    expect(state().notice).toBeNull();
    expect(state().list).toBe(shown);
    expect(state().changeWaiting()).toBe(false);

    // Any other word is left as it is.
    say("busy");
    state().apply(titled("Waiting"));
    await state().flush();
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    state().printMade(state().beginPrint());
    expect(state().notice).toEqual({ kind: "other-tab-busy" });
    expect(state().changeWaiting()).toBe(true);
  });

  it("waits for a try another caller started just as the press's own answered, and only then takes the record back", async () => {
    const { backend, store } = device();
    const first = aLockWait();
    const second = aLockWait();
    let busy = false;
    let tries = 0;
    // Once busy, each save waits for the lock until the bound runs out, then answers busy.
    const waits: GuestListStore = {
      ...store,
      save: async (list, loaded, opts) => {
        if (!busy) return store.save(list, loaded, opts);
        tries += 1;
        await (tries === 1 ? first.promise : second.promise);
        return { kind: "busy" };
      },
    };
    await openedWith(waits);
    const before = state().list;

    busy = true;
    const press = state().beginPrint();
    state().recordPress(press, printAt(PRESSED_AT));
    // Flush A is the press's own; flush B is another caller's, made while A's save runs.
    const a = state().flush();
    await vi.advanceTimersByTimeAsync(0);
    const b = state().flush();
    first.resolve(undefined);
    expect(await a).toEqual({ busy: true });
    // B has started the next try, and it has not answered.
    expect(tries).toBe(2);

    let ended = false;
    const ending = state().printNotMade(press, false, true).then(() => {
      ended = true;
    });
    await vi.advanceTimersByTimeAsync(0);
    expect(ended).toBe(false);
    // Nothing is taken back while that try runs: what it leaves is what counts.
    expect(state().list).toBe(press.recorded);

    second.resolve(undefined);
    await ending;
    expect(await b).toEqual({ busy: true });
    expect(state().list).toBe(before);
    expect(state().changeWaiting()).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
    expect(state().notice).toBeNull();
    const stored = await reopened(backend, PLAN_A);
    expect(stored.kind === "ready" ? stored.list.paperVersion : null).toBe(0);
  });
});

describe("guest list page state: the view of where the list stands moves only with a list the page takes up", () => {
  const PORTRAIT = { bytes: new Uint8Array([1, 2, 3]), contentType: "image/webp" } as const;

  async function planRows(backend: CacheBackend): Promise<readonly string[]> {
    return (await backend.list()).map((row) => row.key).filter((key) => key.startsWith(`${PLAN_A}:`));
  }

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

  it("a refresh given way to a change made while it read, after another tab's Delete, takes no view: the next portrait is refused, and nothing is stored", async () => {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const photosB = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    // Tab B's next read of the list waits while the planner changes something on B's page.
    const gate = deferred<undefined>();
    let holding = false;
    let held = false;
    const tabB = createGuestListStore(withBackend<unknown>(through(listBackend, {
      get: async (key) => {
        if (holding) {
          holding = false;
          held = true;
          await gate.promise;
        }
        return listBackend.get(key);
      },
    })), undefined, photosB);
    const tabA = createGuestListStore(withBackend<unknown>(listBackend), undefined, createGuestPhotoStore(withBackend<unknown>(photoBackend)));
    expect((await tabA.save({ ...emptyGuestList(PLAN_A, START), guests: [guest(1)] }, null)).kind).toBe("saved");
    await state().open(PLAN_A, tabB, clock());
    expect(state().phase).toBe("ready");
    const before = photosB.viewOf(PLAN_A);
    expect(before).toBeNull();

    await tabA.erase(PLAN_A);
    holding = true;
    const refreshing = state().refresh();
    await vi.waitFor(() => { expect(held).toBe(true); });
    state().apply(titled("Changed while the device was read"));
    gate.resolve(undefined);
    await refreshing;

    // The refresh gave way: the page still shows its list, and its view is still that list's.
    expect(state().list?.title).toBe("Changed while the device was read");
    expect(photosB.viewOf(PLAN_A)).toBe(before);
    // A portrait begun now is for that list, which the Delete took: the store refuses it.
    expect(await photosB.putForList(PLAN_A, uuid(91), PORTRAIT, photosB.viewOf(PLAN_A))).toBe("erased");
    expect(await planRows(photoBackend)).toEqual([]);
  });

  it("a removal taken up removes the removed list's portraits from the device, not after a grace, one only its Undo names too", async () => {
    // Another tab's Delete could leave no mark (storage full), so this tab is not refused; a portrait it
    // puts on its list meanwhile goes as soon as its next save finds the list removed.
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const photosB = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    const tabB = createGuestListStore(withBackend<unknown>(listBackend), undefined, photosB);
    const fullForMarks = through(photoBackend, {
      deletePrefix: (prefix, mark) => (mark === undefined ? photoBackend.deletePrefix?.(prefix) ?? Promise.resolve() : Promise.reject(new Error("quota"))),
    });
    const tabA = createGuestListStore(withBackend<unknown>(listBackend), undefined, createGuestPhotoStore(withBackend<unknown>(fullForMarks)));
    expect((await tabA.save({ ...emptyGuestList(PLAN_A, START), guests: [guest(1)] }, null)).kind).toBe("saved");
    await state().open(PLAN_A, tabB, clock());

    await tabA.erase(PLAN_A);
    expect(await photosB.putForList(PLAN_A, uuid(92), PORTRAIT, photosB.viewOf(PLAN_A))).toBe("kept");
    expect(await photosB.putForList(PLAN_A, uuid(93), PORTRAIT, photosB.viewOf(PLAN_A))).toBe("kept");
    // The guest takes one portrait, then the other in its place: the first is named only by the page's Undo.
    state().apply((list) => ({ ...list, guests: list.guests.map((one) => ({ ...one, photoId: uuid(93) })) }));
    state().apply((list) => ({ ...list, guests: list.guests.map((one) => ({ ...one, photoId: uuid(92) })) }));
    expect([...(await planRows(photoBackend))].sort()).toEqual([`${PLAN_A}:${uuid(92)}`, `${PLAN_A}:${uuid(93)}`]);
    await state().flush();

    expect(state().notice).toEqual({ kind: "removed-elsewhere" });
    expect(state().list?.guests).toEqual([]);
    await vi.waitFor(async () => { expect(await planRows(photoBackend)).toEqual([]); });
  });

  /**
   * Tab B's lock as a phone gives it: a save asked for while the page is hidden waits (the browser
   * dropped its request) until the page is shown again, and then runs holding the lock.
   */
  function heldWhileHidden(): { readonly lock: Exclusive; readonly hide: () => void; readonly show: () => void; readonly waiting: () => boolean } {
    let shown: () => void = () => undefined;
    const shownAgain = new Promise<void>((resolve) => { shown = resolve; });
    let hidden = false;
    let waits = false;
    const lock: Exclusive = async (work) => {
      if (hidden) {
        waits = true;
        await shownAgain;
        hidden = false;
        waits = false;
      }
      return { ran: true, value: await work(true) };
    };
    return { lock, hide: () => { hidden = true; }, show: () => { shown(); }, waiting: () => waits };
  }

  for (const markWritten of [true, false]) {
    it(`a save held while the page was hidden, across another tab's Delete and that tab's new list, writes the deleted list nowhere (${markWritten ? "the Delete's mark written" : "storage full for the mark"})`, async () => {
      const listBackend = memoryBackend();
      const photoBackend = memoryBackend();
      const photosB = createGuestPhotoStore(withBackend<unknown>(photoBackend));
      const phone = heldWhileHidden();
      const tabB = createGuestListStore(withBackend<unknown>(listBackend), phone.lock, photosB);
      const photosA = markWritten ? photoBackend : through(photoBackend, {
        deletePrefix: (prefix, mark) => (mark === undefined ? photoBackend.deletePrefix?.(prefix) ?? Promise.resolve() : Promise.reject(new Error("quota"))),
      });
      const tabA = createGuestListStore(withBackend<unknown>(listBackend), undefined, createGuestPhotoStore(withBackend<unknown>(photosA)));
      expect((await tabA.save({ ...emptyGuestList(PLAN_A, START), guests: [guest(1)] }, null)).kind).toBe("saved");
      await state().open(PLAN_A, tabB, clock());

      // B is hidden with a change waiting: its save waits for the page to be shown again.
      phone.hide();
      state().apply(titled("Typed in B before it was hidden"));
      const saving = state().flush();
      await vi.waitFor(() => { expect(phone.waiting()).toBe(true); });
      // Meanwhile A deletes the list and starts a new one, with a guest of its own.
      await tabA.erase(PLAN_A);
      const theirs = { ...emptyGuestList(PLAN_A, "2026-11-13T11:00:00.000Z"), guests: [{ ...guest(7), name: "A new guest" }] };
      const first = await tabA.save(theirs, null);
      if (first.kind !== "saved") throw new Error(first.kind);
      // With the mark written, A saves its new list once more: it then counts higher than B's copy, so
      // only the mark can show B that its list was removed.
      if (markWritten) expect((await tabA.save({ ...theirs, updatedAt: "2026-11-13T11:05:00.000Z" }, first.stamp)).kind).toBe("saved");
      phone.show();
      await saving;

      // Nothing of the deleted list was written back: A's new list stands, with its guest.
      const stored = await createGuestListStore(withBackend<unknown>(listBackend)).open(PLAN_A);
      expect(stored.kind === "ready" ? stored.list.guests.map((one) => one.name) : null).toEqual(["A new guest"]);
      expect(stored.kind === "ready" ? stored.list.title : null).toBe("");
      // B took the removal up: its page holds no guest of the deleted list, but the list started in A,
      // and says why.
      expect(state().notice).toEqual({ kind: "replaced-elsewhere" });
      expect(state().list?.guests.map((one) => one.name)).toEqual(["A new guest"]);
      expect(state().list?.title).toBe("");
      expect(await planRows(photoBackend)).toEqual([]);
    });
  }

  it("after its held save finds the list deleted and another started, the page holds that list, and its next change is saved over it, keeping the other tab's guest", async () => {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const photosB = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    const phone = heldWhileHidden();
    const tabB = createGuestListStore(withBackend<unknown>(listBackend), phone.lock, photosB);
    const tabA = createGuestListStore(withBackend<unknown>(listBackend), undefined, createGuestPhotoStore(withBackend<unknown>(photoBackend)));
    expect((await tabA.save({ ...emptyGuestList(PLAN_A, START), guests: [guest(1)] }, null)).kind).toBe("saved");
    await state().open(PLAN_A, tabB, clock());
    phone.hide();
    state().apply(titled("Typed in B before it was hidden"));
    const saving = state().flush();
    await vi.waitFor(() => { expect(phone.waiting()).toBe(true); });
    await tabA.erase(PLAN_A);
    const theirs = { ...emptyGuestList(PLAN_A, "2026-11-13T11:00:00.000Z"), guests: [{ ...guest(7), name: "A new guest" }] };
    expect((await tabA.save(theirs, null)).kind).toBe("saved");
    phone.show();
    await saving;
    expect(state().notice).toEqual({ kind: "replaced-elsewhere" });

    // A guest added in B now joins the list started in A: its save goes over that list as the copy B loaded.
    state().apply((list) => ({ ...list, guests: [...list.guests, { ...guest(8), name: "Added in B" }] }));
    await state().flush();
    const stored = await createGuestListStore(withBackend<unknown>(listBackend)).open(PLAN_A);
    expect(stored.kind === "ready" ? stored.list.guests.map((one) => one.name) : null).toEqual(["A new guest", "Added in B"]);
    expect(state().notice?.kind).not.toBe("other-tab");
  });

  it("a sweep thirty-one days after a Delete keeps the mark of the list started since: a held save meets the other tab's later copy as before, and the page's portrait stays", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const start = Date.parse(START);
      vi.setSystemTime(start);
      const listBackend = memoryBackend();
      const photoBackend = memoryBackend();
      const photosB = createGuestPhotoStore(withBackend<unknown>(photoBackend));
      const phone = heldWhileHidden();
      const tabB = createGuestListStore(withBackend<unknown>(listBackend), phone.lock, photosB);
      const tabA = createGuestListStore(withBackend<unknown>(listBackend), undefined, createGuestPhotoStore(withBackend<unknown>(photoBackend)));
      // A list is deleted, and a new one started in A; B opens the new one.
      expect((await tabA.save({ ...emptyGuestList(PLAN_A, START), guests: [guest(1)] }, null)).kind).toBe("saved");
      await tabA.erase(PLAN_A);
      expect((await tabA.save({ ...emptyGuestList(PLAN_A, START), guests: [{ ...guest(7), name: "A new guest" }] }, null)).kind).toBe("saved");
      await state().open(PLAN_A, tabB, clock());
      // B gives the guest a portrait, kept on the device, and saves.
      expect(await photosB.putForList(PLAN_A, uuid(94), PORTRAIT, photosB.viewOf(PLAN_A))).toBe("kept");
      state().apply((list) => ({ ...list, guests: list.guests.map((one) => ({ ...one, photoId: uuid(94) })) }));
      await state().flush();
      // B is hidden with a change waiting.
      phone.hide();
      state().apply(titled("Typed in B before it was hidden"));
      const saving = state().flush();
      await vi.waitFor(() => { expect(phone.waiting()).toBe(true); });
      // Thirty-one days on, a page's sweep runs in A, and A saves a change of its own.
      vi.setSystemTime(start + 31 * 24 * 60 * 60 * 1000);
      expect(await tabA.sweep(Date.now())).toEqual([]);
      const inA = await tabA.open(PLAN_A);
      if (inA.kind !== "ready") throw new Error(inA.kind);
      expect((await tabA.save({ ...inA.list, guests: [...inA.list.guests, { ...guest(8), name: "Added in A" }] }, stampOf(inA.list))).kind).toBe("saved");
      phone.show();
      await saving;
      // B's save met a later copy of the very list it loaded: it went over it, as any save over another
      // tab's copy does, and said so. It was not taken for a removal.
      expect(state().notice).toEqual({ kind: "other-tab" });
      expect(state().list?.title).toBe("Typed in B before it was hidden");
      const stored = await createGuestListStore(withBackend<unknown>(listBackend)).open(PLAN_A);
      expect(stored.kind === "ready" ? stored.list.title : null).toBe("Typed in B before it was hidden");
      // The portrait of B's live list is still on the device.
      expect(await planRows(photoBackend)).toEqual([`${PLAN_A}:${uuid(94)}`]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("a locked save that the count misleads (another tab's save, made without the lock, landed out of turn) takes the stored list up, and removes none of the portraits that list names", async () => {
    const listBackend = memoryBackend();
    const photoBackend = memoryBackend();
    const photosB = createGuestPhotoStore(withBackend<unknown>(photoBackend));
    const guardedB: Exclusive = async (work) => ({ ran: true, value: await work(true) });
    const tabB = createGuestListStore(withBackend<unknown>(listBackend), guardedB, photosB);
    // The removal of the taken-up list's portraits is watched, so its end can be awaited.
    const forgetting: Promise<void>[] = [];
    const watchedB: GuestListStore = {
      ...tabB,
      forgetPortraits: (planId, photoIds) => {
        const work = tabB.forgetPortraits(planId, photoIds);
        forgetting.push(work);
        return work;
      },
    };
    // Tab T saves without the lock, and its write can be held after its read.
    let holdT = false;
    let heldT = false;
    let releaseT: () => void = () => undefined;
    const writeT = new Promise<void>((resolve) => { releaseT = resolve; });
    const tabT = createGuestListStore(withBackend<unknown>(through(listBackend, {
      put: async (key, value) => {
        if (holdT && key === PLAN_A) {
          holdT = false;
          heldT = true;
          await writeT;
        }
        return listBackend.put(key, value);
      },
    })), async (work) => ({ ran: true, value: await work(false) }), createGuestPhotoStore(withBackend<unknown>(photoBackend)));
    expect((await tabT.save({ ...emptyGuestList(PLAN_A, START), guests: [guest(1)] }, null)).kind).toBe("saved");
    await state().open(PLAN_A, watchedB, clock());
    // B gives the guest a portrait and saves; T reads that list.
    expect(await photosB.putForList(PLAN_A, uuid(95), PORTRAIT, photosB.viewOf(PLAN_A))).toBe("kept");
    state().apply((list) => ({ ...list, guests: list.guests.map((one) => ({ ...one, photoId: uuid(95) })) }));
    await state().flush();
    const inT = await tabT.open(PLAN_A);
    if (inT.kind !== "ready") throw new Error(inT.kind);
    // T's save reads the list and its write waits; B saves meanwhile; then T's write lands, out of turn,
    // with the same count as B's.
    holdT = true;
    const savingT = tabT.save({ ...inT.list, title: "Saved in T", updatedAt: "2026-11-13T12:00:00.000Z" }, stampOf(inT.list));
    await vi.waitFor(() => { expect(heldT).toBe(true); });
    state().apply(titled("Saved in B"));
    await state().flush();
    releaseT();
    expect((await savingT).kind).toBe("saved");

    // B's next save, under the lock, finds T's copy counting no higher than its own, and reads the live
    // list as removed: it takes the stored list up, and its change is not kept.
    state().apply(titled("Typed in B next"));
    await state().flush();
    expect(state().notice).toEqual({ kind: "replaced-elsewhere" });
    expect(state().list?.title).toBe("Saved in T");
    // But the portrait T's list names stays on the device.
    expect(forgetting).toHaveLength(1);
    await Promise.all(forgetting);
    expect(await planRows(photoBackend)).toEqual([`${PLAN_A}:${uuid(95)}`]);
  });
});

describe("guest list page state: what it claims to keep", () => {
  /** A device whose reads can be refused from a given moment on. */
  function readsRefusedOnAsk(): { readonly backend: CacheBackend; readonly store: GuestListStore; readonly refuse: (on: boolean) => void } {
    const inner = memoryBackend();
    const gate = { refused: false };
    const backend: CacheBackend = { ...inner, get: (key) => (gate.refused ? Promise.reject(new Error("storage refused")) : inner.get(key)) };
    return { backend: inner, store: createGuestListStore(withBackend<unknown>(backend)), refuse: (on) => { gate.refused = on; } };
  }

  it("a new list started over one that could not be read is not called kept when the device then cannot be read, and is not written over what another tab stores", async () => {
    const { backend, store, refuse } = readsRefusedOnAsk();
    await withBackend<unknown>(backend).put(PLAN_A, { planId: PLAN_A, guests: "not a list" });
    await state().open(PLAN_A, store, clock());
    expect(state().phase).toBe("unreadable");
    const erase = store.eraseUnreadable.bind(store);
    vi.spyOn(store, "eraseUnreadable").mockImplementation(async (planId) => {
      await erase(planId);
      refuse(true);
    });
    await state().startAgain();
    expect(state().phase).toBe("ready");
    expect([state().kept, state().unread]).toEqual([false, true]);

    // Another tab starts a list here meanwhile. This page has not seen it, so it does not write over it.
    expect((await otherTabOn(backend).save({ ...emptyGuestList(PLAN_A, START), title: "Theirs" }, null)).kind).toBe("saved");
    refuse(false);
    state().apply(titled("Mine"));
    await state().flush();
    expect(storedTitle(await reopened(backend, PLAN_A))).toBe("Theirs");
  });

  it("tells a list that is not kept at all from one with an earlier copy still kept", async () => {
    const { store } = device();
    const refusing: GuestListStore = { ...store, save: () => Promise.resolve({ kind: "not-kept" }) };
    await state().open(PLAN_A, refusing, clock());
    state().apply(titled("Dinner"));
    await state().flush();
    expect([state().kept, state().earlierKept]).toEqual([false, false]);

    expect((await store.save({ ...emptyGuestList(PLAN_B, START), title: "Kept" }, null)).kind).toBe("saved");
    await state().open(PLAN_B, refusing, clock());
    state().apply(titled("Changed"));
    await state().flush();
    expect([state().kept, state().earlierKept]).toEqual([false, true]);

    // Deleted: no copy is left to speak of.
    expect(await state().eraseList()).toBe(true);
    state().apply(titled("Again"));
    await state().flush();
    expect([state().kept, state().earlierKept]).toEqual([false, false]);
  });

  it("takes no change and no Undo while a delete is going, so none is announced and then thrown away", async () => {
    const { store } = device();
    expect((await store.save({ ...emptyGuestList(PLAN_A, START), title: "Kept" }, null)).kind).toBe("saved");
    const held = deferred<undefined>();
    // The device refuses the delete: the erase returns with the list still stored.
    await state().open(PLAN_A, { ...store, erase: async () => { await held.promise; } }, clock());
    state().apply(titled("Mine"));
    await state().flush();
    const before = state().list;
    const deleting = state().eraseList();
    expect(state().deleting).toBe(true);
    state().apply(titled("Typed while deleting"));
    expect(state().list).toBe(before);
    state().undo();
    expect(state().list).toBe(before);
    held.resolve(undefined);
    expect(await deleting).toBe(false);
    expect(state().deleting).toBe(false);
    state().apply(titled("After"));
    expect(state().list?.title).toBe("After");
  });
});
