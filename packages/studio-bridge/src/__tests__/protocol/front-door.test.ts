import { STUDIO_FURNISHED_ROOMS } from "@omnitwin/types";
import { DINING_TABLE_ASSET_IDS } from "@omnitwin/types/plan-projection";
import { describe, expect, it } from "vitest";
import { roomOf } from "../../core/protocol/rooms.js";
import { serverWith, type ServerPlan } from "../../model/protocol/server.js";
import { annasPlan, documentOf, moved, piece, pieceId, PLAN, planOf, without } from "../../model/protocol/made-up.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { recordOf } from "../records/a-page.js";
import { allIsWell, isHere, placeHere, reads, revision } from "./at-the-page.js";

// What a plan hands to Studio as it opens, and what Studio tells the bridge before anything is drawn.

const [table = ""] = DINING_TABLE_ASSET_IDS;
const dining = (count: number, label?: string): ReturnType<typeof piece> => piece(count, { assetDefinitionId: table, ...(label === undefined ? {} : { label }) });
const older = (more: Partial<ServerPlan> = {}): Session => new Session(serverWith([planOf(documentOf(dining(1, "Table 1"), dining(2, "Table 2"), piece(3), dining(4, "Top table"), dining(5)), { format: 1, ...more })]));
const signs = (...said: readonly (readonly [number, string])[]): { readonly id: string; readonly sign: string }[] => said.map(([count, sign]) => ({ id: pieceId(count), sign }));
const AGREES = signs([1, "Table 1"], [2, "Table 2"], [4, "Table 3"], [5, "Table 4"]);
/** Studio sees the top table that the bridge only counts: every number after it is another one. */
const DIFFERS = signs([1, "Table 1"], [2, "Top table"], [4, "Table 2"], [5, "Table 3"]);

const says = async (session: Session, tab: Tab, said: readonly { readonly id: string; readonly sign: string }[]): Promise<void> => {
  tab.plan?.signs(said);
  await session.settle();
};

describe("the room a plan is in", () => {
  it("has Studio's own name and number, and how far from its middle a piece may stand", () => {
    const { about } = recordOf(documentOf(piece(1)));
    const hall = { ...about, venue: { ...about.venue, slug: "trades-hall-glasgow" }, space: { ...about.space, slug: "grand-hall", widthM: 21.14, lengthM: 10.59 } };
    expect(roomOf(hall)).toMatchObject({ key: "hall-grand", slot: "46182ec0-35de-4218-a8dd-000000000100", readLimit: { x: 10.571, z: 5.296 } });
  });

  it("has neither where Studio draws no such room: the same room's name at another venue is another room", () => {
    const { about } = recordOf(documentOf(piece(1)));
    for (const [venue, room] of [["another-venue", "grand-hall"], ["trades-hall-glasgow", "saloon"], ["__proto__", "constructor"]] as const) {
      expect(roomOf({ ...about, venue: { ...about.venue, slug: venue }, space: { ...about.space, slug: room, widthM: 9, lengthM: 7 } })).toMatchObject({ key: null, slot: null, readLimit: { x: 4.501, z: 3.501 } });
    }
  });

  it("every room whose plans Studio saves is one that it draws, and no two have the same number", () => {
    const { about } = recordOf(documentOf(piece(1)));
    const rooms = STUDIO_FURNISHED_ROOMS.map(({ venueSlug, spaceSlug }) => roomOf({ ...about, venue: { ...about.venue, slug: venueSlug }, space: { ...about.space, slug: spaceSlug } }));
    expect(rooms.filter(({ key, slot }) => key === null || slot === null)).toEqual([]);
    expect(new Set(rooms.map(({ slot }) => slot)).size).toBe(STUDIO_FURNISHED_ROOMS.length);
  });

  it("is what an opened plan hands over", async () => {
    const session = new Session(annasPlan());
    expect((await session.open(PLAN)).plan?.room).toMatchObject({ key: "hall-grand", slot: "46182ec0-35de-4218-a8dd-000000000100", readLimit: { x: 10.001, z: 5.001 } });
  });
});

