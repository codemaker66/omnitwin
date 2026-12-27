import { describe, expect, it } from "vitest";
import { deviceKey } from "../../core/records/scope.js";
import { documentOf, piece } from "../../model/protocol/made-up.js";
import { Device } from "../../model/records/device.js";
import { ANNAS, DAY, edit, Page, recordOf, refusal, SAVED } from "./a-page.js";

// ---------------------------------------------------------------------------
// Records with a day of their own (the interface, 4.4): a guest list goes when
// it was said to go, whichever plan is opened then, and nothing else does.
// ---------------------------------------------------------------------------

const PLACED = documentOf(piece(1), piece(2));
const BENS = { ...ANNAS, id: ANNAS.id.replace("anna", "ben"), person: "ben" };
const NOW = Date.parse(SAVED);
const TOMORROW = NOW + DAY;
const answered = (at: number) => recordOf(PLACED, { checkedAt: new Date(at).toISOString() });

/** Anna's plan and Ben's, each with a guest list that goes tomorrow and other records that do not. */
function withLists(): Device {
  const device = new Device();
  for (const scope of [ANNAS, BENS]) {
    const store = new Page(device).place(PLACED, {}, scope).start({ scope });
    store.write("list", "Ada, Grace", { expires: TOMORROW });
    store.write("market/a", "stalls", { expires: TOMORROW + 1 });
    store.write("event", "dinner");
  }
  return device;
}
/** Opened at this time of the device's, and after an answer that said the time, when there was one. */
function opened(device: Device, wall: number, server: number | null = null, more: Partial<{ readonly before: (page: Page) => void }> = {}): { readonly page: Page; readonly store: ReturnType<Page["start"]> } {
  const page = new Page(device);
  page.wall = wall;
  if (server !== null) page.records.write(ANNAS, answered(server));
  more.before?.(page);
  return { page, store: page.start() };
}
const names = (device: Device): readonly (readonly string[])[] => [ANNAS, BENS].map((scope) => ["list", "market/a", "event", "room"].filter((name) => device.kept.has(deviceKey(scope, "studio", name))));

