import { describe, expect, it } from "vitest";
import { bringAlong } from "../../core/protocol/perform.js";
import { NOBODY, scopeOf } from "../../core/records/scope.js";
import { documentOf, piece, PLAN } from "../../model/protocol/made-up.js";
import { VENUE } from "../../model/protocol/server.js";
import { atEveryWrite, Device } from "../../model/records/device.js";
import { ANNAS, edit, Page, recordOf, SAVED } from "./a-page.js";

// ---------------------------------------------------------------------------
// What was made here with nobody signed in, brought to the person who made it,
// or shown to somebody who may not have (contract, row 60): whole, and never in
// neither place.
// ---------------------------------------------------------------------------

const NOBODYS = scopeOf(NOBODY, VENUE.id, PLAN);
const PLACED = documentOf(piece(1), piece(2));
const OLDER = documentOf(piece(3));

/** A plan with a change in it, a guest list and a version set aside, all of nobody's. */
async function worked(): Promise<{ readonly device: Device; readonly page: Page; readonly room: string | null }> {
  const device = new Device();
  const page = new Page(device).place(PLACED, {}, NOBODYS);
  const store = page.start({ scope: NOBODYS });
  edit(store);
  store.write("list", "Ada, Grace");
  store.end();
  const note = { id: "one", at: SAVED, until: "2027-01-23T09:30:00.000Z", why: "mine" as const };
  expect(await page.records.setAside(NOBODYS, note, { kind: "copy" })).not.toBeNull();
  page.records.write(NOBODYS, { ...recordOf(PLACED), setAside: [note] });
  return { device, page, room: page.kept("room", NOBODYS) };
}
const WHOLE = { plan: true, as: "theirs", digest: "of the work" } as const;
const marks = (page: Page): readonly [string, string] => [page.look(NOBODYS).mark, page.look().mark];

