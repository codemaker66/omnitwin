import { describe, expect, it } from "vitest";
import { NOBODY, scopeOf } from "../../core/records/scope.js";
import { heldForPerson, removeCleanCopiesOf } from "../../core/records/sign-out.js";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import { briefOf, documentOf, piece } from "../../model/protocol/made-up.js";
import { VENUE } from "../../model/protocol/server.js";
import { atEveryWrite, Device } from "../../model/records/device.js";
import { DeviceError } from "../../ports/index.js";
import { edit, Page, recordOf, SAVED } from "./a-page.js";

const PLACED = documentOf(piece(1), piece(2));
const plan = (count: number): string => `b0000000-0000-4000-8000-${String(count).padStart(12, "0")}`;
const at = (count: number, person = "anna"): ReturnType<typeof scopeOf> => scopeOf(person, VENUE.id, plan(count));

/** One plan of Anna's in each state a copy can be in. */
function everyKind(): Device {
  const device = new Device();
  const page = new Page(device);
  const placed = (count: number, more: Partial<BridgeRecordV1> = {}): ReturnType<Page["start"]> => {
    page.place(PLACED, {}, at(count));
    page.records.write(at(count), { ...recordOf(PLACED), ...more });
    return page.start({ scope: at(count) });
  };
  const note = { id: "one", at: SAVED, until: "2027-01-23T09:30:00.000Z", why: "mine" } as const;
  placed(1);
  edit(placed(2));
  placed(3).write("list", "Ada, Grace");
  placed(4, { setAside: [note] });
  placed(5);
  device.kept.set(`vv:bridge:1:${at(5).id}/bridge/base`, "{\"v\":2}");
  placed(6, { unanswered: [{ saveId: "s", expectedRevision: 7, digest: "d", texts: [], chosen: false }] });
  placed(7, { choice: { revision: 8, digest: "d" } });
  placed(8, { dropped: { any: true, texts: [] } });
  placed(9, { personDecides: true });
  placed(10);
  device.kept.set(`vv:bridge:1:${at(10).id}/studio/room`, "not a room");
  placed(11);
  device.kept.set(`vv:bridge:1:${at(11).id}/bridge/journal`, "{\"v\":2}");
  placed(12, { base: null });
  placed(13);
  device.kept.delete(`vv:bridge:1:${at(13).id}/studio/room`);
  edit(placed(14, { setAside: [note] }));
  page.start({ scope: at(14) }).write("cards", "Ada at 1");
  placed(15, { personDecides: "opened" });
  return device;
}
const HELD = [
  [2, "unsent-work"], [3, "device-only-records"], [4, "set-aside"], [5, "unreadable"], [6, "unsent-work"], [7, "unsent-work"], [8, "unsent-work"], [9, "unsent-work"],
  [10, "unreadable"], [11, "unreadable"], [12, "unsent-work"], [14, "unsent-work"], [14, "device-only-records"], [14, "set-aside"], [15, "unsent-work"],
].map(([count, why]) => ({ planId: plan(Number(count)), why }));

const under = (device: Device, count: number): readonly string[] => [...device.kept.keys()].flatMap((key) => {
  const prefix = `vv:bridge:1:${at(count).id}/`;
  return key.startsWith(prefix) ? [key.slice(prefix.length)] : [];
}).sort();

