import { planDocumentDigest } from "@omnitwin/types/plan-document";
import { describe, expect, it } from "vitest";
import type { BridgeRecordV1, SetAsideNote } from "../../core/records/types.js";
import { documentOf, piece, pieceId } from "../../model/protocol/made-up.js";
import { Device } from "../../model/records/device.js";
import { ANNAS, DAY, edit, Page, recordOf, SAVED } from "./a-page.js";
import { FIXTURES, unmarked } from "./documents.js";

// ---------------------------------------------------------------------------
// The versions set aside (contract 3.8): kept and given back before anything
// takes their place, for as long as the person was told, and put back as they
// were.
// ---------------------------------------------------------------------------

const PLACED = documentOf(piece(1, { notes: "By the door" }), piece(2));
const NEWER = documentOf(piece(1, { positionX: 9 }), piece(3, { label: "Table 3" }));
const days = (count: number): string => new Date(Date.parse(SAVED) + count * DAY).toISOString();
const note = (id: string, until = days(30), why: SetAsideNote["why"] = "mine"): SetAsideNote => ({ id, at: SAVED, until, why });

/** The plan with a change of Anna's in it, a group and a number of guests. */
function worked(device = new Device()): Page {
  const page = new Page(device).place(PLACED);
  const store = page.start();
  edit(store);
  store.write("groups", JSON.stringify({ version: 1, current: [[pieceId(1), pieceId(2)]], prior: [] }));
  store.write("count", "{\"n\":120}");
  store.write("list", "Ada, Grace");
  return page;
}
const bringBack = async (page: Page, id: string, record: BridgeRecordV1 = recordOf(PLACED)): Promise<string> => {
  await page.records.versionsAside(ANNAS);
  return page.records.place({ scope: ANNAS, over: page.look().mark, put: { kind: "version", id }, record, orInTab: false });
};

