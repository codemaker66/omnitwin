import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { memoryBackend, withBackend, type CacheBackend, type CacheHandle } from "../idb-cache.js";
import type { NightRow } from "../night-kept.js";
import { createNightShelf } from "../night-shelf.js";

function row(id: string, order = id): NightRow {
  return {
    id, kind: "guest", leftAt: "2027-06-05T22:40:00.000Z", was: null, authorUserId: "elaine", venueId: "hall", day: "2027-06-05",
    at: "2027-06-05T22:41:00.000Z", order, sent: false, follows: null, refused: null, version: 0,
  };
}

const sent = (one: NightRow): NightRow => ({ ...one, sent: true });
const later = (leftAt: string) => (one: NightRow): NightRow => (one.kind === "guest" ? { ...one, leftAt } : one);

let device: CacheBackend;
/** What the device does with a write or a read from now on. */
let how: "answers" | "refuses" | "says nothing";
let waking: (() => void)[];

/** The device, as far as it is in the mood. What it was asked while it said nothing it does when it wakes. */
function moody(): CacheHandle<NightRow> {
  async function mood<T>(work: () => Promise<T>): Promise<T> {
    if (how === "refuses") throw new Error("full");
    if (how === "says nothing") await new Promise<void>((resolve) => { waking.push(resolve); });
    return work();
  }
  return withBackend<NightRow>({
    get: (key) => mood(() => device.get(key)),
    put: (key, value) => mood(() => device.put(key, value)),
    delete: (key) => mood(() => device.delete(key)),
    deleteIf: (key, matches) => mood(() => device.deleteIf(key, matches)),
    upsert: (key, compute) => mood(() => device.upsert(key, compute)),
    list: () => mood(() => device.list()),
    putUnless: (key, value, guardKey, refuse) => mood(async () => await device.putUnless?.(key, value, guardKey, refuse) ?? false),
  });
}

function wake(): void {
  how = "answers";
  for (const resolve of waking.splice(0)) resolve();
}

const stored = async (): Promise<readonly NightRow[]> => (await withBackend<NightRow>(device).list()).map((one) => one.stored.value);

beforeEach(() => {
  vi.useFakeTimers();
  device = memoryBackend();
  how = "answers";
  waking = [];
});

afterEach(() => { vi.useRealTimers(); });

