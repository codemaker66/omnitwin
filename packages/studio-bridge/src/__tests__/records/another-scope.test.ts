import { describe, expect, it } from "vitest";
import { bringAlong, sentForNobody } from "../../core/protocol/perform.js";
import { deviceKey, NOBODY, scopeOf, type Scope } from "../../core/records/scope.js";
import { documentOf, piece, PLAN } from "../../model/protocol/made-up.js";
import { VENUE } from "../../model/protocol/server.js";
import { atEveryWrite, Device } from "../../model/records/device.js";
import { DeviceError } from "../../ports/index.js";
import { ANNAS, DAY, edit, Page, recordOf, SAVED } from "./a-page.js";

// ---------------------------------------------------------------------------
// What was made here with nobody signed in, opened by somebody who is (contract,
// row 60): a copy, whole or not at all, and what it was made from stays.
// ---------------------------------------------------------------------------

const NOBODYS = scopeOf(NOBODY, VENUE.id, PLAN);
const PLACED = documentOf(piece(1), piece(2));
const OLDER = documentOf(piece(3));
const LAST = Date.parse(SAVED) + 30 * DAY;

/** A plan with a change in it, a guest list and a version set aside, all of nobody's. */
async function worked(): Promise<{ readonly device: Device; readonly page: Page; readonly room: string | null }> {
  const device = new Device();
  const page = new Page(device).place(PLACED, {}, NOBODYS);
  const store = page.start({ scope: NOBODYS });
  edit(store);
  store.write("list", "Ada, Grace", { expires: LAST });
  store.end();
  const note = { id: "one", at: SAVED, until: "2027-01-23T09:30:00.000Z", why: "mine" as const };
  expect(await page.records.setAside(NOBODYS, note, { kind: "copy" })).not.toBeNull();
  page.records.write(NOBODYS, { ...recordOf(PLACED), setAside: [note] });
  return { device, page, room: page.kept("room", NOBODYS) };
}
const GIVEN = { plan: "of the work", rest: null, later: true } as const;
const PLAN_ALONE = { plan: true, given: GIVEN } as const;
const REST = { plan: false, given: { plan: null, rest: "of the rest", later: false } } as const;
const SLOT = "46182ec0-35de-4218-a8dd-000000000100";
const newId = (): string => "90000000-0000-4000-8000-000000000099";
/** As Studio writes them. */
const head = { version: 1, planId: SLOT, revision: 9, eventDate: null, updatedAt: SAVED };
const cards = (...names: readonly (readonly [number, string])[]): string => JSON.stringify({ ...head, entries: names.map(([seat, name]) => ({ tableId: "10000000-0000-4000-8000-000000000001", seatId: `20000000-0000-4000-8000-${String(seat).padStart(12, "0")}`, name })) });
const marks = (page: Page): readonly [string, string] => [page.look(NOBODYS).mark, page.look().mark];
const lastDay = (page: Page, scope: Scope): string | null => page.device.kept.get(deviceKey(scope, "bridge", "expires/list")) ?? null;
const idsAside = async (page: Page, scope = ANNAS): Promise<readonly string[]> => (await page.records.versionsAside(scope)).map(({ id }) => id);

