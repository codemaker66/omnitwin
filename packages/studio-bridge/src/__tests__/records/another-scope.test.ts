import { describe, expect, it } from "vitest";
import { NOBODY, scopeOf } from "../../core/records/scope.js";
import { documentOf, piece, PLAN } from "../../model/protocol/made-up.js";
import { VENUE } from "../../model/protocol/server.js";
import { atEveryWrite, Device } from "../../model/records/device.js";
import { ANNAS, edit, Page, recordOf, SAVED } from "./a-page.js";

// ---------------------------------------------------------------------------
// What was made here with nobody signed in, moved to the person who made it
// (contract, row 60): whole, and never in neither place.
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
const marks = (page: Page): readonly [string, string] => [page.look(NOBODYS).mark, page.look().mark];

describe("work moved to the person who made it", () => {
  it("the plan's own records, the bridge's and the guest list go together, in place of what stood there, and nothing is left behind", async () => {
    const { page, room } = await worked();
    page.place(OLDER);
    const before = page.look(NOBODYS);
    expect(page.records.moveInto(NOBODYS, ANNAS, true, marks(page))).toBe(true);
    const now = page.look();
    expect([page.kept("room"), page.kept("list"), now.copy, now.bridge]).toEqual([room, "Ada, Grace", before.copy, before.bridge]);
    expect([page.look(NOBODYS).copy, page.look(NOBODYS).bridge, page.look(NOBODYS).names]).toEqual([null, { kind: "none" }, []]);
  });

  it("the guest list alone goes where they have none, and one that they have stays", async () => {
    for (const has of [false, true]) {
      const { page, room } = await worked();
      page.place(OLDER);
      if (has) page.start().write("list", "Their own");
      expect(page.records.moveInto(NOBODYS, ANNAS, false, marks(page))).toBe(!has);
      expect([page.kept("list"), page.kept("list", NOBODYS), page.kept("room", NOBODYS)]).toEqual(has ? ["Their own", "Ada, Grace", room] : ["Ada, Grace", null, room]);
    }
  });

  it("not where either has changed since it was looked at", async () => {
    for (const changes of [NOBODYS, ANNAS]) {
      const { page } = await worked();
      page.place(OLDER);
      const over = marks(page);
      edit(page.start({ scope: changes }));
      const stood = [page.kept("room"), page.kept("room", NOBODYS)];
      expect(page.records.moveInto(NOBODYS, ANNAS, true, over)).toBe(false);
      expect([page.kept("room"), page.kept("room", NOBODYS)]).toEqual(stood);
    }
  });

  it("on a device that fails or dies at any write, the work is under one of the two, whole, and where it says that it was moved it is theirs", async () => {
    const { device, page } = await worked();
    page.place(OLDER);
    const work = page.look(NOBODYS).copy;
    const met = atEveryWrite(device, (tab) => {
      const one = new Page(device, tab);
      return one.records.moveInto(NOBODYS, ANNAS, true, marks(one));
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