describe("the address", () => {
  it("one that can be no plan's gives not found, and nobody is asked", async () => {
    for (const ref of ["", " ", "event", "event-2", "EVENT2", "event22", PLAN.toUpperCase(), `${PLAN} `, `${PLAN}\n`, `/${PLAN}`, "../../a", "event2\n", "undefined"]) {
      const session = new Session(annasPlan({ code: "event2" }));
      const tab = await session.open(ref);
      expect([ref, tab.outcome?.kind, tab.outcome?.code, tab.outcome?.words, tab.outcome?.detail, tab.outcome?.actions, tab.plan, session.asked]).toEqual([ref, "not-found", "not-found", "There is no plan at this address", "Check that you have the whole link.", [], null, []]);
      await tab.outcome?.act("sign-in");
      expect(tab.reloads).toBe(0);
    }
  });

  it("a plan's id and its code both open it", async () => {
    for (const ref of [PLAN, "event2"]) {
      const session = new Session(annasPlan({ code: "event2" }));
      expect((await session.open(ref)).outcome?.kind).toBe("plan");
    }
  });
});

describe("what is said of the plan", () => {
  it("is read again each time: a plan of the older planner is Studio's once a change of it is saved", async () => {
    const session = older();
    const tab = await session.open(PLAN);
    const about = tab.plan?.about;
    expect(about?.format).toBe(1);
    await says(session, tab, AGREES);
    await tab.change(moved(3));
    await session.pass(10_000);
    expect([reads(tab), tab.plan?.about.format]).toEqual(["Saved", 2]);
    allIsWell(session);
  });

  // Studio keeps the tables that are off the floor with the words they had, and goes by this to take those words out.
  it("counts how often words have been taken out of it, and a save is none of those times", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: "Mary Smith" }), piece(2), piece(3)))]));
    const tab = await session.open(PLAN);
    const before = tab.plan?.about.removals ?? 0;
    expect(before).toBeGreaterThan(0);
    for (const at of [3, 4]) {
      await tab.change(moved(at));
      await session.pass(10_000);
    }
    expect([reads(tab), revision(session), tab.plan?.about.removals]).toEqual(["Saved", 3, before]);
    session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    tab.close();
    const again = await session.open(PLAN);
    await session.pass(10_000);
    expect([again.shown.readOnly, again.plan?.about.removals]).toEqual([null, before + 1]);
    allIsWell(session);
  });
});