describe("work of nobody's, opened by somebody", () => {
  it("the plan alone: a copy in place of what stood there, none of it sent before they say so, and all of it still where it was", async () => {
    const { page, room } = await worked();
    page.place(OLDER);
    const before = page.look(NOBODYS);
    expect(page.records.bringInto(NOBODYS, ANNAS, PLAN_ALONE, marks(page))).toBe(true);
    expect([page.kept("room"), page.kept("list"), page.look().copy]).toEqual([room, null, before.copy]);
    expect(page.look().bridge).toMatchObject({ kind: "record", record: { personDecides: "opened", unanswered: [], setAside: [], fromNobody: GIVEN } });
    expect([page.look(NOBODYS), page.kept("list", NOBODYS)]).toEqual([before, "Ada, Grace"]);
  });

  it("the plan alone, over versions that they have set aside: those stay named", async () => {
    const { page } = await worked();
    page.place(OLDER);
    const mine = { id: "mine", at: SAVED, until: "2027-01-24T09:30:00.000Z", why: "mine" as const };
    page.records.write(ANNAS, { ...recordOf(OLDER), setAside: [mine] });
    expect(page.records.bringInto(NOBODYS, ANNAS, PLAN_ALONE, marks(page))).toBe(true);
    expect(page.look().bridge).toMatchObject({ record: { setAside: [{ id: "mine" }] } });
  });

  it("a save of its maker's that nobody has answered: it is still theirs to hear of, and its words may have been on the server", async () => {
    const { page } = await worked();
    const save = { saveId: "a save", expectedRevision: 1, digest: "of it", texts: [{ id: "a piece", field: "label" as const, text: "Mary Smith" }], chosen: false };
    page.records.write(NOBODYS, { ...recordOf(PLACED), unanswered: [save], dropped: { any: true, texts: [{ id: "a piece", field: "notes" as const, text: "Nut allergy" }] } });
    expect(page.records.bringInto(NOBODYS, ANNAS, PLAN_ALONE, marks(page))).toBe(true);
    expect(page.look().bridge).toMatchObject({ record: { unanswered: [], dropped: { any: false, texts: [{ field: "notes", text: "Nut allergy" }, { field: "label", text: "Mary Smith" }] } } });
    expect(page.look(NOBODYS).bridge).toMatchObject({ record: { unanswered: [save] } });
  });

  it("what is beside the plan: the versions it names, and the guest list where they have none, and one that they have stays", async () => {
    for (const has of [false, true]) {
      const { page } = await worked();
      page.place(OLDER);
      const own = page.look();
      if (has) page.start().write("list", "Their own");
      const mine = { id: "mine", at: SAVED, until: "2027-01-24T09:30:00.000Z", why: "mine" as const };
      page.records.write(ANNAS, { ...recordOf(OLDER), setAside: [mine] });
      const before = page.look(NOBODYS);
      expect(page.records.bringInto(NOBODYS, ANNAS, REST, marks(page))).toBe(true);
      expect([page.kept("list"), page.look().copy]).toEqual([has ? "Their own" : "Ada, Grace", own.copy]);
      // It goes on the same day as the one it was copied from: opening it buys it no time.
      expect([lastDay(page, ANNAS), lastDay(page, NOBODYS)]).toEqual([has ? null : String(LAST), String(LAST)]);
      expect(page.look().bridge).toMatchObject({ record: { personDecides: false, setAside: [{ id: "mine" }, { id: "one" }], fromNobody: REST.given } });
      expect([page.look(NOBODYS), page.kept("list", NOBODYS)]).toEqual([before, "Ada, Grace"]);
    }
  });

  it("the guests: to somebody with none of their own as they are, and beside those of somebody who has some, each at the seat that was theirs here first", async () => {
    for (const has of [false, true]) {
      const { page } = await worked();
      page.start({ scope: NOBODYS }).write("cards", cards([1, "Isla Munro"], [2, "Rory Baird"]));
      page.place(OLDER);
      if (has) page.start().write("cards", cards([1, "Ewan Reid"]));
      const before = [page.look(NOBODYS), page.kept("cards", NOBODYS)];
      expect(page.records.bringInto(NOBODYS, ANNAS, { ...REST, guests: { slot: SLOT, newId } }, marks(page))).toBe(true);
      const { here, record } = page.records.guests(ANNAS, SLOT);
      if (here === "guests-unreadable") throw new Error("They can be read");
      expect([here.cards.map(({ guestName }) => guestName).sort(), here.waiting.map(({ guestName }) => guestName)]).toEqual(has ? [["Ewan Reid", "Rory Baird"], ["Isla Munro"]] : [["Isla Munro", "Rory Baird"], []]);
      // Nobody has said of these that they may be kept with the plan.
      expect(record.kind === "record" ? record.record.yes : null).toBeNull();
      expect([page.look(NOBODYS), page.kept("cards", NOBODYS)]).toEqual(before);
    }
  });

  it("guests that cannot be read are left where they are, and those of the person stay as they were", async () => {
    const { page } = await worked();
    page.start({ scope: NOBODYS }).write("cards", "of a later planner");
    page.place(OLDER);
    page.start().write("cards", cards([1, "Ewan Reid"]));
    const own = page.kept("cards");
    expect(page.records.bringInto(NOBODYS, ANNAS, { ...REST, guests: { slot: SLOT, newId } }, marks(page))).toBe(true);
    expect([page.kept("cards"), page.kept("cards", NOBODYS)]).toEqual([own, "of a later planner"]);
  });

  it("a version that they have already is not named twice", async () => {
    const { page } = await worked();
    page.place(OLDER);
    for (let press = 0; press < 2; press += 1) expect(page.records.bringInto(NOBODYS, ANNAS, REST, marks(page))).toBe(true);
    expect(page.look().bridge.kind === "record" ? page.look().bridge : null).toMatchObject({ record: { setAside: [{ id: "one" }] } });
    const { bridge } = page.look();
    expect(bridge.kind === "record" ? bridge.record.setAside.length : 0).toBe(1);
  });

  it("what is beside the plan, to somebody with no copy of the plan here: their record names the versions, and holds no plan", async () => {
    const { page, room } = await worked();
    expect(page.records.bringInto(NOBODYS, ANNAS, REST, marks(page))).toBe(true);
    expect([page.kept("room"), page.kept("room", NOBODYS)]).toEqual([null, room]);
    expect(page.look().bridge).toMatchObject({ kind: "record", record: { base: null, unanswered: [], dropped: { any: false, texts: [] }, setAside: [{ id: "one" }] } });
  });

  it("not where either has changed since it was looked at", async () => {
    for (const changes of [NOBODYS, ANNAS]) {
      const { page } = await worked();
      page.place(OLDER);
      const over = marks(page);
      edit(page.start({ scope: changes }));
      const stood = [page.kept("room"), page.kept("room", NOBODYS)];
      expect(page.records.bringInto(NOBODYS, ANNAS, PLAN_ALONE, over)).toBe(false);
      expect([page.kept("room"), page.kept("room", NOBODYS)]).toEqual(stood);
    }
  });

  it("on a device that fails or dies at any write: nobody's work is there as it was, and they have their own copy whole, or that one", async () => {
    const { device, page } = await worked();
    page.place(OLDER);
    const [work, own] = [page.look(NOBODYS), page.look().copy];
    const met = atEveryWrite(device, (tab) => {
      const one = new Page(device, tab);
      return one.records.bringInto(NOBODYS, ANNAS, PLAN_ALONE, marks(one));
    });
    expect(met.length).toBeGreaterThan(4);
    for (const { answer, device: after, write, trouble } of met) {
      const name = `${trouble} at write ${String(write)}`;
      after.refuses = false;
      const next = new Page(after);
      const [theirs, nobodys] = [next.look(), next.look(NOBODYS)];
      expect([nobodys.copy, nobodys.bridge, next.kept("list", NOBODYS)], name).toEqual([work.copy, work.bridge, "Ada, Grace"]);
      expect([own, work.copy], name).toContainEqual(theirs.copy);
      if (answer === true) expect(theirs.copy, name).toEqual(work.copy);
      // Theirs with that work in it says so, so that nothing of it goes out unasked.
      if (theirs.bridge.kind === "record" && JSON.stringify(theirs.copy) === JSON.stringify(work.copy)) expect(theirs.bridge.record.personDecides, name).toBe("opened");
    }
  });

  it("the versions that are asked for are there for both, no other one is, and none is left half where the store takes no more", async () => {
    const { page } = await worked();
    const two = { id: "two", at: SAVED, until: "2027-01-23T09:30:00.000Z", why: "mine" as const };
    expect(await page.records.setAside(NOBODYS, two, { kind: "copy" })).not.toBeNull();
    expect(await page.records.copyAside(NOBODYS, ANNAS, ["one"])).toBe(true);
    expect([await idsAside(page), [...await idsAside(page, NOBODYS)].sort()]).toEqual([["one"], ["one", "two"]]);
    const { device, page: another } = await worked();
    device.largeStore = "refuses";
    expect(await another.records.copyAside(NOBODYS, ANNAS, ["one"])).toBe(false);
    device.largeStore = "keeps";
    expect([await idsAside(another), await idsAside(another, NOBODYS)]).toEqual([[], ["one"]]);
  });

  it("the versions themselves come with what is beside the plan, to be asked about when one is brought back, and not with the plan", async () => {
    for (const plan of [true, false]) {
      const { page } = await worked();
      page.place(OLDER);
      const before = { from: NOBODYS, plan, rest: true, versions: ["one"], given: plan ? GIVEN : REST.given, over: marks(page) };
      const { base } = recordOf(OLDER);
      if (base === null) throw new Error("A copy that was read has its base");
      expect(await bringAlong(page.records, { type: "bring-along", to: ANNAS, before, server: base }, newId)).toEqual({ type: "brought-along", ok: true });
      expect([await idsAside(page), await idsAside(page, NOBODYS)], plan ? "the plan" : "the rest").toEqual([plan ? [] : ["one"], ["one"]]);
      for (const version of await page.records.versionsAside(ANNAS)) expect(version.record.personDecides).toBe("opened");
      for (const version of await page.records.versionsAside(NOBODYS)) expect(version.record.personDecides).not.toBe("opened");
    }
  });

  it("a version that could not be written anew for them does not count as come: nothing beside the plan comes, and the press says so", async () => {
    const { page } = await worked();
    page.place(OLDER);
    const { base } = recordOf(OLDER);
    if (base === null) throw new Error("A copy that was read has its base");
    const own = page.look();
    const put = page.tab.large.put.bind(page.tab.large);
    let writes = 0;
    Object.assign(page.tab.large, { put: async (key: string, text: string): Promise<void> => {
      writes += 1;
      if (writes === 2) throw new DeviceError("full");
      await put(key, text);
    } });
    const before = { from: NOBODYS, plan: false, rest: true, versions: ["one"], given: REST.given, over: marks(page) };
    expect(await bringAlong(page.records, { type: "bring-along", to: ANNAS, before, server: base }, newId)).toEqual({ type: "brought-along", ok: false });
    expect([page.look(), page.kept("list"), writes]).toEqual([own, null, 2]);
  });

  it("what was sent of it is noted with nobody's work, and on a full device it is left as it is, and does not move into this tab", async () => {
    for (const full of [false, true]) {
      const { device, page } = await worked();
      const before = page.look(NOBODYS);
      if (full) device.room = device.size();
      sentForNobody(page.records, { type: "sent-for-nobody", scope: ANNAS, texts: [{ id: "a piece", field: "label", text: "Mary Smith" }] });
      if (full) expect(page.look(NOBODYS)).toEqual(before);
      else expect(page.look(NOBODYS).bridge).toMatchObject({ record: { dropped: { texts: [{ text: "Mary Smith" }] } } });
      expect([...page.tab.own.keys()].filter((key) => key.includes(NOBODY))).toEqual([]);
    }
  });

  it("what the tab remembers for an undo is of the plan that stood there before, and goes with it; it stays where no plan comes", async () => {
    for (const brings of [PLAN_ALONE, REST]) {
      const { page } = await worked();
      const store = page.place(OLDER).start();
      store.tab.write("undo/room", "the rooms before");
      store.end();
      expect(page.records.bringInto(NOBODYS, ANNAS, brings, marks(page))).toBe(true);
      expect(page.start().tab.read("undo/room"), brings.plan ? "with the plan" : "without it").toBe(brings.plan ? null : "the rooms before");
    }
  });

  it("what stands beside the plan is known again as long as nothing of it changes", async () => {
    const { page } = await worked();
    const before = page.records.restOf(NOBODYS);
    edit(page.start({ scope: NOBODYS }));
    expect(page.records.restOf(NOBODYS)).toBe(before);
    page.start({ scope: NOBODYS }).write("list", "Ada, Grace, Alan");
    expect(page.records.restOf(NOBODYS)).not.toBe(before);
  });
});

describe("the copy of a plan that was to be made", () => {
  it("goes, with the bridge's record of it, and no other plan's does", async () => {
    const { page, room } = await worked();
    const to = scopeOf("anna", VENUE.id, "a0000000-0000-4000-8000-000000000001");
    page.place(OLDER, {}, to).place(PLACED);
    page.records.drop(to);
    expect([page.look(to).copy, page.look(to).bridge, page.look().copy?.kind, page.kept("room", NOBODYS)]).toEqual([null, { kind: "none" }, "document", room]);
  });
});