describe("a version is set aside", () => {
  it("whole, as it stood when it was asked for, and the answer says of which moment it is", async () => {
    const page = worked();
    const { mark, copy } = page.look();
    const kept = page.records.setAside(ANNAS, note("one"), { kind: "copy" });
    // Studio goes on while the store writes: what comes later is not in it, and the mark says so.
    edit(page.start());
    expect([await kept, page.look().mark === mark]).toEqual([{ mark }, false]);
    const [version] = await page.records.versionsAside(ANNAS);
    expect([version?.id, version?.record, version?.texts]).toEqual(["one", recordOf(PLACED), [{ id: pieceId(1), field: "notes", text: "By the door" }]]);
    expect(await bringBack(page, "one")).toBe("placed");
    expect(page.look().copy).toEqual(copy);
  });

  it("and brought back in another page as it was: every record a plan is sent from, one that was not there among them, and the counter goes on from the room it replaces", async () => {
    const page = worked();
    const was = ["room", "groups", "count"].map((name) => page.kept(name));
    expect(await page.records.setAside(ANNAS, note("one"), { kind: "copy" })).not.toBeNull();
    page.place(NEWER);
    expect([page.kept("groups"), page.kept("count")]).toEqual([null, null]);
    expect(await page.records.setAside(ANNAS, note("two"), { kind: "copy" })).not.toBeNull();
    const later = new Page(page.device);
    const { rev } = JSON.parse(later.kept("room") ?? "") as { readonly rev: number };
    // Not before this page has read it: the answer to a press never waits for the store.
    expect(later.records.place({ scope: ANNAS, over: later.look().mark, put: { kind: "version", id: "one" }, record: recordOf(PLACED), orInTab: false })).toBe("refused");
    expect(await bringBack(later, "one")).toBe("placed");
    const room = JSON.parse(later.kept("room") ?? "") as object;
    expect([{ ...room, rev: 0 }, later.kept("groups"), later.kept("count"), later.kept("list")]).toEqual([{ ...JSON.parse(was[0] ?? "") as object, rev: 0 }, was[1], was[2], "Ada, Grace"]);
    expect(room).toMatchObject({ rev: rev + 1 });
    expect(await bringBack(later, "two")).toBe("placed");
    expect([later.kept("groups"), later.kept("count")]).toEqual([null, null]);
  });

  it("the server's, as it would be placed: brought back it is the same document, for every plan of the platform's own fixtures", async () => {
    for (const { name, document } of FIXTURES) {
      const page = new Page(new Device()).place(PLACED);
      expect(await page.records.setAside(ANNAS, note("one", days(30), "theirs"), { kind: "server", document, record: recordOf(document) }), name).toEqual({ mark: page.look().mark });
      const [version] = await page.records.versionsAside(ANNAS);
      expect(version?.record, name).toEqual(recordOf(document));
      expect(await bringBack(page, "one", recordOf(document)), name).toBe("placed");
      expect(page.look().copy, name).toMatchObject({ kind: "document", digest: planDocumentDigest(unmarked(document)) });
    }
  });

  it("or not, and then the answer is null, nothing of it is left behind, and what stands is as it was", async () => {
    for (const largeStore of ["refuses", "drops"] as const) {
      const page = worked();
      page.device.largeStore = largeStore;
      const before = [...page.device.kept];
      expect([await page.records.setAside(ANNAS, note("one"), { kind: "copy" }), page.device.large.size, [...page.device.kept]], largeStore).toEqual([null, 0, before]);
      expect(await page.records.setAside(ANNAS, note("one"), { kind: "server", document: NEWER, record: recordOf(NEWER) }), largeStore).toBeNull();
    }
    const nothing = new Page(new Device());
    expect([await nothing.records.setAside(ANNAS, note("one"), { kind: "copy" }), nothing.device.large.size]).toEqual([null, 0]);
  });

  it("a store that gives back another text than it was given has not kept it", async () => {
    const page = worked();
    const { large } = page.tab;
    const cut = { ...large, get: async (key: string) => (await large.get(key))?.slice(0, -2) ?? null };
    const { records } = Object.assign(page, { records: (await import("../../core/records/device-records.js")).createDeviceRecords({ device: page.tab, large: cut, clock: { wallNow: () => page.wall, monotonicNow: () => 0 } as never }) });
    expect([await records.setAside(ANNAS, note("one"), { kind: "copy" }), page.device.large.size]).toEqual([null, 0]);
  });

  it("also when nobody can read it: it is kept as it stands, with no guests' names, and it is not offered as something to bring back", async () => {
    const page = worked();
    page.device.kept.set(`vv:bridge:1:${ANNAS.id}/studio/groups`, "not groups");
    page.device.kept.set(`vv:bridge:1:${ANNAS.id}/bridge/base`, "{\"v\":9}");
    expect(await page.records.setAside(ANNAS, note("one", days(30), "unreadable"), { kind: "copy" })).not.toBeNull();
    const [text = ""] = page.device.large.values();
    expect(JSON.parse(text)).toMatchObject({ room: page.kept("room"), groups: "not groups", record: null });
    expect(text).not.toContain("Grace");
    expect([await page.records.versionsAside(ANNAS), await bringBack(page, "one")]).toEqual([[], "refused"]);
  });

  it("never comes back over records that moved since they were looked at, and one that Studio could not read does not come back at all", async () => {
    const page = worked();
    await page.records.setAside(ANNAS, note("one"), { kind: "copy" });
    const { mark } = page.look();
    edit(page.start());
    expect(page.records.place({ scope: ANNAS, over: mark, put: { kind: "version", id: "one" }, record: recordOf(PLACED), orInTab: false })).toBe("moved");
    for (const [key, text] of page.device.large) page.device.large.set(key, JSON.stringify({ ...JSON.parse(text) as object, room: "not a room" }));
    const before = page.look();
    expect([await bringBack(page, "one"), page.look()]).toEqual(["refused", before]);
  });
});