describe("what the older planner wrote on the signs", () => {
  it("one row for every dining table, in the plan's order: a number, words of its own, or nothing that anybody can know", async () => {
    const tab = await older().open(PLAN);
    expect(tab.plan?.olderTableNumbers).toEqual([
      { id: pieceId(1), place: 1, number: 1, from: "sign" }, { id: pieceId(2), place: 2, number: 2, from: "sign" },
      { id: pieceId(4), place: 3, number: null, from: "words" }, { id: pieceId(5), place: 4, number: null, from: "unknown" },
    ]);
  });

  it("a name of nothing but room says nothing", async () => {
    const tab = await new Session(serverWith([planOf(documentOf(dining(1, "  ")), { format: 1 })])).open(PLAN);
    expect(tab.plan?.olderTableNumbers).toEqual([{ id: pieceId(1), place: 1, number: null, from: "unknown" }]);
  });

  it("a plan with no table has none, and one that Studio has saved keeps them: the older paper may still be in use", async () => {
    expect((await new Session(annasPlan()).open(PLAN)).plan?.olderTableNumbers).toEqual([]);
    expect((await older({ format: 2 }).open(PLAN)).plan?.olderTableNumbers).toHaveLength(4);
  });

  it("Studio's signs say the same: the plan is changed and saved as any other", async () => {
    const session = older();
    const tab = await session.open(PLAN);
    await says(session, tab, AGREES);
    expect([reads(tab), tab.shown.readOnly, tab.plan?.tableNumbering]).toEqual(["Saved", null, "agrees"]);
    expect(await tab.change(moved(3))).toBe(true);
    await session.pass(10_000);
    expect([reads(tab), revision(session)]).toEqual(["Saved", 2]);
    allIsWell(session);
  });

  it.each([
    ["another number", DIFFERS],
    ["a table that Studio does not name", signs([1, "Table 1"])],
    ["no table at all", []],
    ["the same number in other letters", signs([1, "table 1"], [2, "Table 2"])],
    ["a number with something after it", signs([1, "Table 1"], [2, "Table 2 "])],
  ])("%s: the plan is only to look at, for the status line, the store and Studio alike, and nothing is sent", async (_what, said) => {
    const session = older();
    const tab = await session.open(PLAN);
    await says(session, tab, said);
    expect([reads(tab), tab.shown.readOnly?.reason, tab.plan?.tableNumbering]).toEqual(["View only: this plan’s tables would be numbered differently", "older-table-numbers", "differs"]);
    expect(await tab.change(moved(3))).toBe(false);
    await session.pass(600_000);
    expect(session.sent("save")).toEqual([]);
    allIsWell(session);
  });

  it("a later look at the platform does not open it again, and neither does Studio saying it once more", async () => {
    const session = older();
    const tab = await session.open(PLAN);
    await says(session, tab, DIFFERS);
    await says(session, tab, AGREES);
    await tab.page("hidden");
    await session.pass(600_000);
    await tab.page("visible");
    await session.pass(120_000);
    expect(session.sent("load").length + session.sent("state").length).toBeGreaterThan(1);
    expect([tab.shown.readOnly?.reason, tab.offers.includes("reload"), await tab.change(moved(3))]).toEqual(["older-table-numbers", false, false]);
    allIsWell(session);
  });

  it("while the venue has it, that is the reason; when it comes back, the numbers are", async () => {
    const session = older({ review: "submitted", sentAt: "2026-12-24T11:00:00.000Z" });
    const tab = await session.open(PLAN);
    const sent = tab.shown.readOnly?.reason;
    await says(session, tab, DIFFERS);
    expect(tab.shown.readOnly?.reason).toBe(sent);
    session.act({ type: "review", planId: PLAN, status: "draft" });
    await tab.page("hidden");
    await tab.page("visible");
    await session.pass(120_000);
    expect(tab.shown.readOnly?.reason).toBe("older-table-numbers");
    allIsWell(session);
  });

  it("unsent work is never closed by it: they took a table away themselves, the numbers after it moved, and that is saved", async () => {
    const session = older();
    const first = await session.open(PLAN);
    await says(session, first, AGREES);
    await first.page("offline");
    await first.change(without(1));
    first.close();
    const again = await session.open(PLAN);
    await says(session, again, signs([2, "Table 1"], [4, "Table 2"], [5, "Table 3"]));
    expect(again.plan?.tableNumbering).toBe("differs");
    await session.pass(120_000);
    // The plan is Studio's now, and wears Studio's signs.
    expect([reads(again), again.shown.readOnly, revision(session), again.plan?.about.format, again.plan?.tableNumbering]).toEqual(["Saved", null, 2, 2, "agrees"]);
    expect(await again.change(moved(3, 2))).toBe(true);
    allIsWell(session);
  });

  it("the numbers of a plan that Studio has saved close nothing", async () => {
    const session = older({ format: 2 });
    const tab = await session.open(PLAN);
    await says(session, tab, DIFFERS);
    expect([tab.shown.readOnly, tab.plan?.tableNumbering, await tab.change(moved(3))]).toEqual([null, "agrees", true]);
    await session.pass(10_000);
    allIsWell(session);
  });

  it("a plan that this room cannot show at all stays closed for that", async () => {
    const session = new Session(serverWith([planOf(documentOf(dining(1, "Table 1"), piece(3, { label: "Studio cannot show this" })), { format: 1 })]));
    const tab = await session.open(PLAN);
    await says(session, tab, []);
    expect([tab.plan?.tableNumbering, tab.shown.readOnly?.reason]).toEqual(["differs", "refused-layout"]);
  });

  it("the tab that sends tells the others how it stands, and that opens none that was closed for its signs", async () => {
    const session = older();
    const one = await session.open(PLAN);
    const other = await session.open(PLAN);
    await says(session, one, AGREES);
    await says(session, other, DIFFERS);
    session.answers = false;
    await one.change(moved(3));
    await session.pass(60_000);
    expect(reads(one)).toBe("Offline: kept on this device");
    expect([other.shown.readOnly?.reason, await other.change(moved(3))]).toEqual(["older-table-numbers", false]);
    session.answers = true;
    await session.pass(120_000);
    expect([reads(one), other.shown.readOnly?.reason]).toEqual(["Saved", "older-table-numbers"]);
    allIsWell(session);
  });

  it("another tab that says the plan is open does not open this one", async () => {
    const session = older();
    const one = await session.open(PLAN);
    const other = await session.open(PLAN);
    await says(session, one, AGREES);
    await says(session, other, DIFFERS);
    await one.change(moved(3));
    await session.pass(10_000);
    expect([reads(one), other.shown.readOnly?.reason]).toEqual(["Saved", "older-table-numbers"]);
    allIsWell(session);
  });
});