describe("work moved to the person who made it", () => {
  it("the plan's own records, the bridge's and the guest list go together, in place of what stood there, and nothing is left behind", async () => {
    const { page, room } = await worked();
    page.place(OLDER);
    const before = page.look(NOBODYS);
    expect(page.records.bringInto(NOBODYS, ANNAS, WHOLE, marks(page))).toBe(true);
    const now = page.look();
    expect([page.kept("room"), page.kept("list"), now.copy]).toEqual([room, "Ada, Grace", before.copy]);
    expect(now.bridge).toEqual({ kind: "record", record: { ...(before.bridge.kind === "record" ? before.bridge.record : {}), fromNobody: { digest: "of the work", kept: false } } });
    expect([page.look(NOBODYS).copy, page.look(NOBODYS).bridge, page.look(NOBODYS).names]).toEqual([null, { kind: "none" }, []]);
  });

  it("asked for by somebody who may not have made it: they have the plan alone, none of it is sent before they say so, and all of it stays where it was", async () => {
    const { page, room } = await worked();
    page.place(OLDER);
    const before = page.look(NOBODYS);
    expect(page.records.bringInto(NOBODYS, ANNAS, { plan: true, as: "opened", digest: "of the work" }, marks(page))).toBe(true);
    expect([page.kept("room"), page.kept("list")]).toEqual([room, null]);
    expect(page.look().bridge).toMatchObject({ kind: "record", record: { personDecides: "opened", setAside: [], fromNobody: { digest: "of the work", kept: false } } });
    expect([page.look(NOBODYS), page.kept("list", NOBODYS)]).toEqual([before, "Ada, Grace"]);
    // They have kept it, and it is saved: the rest is theirs, and nothing of the plan stays there.
    page.records.write(ANNAS, { ...recordOf(PLACED), fromNobody: { digest: "of the work", kept: true } });
    const own = page.look().copy;
    expect(page.records.bringInto(NOBODYS, ANNAS, { plan: false, as: "kept", digest: "of the work" }, marks(page))).toBe(true);
    expect([page.kept("list"), page.look().copy, page.look().bridge]).toMatchObject(["Ada, Grace", own, { record: { setAside: [{ id: "one" }], fromNobody: null } }]);
    expect([page.look(NOBODYS).copy, page.look(NOBODYS).bridge, page.look(NOBODYS).names]).toEqual([null, { kind: "none" }, []]);
  });

  it("asked for with no plan that waits: the guest list and the versions are there for both", async () => {
    const { page } = await worked();
    page.place(OLDER);
    const [before, own] = [page.look(NOBODYS), page.look().copy];
    expect(page.records.bringInto(NOBODYS, ANNAS, { plan: false, as: "opened", digest: "of the work" }, marks(page))).toBe(true);
    expect([page.kept("list"), page.look().copy, page.look().bridge]).toMatchObject(["Ada, Grace", own, { record: { setAside: [{ id: "one" }], fromNobody: { digest: "of the work" } } }]);
    expect([page.look(NOBODYS), page.kept("list", NOBODYS)]).toEqual([before, "Ada, Grace"]);
  });

  it("without the plan: the versions it names, and the guest list where they have none, and one that they have stays", async () => {
    for (const has of [false, true]) {
      const { page, room } = await worked();
      page.place(OLDER);
      const own = page.look();
      if (has) page.start().write("list", "Their own");
      const [mine, one] = [{ id: "mine", at: SAVED, until: "2027-01-24T09:30:00.000Z", why: "mine" as const }, page.look(NOBODYS).bridge];
      page.records.write(ANNAS, { ...recordOf(OLDER), setAside: [mine] });
      expect(page.records.bringInto(NOBODYS, ANNAS, { plan: false, as: "theirs", digest: null }, marks(page))).toBe(true);
      expect([page.kept("list"), page.kept("list", NOBODYS), page.kept("room", NOBODYS)]).toEqual(has ? ["Their own", "Ada, Grace", room] : ["Ada, Grace", null, room]);
      const now = page.look();
      expect(now.copy).toEqual(own.copy);
      expect(now.bridge).toMatchObject({ record: { setAside: [{ id: "mine" }, { id: "one" }] } });
      expect([one, page.look(NOBODYS).bridge]).toMatchObject([{ record: { setAside: [{ id: "one" }] } }, { record: { setAside: [] } }]);
    }
  });

  it("the versions alone, to somebody with no copy of the plan here: their record names them, and holds no plan", async () => {
    const { page, room } = await worked();
    expect(page.records.bringInto(NOBODYS, ANNAS, { plan: false, as: "theirs", digest: null }, marks(page))).toBe(true);
    expect([page.kept("room"), page.kept("room", NOBODYS)]).toEqual([null, room]);
    expect(page.look().bridge).toMatchObject({ kind: "record", record: { base: null, unanswered: [], setAside: [{ id: "one" }] } });
  });

  it("not where either has changed since it was looked at", async () => {
    for (const changes of [NOBODYS, ANNAS]) {
      const { page } = await worked();
      page.place(OLDER);
      const over = marks(page);
      edit(page.start({ scope: changes }));
      const stood = [page.kept("room"), page.kept("room", NOBODYS)];
      expect(page.records.bringInto(NOBODYS, ANNAS, WHOLE, over)).toBe(false);
      expect([page.kept("room"), page.kept("room", NOBODYS)]).toEqual(stood);
    }
  });

  it("on a device that fails or dies at any write, the work is under one of the two, whole, and where it says that it was moved it is theirs", async () => {
    const { device, page } = await worked();
    page.place(OLDER);
    const work = page.look(NOBODYS).copy;
    const met = atEveryWrite(device, (tab) => {
      const one = new Page(device, tab);
      return one.records.bringInto(NOBODYS, ANNAS, WHOLE, marks(one));
    });
    expect(met.length).toBeGreaterThan(4);
    for (const { answer, device: after, write, trouble } of met) {
      const name = `${trouble} at write ${String(write)}`;
      after.refuses = false;
      const next = new Page(after);
      const [theirs, nobodys] = [next.look(), next.look(NOBODYS)];
      expect([theirs.copy, nobodys.copy], name).toContainEqual(work);
      // Under each of them stands a whole plan or none.
      expect(theirs.copy?.kind, name).toBe("document");
      if (nobodys.copy !== null) expect([nobodys.copy, nobodys.bridge.kind], name).toEqual([work, "record"]);
      if (answer === true) expect(theirs.copy, name).toEqual(work);
    }
  });

  it("the versions set aside are there for both until the first ones are let go, and none is left half where the store takes no more", async () => {
    const { page } = await worked();
    expect(await page.records.copyAside(NOBODYS, ANNAS)).toBe(true);
    expect([(await page.records.versionsAside(ANNAS)).map(({ id }) => id), (await page.records.versionsAside(NOBODYS)).map(({ id }) => id)]).toEqual([["one"], ["one"]]);
    const { device, page: another } = await worked();
    device.largeStore = "refuses";
    expect(await another.records.copyAside(NOBODYS, ANNAS)).toBe(false);
    device.largeStore = "keeps";
    expect([await another.records.versionsAside(ANNAS), (await another.records.versionsAside(NOBODYS)).length]).toEqual([[], 1]);
  });

  it("the versions themselves: moved with work that is theirs, there for both when they are all that is opened, and not touched while the plan is only opened", async () => {
    for (const [as, plan, theirs, nobodys] of [["theirs", true, 1, 0], ["opened", false, 1, 1], ["opened", true, 0, 1], ["kept", false, 1, 0]] as const) {
      const { page } = await worked();
      page.place(OLDER);
      const before = { from: NOBODYS, plan, some: true, versions: ["one"], digest: "of the work", as, over: marks(page) };
      expect(await bringAlong(page.records, { type: "bring-along", to: ANNAS, before }), as).toEqual({ type: "brought-along", ok: true });
      await Promise.resolve();
      const held = await Promise.all([ANNAS, NOBODYS].map(async (scope) => (await page.records.versionsAside(scope)).length));
      expect(held, `${as}, ${plan ? "with" : "without"} the plan`).toEqual([theirs, nobodys]);
    }
  });

  it("what the tab remembers for an undo is of the plan that stood there before, and goes with it; it stays where no plan comes", async () => {
    for (const plan of [true, false]) {
      const { page } = await worked();
      const store = page.place(OLDER).start();
      store.tab.write("undo/room", "the rooms before");
      store.end();
      expect(page.records.bringInto(NOBODYS, ANNAS, { plan, as: "opened", digest: "of the work" }, marks(page))).toBe(true);
      expect(page.start().tab.read("undo/room"), plan ? "with the plan" : "without it").toBe(plan ? null : "the rooms before");
    }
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