describe("words that are taken out are taken out of what is set aside", () => {
  it("each where it stands, with the record that goes with it, and given back before it is said to be done", async () => {
    const page = worked();
    await page.records.setAside(ANNAS, note("one"), { kind: "copy" });
    await page.records.setAside(ANNAS, note("two"), { kind: "server", document: NEWER, record: recordOf(NEWER) });
    const later = recordOf(documentOf(piece(1), piece(2)), { removals: 2 });
    const other = documentOf(piece(1, { positionX: 9 }), piece(3, { label: "Other words" }));
    expect(await page.records.rewriteAside(ANNAS, "one", [{ id: pieceId(1), field: "notes", text: null }], later)).toBe(true);
    expect(await page.records.rewriteAside(ANNAS, "two", [{ id: pieceId(3), field: "label", text: "Other words" }], recordOf(other))).toBe(true);
    expect([...page.device.large.values()].join()).not.toMatch(/By the door|Table 3/u);
    expect((await new Page(page.device).records.versionsAside(ANNAS)).map(({ id, record, texts }) => [id, record.base?.removals, texts])).toEqual([["one", 2, []], ["two", 1, [{ id: pieceId(3), field: "label", text: "Other words" }]]]);
    page.device.largeStore = "drops";
    expect(await page.records.rewriteAside(ANNAS, "one", [], recordOf(PLACED, { removals: 3 }))).toBe(false);
    expect([await page.records.rewriteAside(ANNAS, "nothing", [], later), (await page.records.versionsAside(ANNAS))[0]?.record.base?.removals]).toEqual([false, 2]);
  });
});

describe("how long a version set aside is kept", () => {
  /** Ten and more, each until a day of its own, under a plan that is opened with an answer of the server's at `now`. */
  const opened = async (device: Device, server: string | null, wall: string): Promise<Page> => {
    const page = new Page(device);
    page.wall = Date.parse(wall);
    if (server !== null) page.records.write(ANNAS, recordOf(PLACED, { checkedAt: server }));
    page.start().end();
    for (let turn = 0; turn < 60; turn += 1) await Promise.resolve();
    return page;
  };
  const left = (device: Device): readonly string[] => [...device.large.keys()].map((key) => /aside\/([^/]+)\//u.exec(key)?.[1] ?? key).sort();

  it("the eleventh pushes none out: all of them are there until their day", async () => {
    const page = worked();
    const ids = Array.from({ length: 11 }, (_, index) => `v${String(index + 10)}`);
    for (const id of ids) expect(await page.records.setAside(ANNAS, note(id), { kind: "copy" }), id).not.toBeNull();
    expect((await page.records.versionsAside(ANNAS)).map(({ id }) => id)).toEqual(ids);
  });

  it("the device's clock takes none away, not even forty days ahead; the server's time does on the day, under every plan, and not a moment before", async () => {
    const { device } = worked();
    const other = { ...ANNAS, id: ANNAS.id.replace("anna", "ben") };
    const page = new Page(device);
    await page.records.setAside(ANNAS, note("today", days(30)), { kind: "copy" });
    await page.records.setAside(ANNAS, note("later", days(31)), { kind: "copy" });
    await page.records.setAside(other, note("another's", days(30)), { kind: "server", document: NEWER, record: recordOf(NEWER) });
    await opened(device, null, days(70));
    expect(left(device)).toEqual(["another's", "later", "today"]);
    await opened(device, new Date(Date.parse(days(30)) - 1).toISOString(), days(70));
    expect(left(device)).toEqual(["another's", "later", "today"]);
    await opened(device, days(30), days(0));
    expect(left(device)).toEqual(["later"]);
  });

  it("a version whose day has passed counts no more: the record is given without its note, and with every note that still stands", () => {
    const page = worked();
    const setAside = [note("gone", days(3)), note("stands", days(4)), note("unknown day", "")];
    page.records.write(ANNAS, { ...recordOf(PLACED, { checkedAt: days(3) }), setAside });
    const { bridge } = page.look();
    expect(bridge.kind === "record" ? bridge.record.setAside.map(({ id }) => id) : bridge).toEqual(["stands", "unknown day"]);
    page.wall = Date.parse(days(400));
    page.records.write(ANNAS, { ...recordOf(PLACED, { checkedAt: SAVED }), setAside });
    const again = page.look().bridge;
    expect(again.kind === "record" ? again.record.setAside.length : again).toBe(3);
  });

  it("one that was brought back is aside no more, and one that cannot be taken away is no error", async () => {
    const page = worked();
    await page.records.setAside(ANNAS, note("one"), { kind: "copy" });
    await page.records.setAside(ANNAS, note("two"), { kind: "copy" });
    await page.records.forgetAside(ANNAS, "one");
    expect([left(page.device), await bringBack(page, "one")]).toEqual([["two"], "refused"]);
    page.device.refuses = true;
    await page.records.forgetAside(ANNAS, "two");
    expect(left(page.device)).toEqual(["two"]);
  });
});