describe("the sign-out of the web application", () => {
  it("is told before the act what this device holds that is nowhere else, by plan and by reason, and nothing is changed by the question", () => {
    const device = everyKind();
    const before = [...device.kept];
    expect(heldForPerson(device.tab(), "anna")).toEqual(HELD);
    expect([...device.kept]).toEqual(before);
  });

  it("takes every copy away that has nothing unsent in it, with the bridge's record of it, and leaves everything else as it was", () => {
    const device = everyKind();
    const before = new Map(device.kept);
    expect(removeCleanCopiesOf(device.tab(), "anna")).toEqual({ removed: 4, kept: HELD });
    expect([under(device, 1), under(device, 13), under(device, 3), under(device, 4)]).toEqual([[], [], ["studio/list"], ["bridge/base"]]);
    for (const [key, text] of device.kept) if (!key.startsWith(`vv:bridge:1:${at(4).id}/`)) expect(text, key).toBe(before.get(key));
    for (const count of [2, 5, 6, 7, 8, 9, 10, 11, 12, 14]) expect(under(device, count), String(count)).toEqual([...before.keys()].flatMap((key) => (key.startsWith(`vv:bridge:1:${at(count).id}/`) ? [key.slice(`vv:bridge:1:${at(count).id}/`.length)] : [])).sort());
  });

  it("what was reported before is what is kept after, and a second sign-out finds nothing more to take", () => {
    const device = everyKind();
    const told = heldForPerson(device.tab(), "anna");
    expect(removeCleanCopiesOf(device.tab(), "anna").kept).toEqual(told);
    expect(heldForPerson(device.tab(), "anna")).toEqual(told);
    expect(removeCleanCopiesOf(device.tab(), "anna")).toEqual({ removed: 0, kept: told });
  });

  it("a version set aside is still found when they sign in here again, though the copy beside it is gone", () => {
    const device = everyKind();
    removeCleanCopiesOf(device.tab(), "anna");
    const { bridge, copy } = new Page(device).look(at(4));
    expect([bridge.kind === "record" ? [bridge.record.setAside.length, bridge.record.base] : bridge, copy]).toEqual([[1, null], { kind: "fault", fault: "room-missing" }]);
  });

  it("somebody else's records, and the ones of nobody signed in, are neither read, counted nor touched", () => {
    const device = everyKind();
    const page = new Page(device);
    for (const person of ["ben", "ann", "anna2", NOBODY]) page.place(PLACED, {}, at(1, person)).start({ scope: at(1, person) }).write("list", person);
    const others = [...device.kept].filter(([key]) => !key.startsWith("vv:bridge:1:anna/"));
    const read: string[] = [];
    const tab = device.tab();
    const watched = new Proxy(tab, { get: (own, name) => {
      const value: unknown = Reflect.get(own, name, own);
      return typeof value === "function" ? (...args: readonly string[]): unknown => { if (name === "get") read.push(args[1] ?? ""); return Reflect.apply(value, own, args) as unknown; } : value;
    } });
    expect(heldForPerson(watched, "anna")).toEqual(HELD);
    removeCleanCopiesOf(watched, "anna");
    expect([...device.kept].filter(([key]) => !key.startsWith("vv:bridge:1:anna/"))).toEqual(others);
    expect(read.filter((key) => !key.startsWith("vv:bridge:1:anna/"))).toEqual(["vv:bridge:1:journal", "vv:bridge:1:person"]);
    // Nor what a guest list says: that it is there is what counts.
    expect(read.filter((key) => key.endsWith("/studio/list") || key.endsWith("/studio/cards"))).toEqual([]);
    expect([heldForPerson(tab, "ben").length, heldForPerson(tab, "nobody we know")]).toEqual([1, []]);
  });

  it("what the event is goes with its plan, and what they wrote down for themselves beside it stays; a copy with an event of theirs, under a plan whose own they are not given, stays whole", () => {
    const device = new Device();
    const page = new Page(device);
    const eventOf = (more: Readonly<Record<string, unknown>>): string => JSON.stringify({ plan: { draftId: "", entries: [], date: "", guests: "", title: "", notes: "", questions: "", exclusive: false, ...more }, stops: [], linen: true, reduced: null });
    const withEvent = { ...PLACED, brief: briefOf({ title: "Mary Smith's dinner" }) };
    const event = (count: number, more: Readonly<Record<string, unknown>>): void => {
      const now = JSON.parse(page.kept("event", at(count)) ?? eventOf({})) as { readonly plan: object };
      page.start({ scope: at(count) }).write("event", JSON.stringify({ ...now, plan: { ...now.plan, ...more } }));
    };
    page.place(withEvent, {}, at(1)).place(withEvent, {}, at(2)).place(PLACED, { withheld: ["brief"] }, at(3)).place(withEvent, {}, at(4)).place(withEvent, {}, at(5)).place(PLACED, { withheld: ["brief"] }, at(6));
    event(2, { notes: "Ask the band" });
    event(3, { title: "Our dinner" });
    event(4, { title: "Our dinner" });
    device.kept.set(`vv:bridge:1:${at(5).id}/studio/event`, "not an event");
    const told = [[2, "device-only-records"], [3, "device-only-records"], [4, "unsent-work"], [5, "unreadable"]].map(([count, why]) => ({ planId: plan(Number(count)), why }));
    expect(heldForPerson(device.tab(), "anna")).toEqual(told);
    const before = new Map(device.kept);
    expect(removeCleanCopiesOf(device.tab(), "anna")).toEqual({ removed: 3, kept: told });
    expect([1, 2, 6].map((count) => under(device, count))).toEqual([[], ["studio/event"], []]);
    const left = page.kept("event", at(2)) ?? "";
    expect([left.includes("Ask the band"), left.includes("Mary Smith")]).toEqual([true, false]);
    for (const [key, text] of device.kept) if (!key.startsWith(`vv:bridge:1:${at(2).id}/`)) expect(text, key).toBe(before.get(key));
    expect([3, 4, 5].map((count) => under(device, count))).toEqual([3, 4, 5].map((count) => [...before.keys()].flatMap((key) => (key.startsWith(`vv:bridge:1:${at(count).id}/`) ? [key.slice(`vv:bridge:1:${at(count).id}/`.length)] : [])).sort()));
    expect(removeCleanCopiesOf(device.tab(), "anna")).toEqual({ removed: 0, kept: told });
  });

  it("which plan they began last stays, as an id and no more: they find it again when they are back", () => {
    const device = everyKind(), page = new Page(device);
    const begun = { planId: at(1).layout, at: "2026-12-24T12:00:00.000Z", workedAt: "2026-12-24T13:00:00.000Z" };
    page.records.begunAre("anna", [begun]);
    removeCleanCopiesOf(device.tab(), "anna");
    expect([page.records.begun("anna"), page.records.begun("ben")]).toEqual([[begun], []]);
  });

  it("whoever sits down next is not taken for them while the sign-in library says nothing, and somebody else who was named here since stays named", () => {
    const device = everyKind();
    const page = new Page(device);
    page.records.rememberPerson("anna");
    removeCleanCopiesOf(device.tab(), "anna");
    expect(page.records.lastPerson()).toBeNull();
    page.records.rememberPerson("ben");
    removeCleanCopiesOf(device.tab(), "anna");
    expect(page.records.lastPerson()).toBe("ben");
  });

  it("on a device that fails at any write, each copy is there whole or gone whole, and one that could not go is said to be here still", () => {
    const device = new Device();
    new Page(device).place(PLACED, {}, at(1)).place(PLACED, {}, at(2));
    for (const { answer, device: after, write, trouble, threw } of atEveryWrite(device, (tab) => removeCleanCopiesOf(tab, "anna"))) {
      const name = `${trouble} at write ${String(write)}`;
      const { refuses } = after;
      after.refuses = false;
      const here = [1, 2].filter((count) => new Page(after).look(at(count)).copy !== null);
      for (const count of here) expect(new Page(after).look(at(count)), name).toMatchObject({ bridge: { kind: "record" }, copy: { kind: "document" } });
      expect(threw, name).toBeNull();
      if (answer === undefined) continue;
      const said = answer.kept.map(({ planId, why }) => [planId, why]);
      expect(answer.removed + said.length, name).toBe(2);
      // Of one that went as the device stopped answering nobody can say so: it is said to be here.
      for (const count of here) expect(said, name).toContainEqual([plan(count), "not-removed"]);
      if (!refuses) expect(answer.removed, name).toBe(2 - here.length);
    }
  });

  it("a device that gives nothing back is not said to be empty", () => {
    const device = everyKind();
    device.refuses = true;
    expect(() => heldForPerson(device.tab(), "anna")).toThrow(DeviceError);
    expect(() => removeCleanCopiesOf(device.tab(), "anna")).toThrow(DeviceError);
  });
});