describe("the shelf", () => {
  it("lists what is on the device in the order it was pressed, and passes over what another version of the page left", async () => {
    const store = moody();
    await store.put("b", row("b", "2"));
    await store.put("a", row("a", "3"));
    await store.put("c", row("c", "1"));
    await device.put("odd", { storedAt: "", value: { id: "odd", kind: "a later kind" } });
    const shelf = createNightShelf(store, () => undefined);
    expect(shelf.device()).toBe("reading");
    await shelf.read();
    expect(shelf.rows().map((one) => one.id)).toEqual(["c", "b", "a"]);
    expect(shelf.device()).toBe("keeps");
    expect((await device.list()).map((one) => one.key)).toContain("odd");
  });

  it("changes a row from what another tab has left of it", async () => {
    const [one, two] = [createNightShelf(moody(), () => undefined), createNightShelf(moody(), () => undefined)];
    await one.add(row("a"));
    await two.read();
    await two.change("a", sent);
    const now = await one.change("a", later("2027-06-05T22:55:00.000Z"));
    expect(now).toMatchObject({ sent: true, leftAt: "2027-06-05T22:55:00.000Z", version: 2 });
    expect(await stored()).toMatchObject([{ sent: true, version: 2 }]);
  });

  it("changes nothing that another tab has taken off, and does not bring it back", async () => {
    const [one, two] = [createNightShelf(moody(), () => undefined), createNightShelf(moody(), () => undefined)];
    await one.add(row("a"));
    await two.read();
    await two.settle("a");
    expect(await one.change("a", sent)).toBeNull();
    expect([one.rows(), await stored()]).toEqual([[], []]);
  });

  it("tells a row it took off from one that another tab had changed, and from one that was gone", async () => {
    const [one, two] = [createNightShelf(moody(), () => undefined), createNightShelf(moody(), () => undefined)];
    const [a, b, c] = [row("a"), row("b"), row("c")];
    for (const each of [a, b, c]) await one.add(each);
    await two.read();
    await two.change("b", sent);
    await two.settle("c");
    expect([await one.discard(a), await one.discard(b), await one.discard(c)]).toEqual(["off", "still-there", "not-here"]);
    expect(one.rows()).toMatchObject([{ id: "b", sent: true }]);
  });

  it("holds on the page what the device refuses, and puts it on the device when that has room again", async () => {
    const shelf = createNightShelf(moody(), () => undefined);
    await shelf.read();
    how = "refuses";
    await shelf.add(row("a"));
    expect([shelf.device(), [...shelf.onlyHere()]]).toEqual(["could-not-keep", ["a"]]);
    how = "answers";
    await shelf.change("a", sent);
    await vi.advanceTimersByTimeAsync(0);
    expect([shelf.device(), [...shelf.onlyHere()]]).toEqual(["keeps", []]);
    expect(await stored()).toMatchObject([{ sent: true }]);
  });

  it("waits a second for a device that says nothing, goes on without it, and hears it when it wakes", async () => {
    const changed = vi.fn();
    const shelf = createNightShelf(moody(), changed);
    await shelf.read();
    how = "says nothing";
    let done = false;
    const adding = shelf.add(row("a")).then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(900);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(200);
    await adding;
    expect([shelf.rows().length, shelf.device()]).toEqual([1, "could-not-keep"]);
    // Changed meanwhile on the page: what the device wakes to is what stands here.
    await shelf.change("a", sent);
    await shelf.change("a", later("2027-06-05T22:55:00.000Z"));
    changed.mockClear();
    wake();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await stored()).toMatchObject([{ sent: true, leftAt: "2027-06-05T22:55:00.000Z", version: 2 }]);
    expect(shelf.rows()).toMatchObject([{ version: 2 }]);
    expect(shelf.device()).toBe("keeps");
    expect(changed).toHaveBeenCalled();
  });

  it("does not bring back what was settled while the device said nothing", async () => {
    const shelf = createNightShelf(moody(), () => undefined);
    await shelf.read();
    how = "says nothing";
    const adding = shelf.add(row("a"));
    await vi.advanceTimersByTimeAsync(1_100);
    await adding;
    const settling = shelf.settle("a");
    await vi.advanceTimersByTimeAsync(1_100);
    await settling;
    wake();
    await vi.advanceTimersByTimeAsync(100);
    await shelf.read();
    expect([shelf.rows(), await stored()]).toEqual([[], []]);
  });

  it("does not show again what was settled while the device would not let it go, and asks it once more", async () => {
    const shelf = createNightShelf(moody(), () => undefined);
    await shelf.add(row("a"));
    how = "refuses";
    await shelf.settle("a");
    how = "answers";
    expect(await stored()).toHaveLength(1);
    await shelf.read();
    await vi.advanceTimersByTimeAsync(0);
    expect([shelf.rows(), await stored()]).toEqual([[], []]);
  });

  it("gives the device long to wake the first time, and says so when it has not", async () => {
    const store = moody();
    await store.put("a", row("a"));
    how = "says nothing";
    const shelf = createNightShelf(store, () => undefined);
    let done = false;
    const reading = shelf.read().then(() => { done = true; });
    await vi.advanceTimersByTimeAsync(9_000);
    expect([done, shelf.device()]).toEqual([false, "reading"]);
    await vi.advanceTimersByTimeAsync(1_100);
    await reading;
    expect(shelf.device()).toBe("unread");
    wake();
    await vi.advanceTimersByTimeAsync(0);
    expect([shelf.device(), shelf.rows().length]).toEqual(["keeps", 1]);
  });

  it("keeps a row that was added while a list was on its way", async () => {
    const shelf = createNightShelf(moody(), () => undefined);
    how = "says nothing";
    const reading = shelf.read();
    await vi.advanceTimersByTimeAsync(0);
    how = "answers";
    // The device answers the list it was asked for first, as it was then, after the new row is on it.
    const before = device.list();
    const list = device.list.bind(device);
    device.list = () => before;
    await shelf.add(row("a"));
    wake();
    await reading;
    device.list = list;
    expect(shelf.rows().map((one) => one.id)).toEqual(["a"]);
  });

  it("keeps a row as it was changed while a list was on its way", async () => {
    const shelf = createNightShelf(moody(), () => undefined);
    await shelf.add(row("a"));
    const before = device.list();
    how = "says nothing";
    const reading = shelf.read();
    await vi.advanceTimersByTimeAsync(0);
    how = "answers";
    await shelf.change("a", sent);
    const list = device.list.bind(device);
    device.list = () => before;
    wake();
    await reading;
    device.list = list;
    expect(shelf.rows()).toMatchObject([{ sent: true, version: 1 }]);
  });

  it("goes by the list that was asked for last, whichever comes last", async () => {
    await moody().put("x", row("x", "1"));
    const shelf = createNightShelf(moody(), () => undefined);
    const before = device.list();
    how = "says nothing";
    const reading = shelf.read();
    await vi.advanceTimersByTimeAsync(0);
    how = "answers";
    await shelf.add(row("b", "2"));
    // Another tab has had that one off since.
    await device.delete("x");
    await shelf.read();
    const list = device.list.bind(device);
    device.list = () => before;
    wake();
    await reading;
    device.list = list;
    expect(shelf.rows().map((one) => one.id)).toEqual(["b"]);
  });

  it("no longer says of a row that it goes with the page once the device has taken it after all", async () => {
    const shelf = createNightShelf(moody(), () => undefined);
    await shelf.read();
    how = "says nothing";
    const adding = shelf.add(row("a"));
    await vi.advanceTimersByTimeAsync(1_100);
    await adding;
    expect([shelf.device(), [...shelf.onlyHere()]]).toEqual(["could-not-keep", ["a"]]);
    wake();
    await vi.advanceTimersByTimeAsync(0);
    expect([shelf.device(), [...shelf.onlyHere()]]).toEqual(["keeps", []]);
  });

  it("has a row off the device that was settled while the device was still writing it", async () => {
    const shelf = createNightShelf(moody(), () => undefined);
    await shelf.read();
    how = "says nothing";
    const adding = shelf.add(row("a"));
    await vi.advanceTimersByTimeAsync(1_100);
    await adding;
    how = "refuses";
    await shelf.settle("a");
    wake();
    await vi.advanceTimersByTimeAsync(0);
    expect([shelf.rows(), await stored()]).toEqual([[], []]);
  });

  it("does not say that a row is off where the device gave no answer", async () => {
    const shelf = createNightShelf(moody(), () => undefined);
    const one = row("a");
    await shelf.add(one);
    how = "says nothing";
    const taking = shelf.discard(one);
    await vi.advanceTimersByTimeAsync(12_000);
    expect(await taking).toBe("still-there");
    expect(shelf.rows().map((each) => each.id)).toEqual(["a"]);
  });

  it("says that nothing outlasts the page where the browser has no storage", async () => {
    const shelf = createNightShelf(withBackend<NightRow>(memoryBackend(), false), () => undefined);
    await shelf.read();
    await shelf.add(row("a"));
    await shelf.change("a", sent);
    expect([shelf.device(), [...shelf.onlyHere()], shelf.rows().map((one) => one.sent)]).toEqual(["keeps-nothing", ["a"], [true]]);
    await shelf.settle("a");
    expect(shelf.rows()).toEqual([]);
  });
});