describe("a record with a day of its own", () => {
  it("goes at the first opening on or after that moment, under every plan on this device and whoever's it is; the rest stays", () => {
    const device = withLists();
    const all = ["list", "market/a", "event", "room"];
    opened(device, TOMORROW - 1);
    expect(names(device)).toEqual([all, all]);
    const { page, store } = opened(device, TOMORROW);
    expect([names(device), store.read("list"), page.told]).toEqual([[all.slice(1), all.slice(1)], null, []]);
    opened(device, TOMORROW + 1);
    expect(names(device)).toEqual([all.slice(2), all.slice(2)]);
    expect([...device.kept.keys()].filter((key) => key.includes("expires"))).toEqual([]);
  });

  it("goes by the server's time once this page has had an answer: a device set ahead takes nothing early, and one set back keeps nothing longer", () => {
    const ahead = withLists();
    opened(ahead, TOMORROW + 40 * DAY, TOMORROW - DAY / 2);
    expect(names(ahead)[0]).toContain("list");
    const back = withLists();
    opened(back, NOW - 40 * DAY, TOMORROW);
    expect(names(back)[0]).not.toContain("list");
    // The time goes on after the answer.
    const waited = withLists();
    opened(waited, TOMORROW + 40 * DAY, TOMORROW - 5000, { before: (page) => { page.passed += 5000; } });
    expect(names(waited)[0]).not.toContain("list");
  });

  it("a record read off the device is no answer: until one comes, the device's own clock decides", () => {
    const device = withLists();
    opened(device, TOMORROW + DAY, null, { before: (page) => {
      const { bridge } = page.look();
      if (bridge.kind === "record") page.records.write(ANNAS, { ...bridge.record, personDecides: true });
    } });
    expect(names(device)[0]).not.toContain("list");
  });

  it("is taken without anybody reading what it says", () => {
    const device = withLists();
    const page = new Page(device);
    page.wall = TOMORROW;
    const read: (string | null)[] = [];
    const get = page.tab.get.bind(page.tab);
    page.tab.get = (area, key) => {
      const text = get(area, key);
      if (key.endsWith("/studio/list")) read.push(text);
      return text;
    };
    page.records.openStore({ scope: { ...ANNAS, id: "somebody/else/s/plan" }, held: { token: "", ids: [] }, readOnly: () => false, onCommit: () => undefined, onKeptOn: () => undefined, onOtherTab: () => undefined, onSaid: () => undefined });
    expect(names(device)).toEqual([["market/a", "event", "room"], ["market/a", "event", "room"]]);
    // Asked for only after it had gone, to see that it has.
    expect([...new Set(read)]).toEqual([null]);
  });

  it("has the day it was last written with: later, sooner, or none", () => {
    const device = withLists();
    const { store } = opened(device, NOW);
    store.write("list", "Ada, Grace", { expires: TOMORROW + 5 * DAY });
    store.write("market/a", "stalls, more");
    expect(store.write("list", "Ada, Grace", { expires: TOMORROW + 5 * DAY })).toEqual({ durable: true, names: [], joined: false });
    opened(device, TOMORROW + 5 * DAY - 1);
    expect(names(device)[0]).toEqual(["list", "market/a", "event", "room"]);
    opened(device, TOMORROW + 5 * DAY);
    expect(names(device)[0]).toEqual(["market/a", "event", "room"]);
  });

  it("a moment that is no whole one is never early, and what is no moment is no day", () => {
    const device = withLists();
    const { store } = opened(device, NOW);
    store.write("list", "1", { expires: TOMORROW + 0.25 });
    store.write("market/a", "2", { expires: Number.NaN });
    store.write("cards", "3", { expires: Number.POSITIVE_INFINITY });
    opened(device, TOMORROW);
    expect(names(device)[0]).toContain("list");
    opened(device, TOMORROW + 1);
    expect([names(device)[0], device.kept.has(deviceKey(ANNAS, "studio", "cards"))]).toEqual([["market/a", "event", "room"], true]);
    // Nor is a text no store of ours writes: the record stays rather than go too soon.
    for (const text of ["", " 1", "-1", "1e3", "soon"]) {
      device.kept.set(deviceKey(ANNAS, "bridge", "expires/market/a"), text);
      opened(device, TOMORROW + DAY);
      expect(names(device)[0], text).toContain("market/a");
    }
  });
});

describe("what never goes by age", () => {
  it("unsent work, however old and whatever day it was written with; nor the bridge's own record of it, nor another's", () => {
    const device = withLists();
    const { page, store } = opened(device, NOW);
    edit(store);
    store.write("room", (store.read("room") ?? "").replace("\"rev\":3", "\"rev\":4"), { expires: NOW - DAY });
    store.write("count", "{\"n\":4}", { expires: NOW - DAY });
    const room = page.kept("room");
    // No day is even written down for what is sent. And were there one, by whatever hand, it would not count.
    expect(["room", "count"].map((name) => device.kept.has(deviceKey(ANNAS, "bridge", `expires/${name}`)))).toEqual([false, false]);
    device.kept.set(deviceKey(ANNAS, "bridge", "expires/room"), "1");
    device.kept.set(deviceKey(ANNAS, "bridge", "expires/people"), "1");
    device.kept.set(deviceKey(ANNAS, "studio", "people"), "one that is not agreed goes on its day like the others of its kind");
    const { page: later } = opened(device, NOW + 4000 * DAY, NOW + 4000 * DAY);
    expect([later.kept("room"), later.kept("count"), later.look().bridge.kind, new Page(device).look(BENS).copy?.kind]).toEqual([room, "{\"n\":4}", "record", "document"]);
    expect(later.kept("people")).toBeNull();
  });

  it("a record on a plan that can only be looked at still goes on its day, and one that only this tab holds goes at the opening too", () => {
    const device = withLists();
    device.room = 1;
    const page = new Page(device);
    page.wall = TOMORROW;
    page.records.write(ANNAS, { ...answered(NOW - 1), choice: { revision: 8, digest: "another" } });
    expect(page.look().keptOn).toBe("tab");
    const store = page.start({ readOnly: () => true });
    expect([store.read("list"), store.read("event"), refusal(() => store.write("list", "x"))]).toEqual([null, "dinner", "read-only"]);
  });
});