describe("what Studio may ask for", () => {
  it("a newer version that waits comes in the moment Studio says that it is at rest, and never while it is not", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.rests(false);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await tab.page("hidden");
    await tab.page("visible");
    await session.pass(60_000);
    expect(tab.offers).toContain("reload");
    tab.plan?.atRest();
    await session.settle();
    expect(tab.reloads).toBe(0);
    // Studio is at rest and has only now said so: nothing else has reached the page.
    tab.busy = false;
    tab.plan?.atRest();
    await session.settle();
    expect([tab.reloads, isHere(tab, 9), reads(tab)]).toEqual([0, true, "Saved | Changed elsewhere. The newer version is on your screen."]);
    allIsWell(session);
  });

  /** A colleague has saved a newer version, and the page offers a reload that brings it in. Nothing here is unsent. */
  const waits = async (): Promise<{ readonly session: Session; readonly tab: Tab }> => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(9) });
    await tab.page("hidden");
    await tab.page("visible");
    await session.pass(60_000);
    expect(tab.offers).toContain("reload");
    return { session, tab };
  };

  it("one that cannot say whether it is at rest is not taken to be: such a page is loaded again by a press alone", async () => {
    const { session, tab } = await waits();
    tab.plan?.atRest();
    await session.settle();
    expect(tab.reloads).toBe(0);
    await tab.press("reload");
    expect(tab.reloads).toBe(1);
  });

  it("nor is it loaded again over a change that was made this moment, or a save that is on its way", async () => {
    const { session, tab } = await waits();
    await tab.rests(false);
    session.answers = false;
    await tab.change(moved(3));
    tab.busy = false;
    tab.plan?.atRest();
    expect(tab.reloads).toBe(0);
    tab.busy = true;
    await session.pass(2000);
    expect(session.wire.map(({ asked }) => asked.what)).toEqual(["save"]);
    tab.busy = false;
    tab.plan?.atRest();
    await session.settle();
    expect([tab.reloads, placeHere(tab)]).toEqual([0, 3]);
    allIsWell(session);
  });

  it("nor in the middle of a press, while the version that is asked for is still being read", async () => {
    const { session, tab } = await waits();
    await tab.rests(false);
    await tab.change(moved(3));
    await session.pass(10_000);
    await tab.press("mine");
    await session.pass(10_000);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(8) });
    await tab.page("hidden");
    await tab.page("visible");
    await session.pass(60_000);
    expect(tab.offers).toEqual(expect.arrayContaining(["reload", "restore"]));
    const pressed = tab.plan?.choose("restore");
    tab.busy = false;
    tab.plan?.atRest();
    expect(tab.reloads).toBe(0);
    await pressed;
    await session.settle();
    allIsWell(session);
  });

  it("with nothing waiting, neither call does anything", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.rests(true);
    const [asked, said] = [session.asked.length, tab.statuses.length];
    tab.plan?.atRest();
    tab.plan?.look();
    await session.settle();
    expect([tab.reloads, session.asked.length, tab.statuses.length]).toEqual([0, asked, said]);
  });

  it("a look at the device: a tab that slept through another tab's change hears of it before it writes", async () => {
    const session = new Session(annasPlan());
    const [one, other] = [await session.open(PLAN), await session.open(PLAN)];
    other.sleeps("kept");
    await one.change(moved(7));
    expect(placeHere(other)).toBe(7);
    const heard: (readonly string[])[] = [];
    other.plan?.store.subscribe(({ names }) => { heard.push(names); });
    other.plan?.look();
    expect(heard).toEqual([["room"]]);
  });
});
