import { describe, expect, it } from "vitest";
import { annasPlan, documentOf, moved, piece, PLAN, planOf, without, worded } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, place, placeHere, planAt, reads, standing } from "./at-the-page.js";

// What a page says of the device it is on holds at that moment, and of the plan what the platform says: once the
// browser's records are cleared, at two windows side by side, at a computer somebody else has used, and after its
// reader is no longer given the plan's notes.

const BEN = { kind: "signed-in", personId: "ben" } as const;
const GONE = "This device's records of the plan are missing or cannot be read. Reload to open the plan again.";
const NOBODYS = "This device holds work on this plan from when nobody was signed in";

async function offline(tab: Tab): Promise<void> {
  tab.online = false;
  await tab.page("offline");
}

describe("a page whose records on the device have been cleared", () => {
  it("says so, and no more that a guest list and a version set aside are kept there", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.types("list", "[\"Ada\"]");
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(documentOf(piece(1), piece(2))) });
    await tab.change(moved(3));
    await session.pass(5000);
    await tab.press("theirs");
    await session.pass(5000);
    expect([tab.shown.detail, tab.shown.deviceOnly]).toEqual([expect.stringContaining("is kept on this device until"), ["Guest names stay on this device"]]);
    await session.clear(0);
    await session.pass(61_000);
    expect([tab.shown.detail, tab.shown.deviceOnly, tab.offers]).toEqual([GONE, [], ["reload"]]);
  });

  it("offers nothing of the work from when nobody was signed in, which is gone with them", async () => {
    const session = new Session(annasPlan({ owner: null }));
    const made = await session.open(PLAN, { person: null });
    await offline(made);
    await made.change(moved(3));
    await session.pass(5000);
    made.close();
    await session.signIn(0, BEN);
    const his = await session.open(PLAN);
    await session.pass(5000);
    expect([his.shown.deviceOnly, his.offers]).toEqual([[NOBODYS], ["bring-along"]]);
    await session.clear(0);
    await session.pass(61_000);
    expect([his.shown.deviceOnly, his.offers]).toEqual([[], ["reload"]]);
  });

  it("does not offer to keep a deleted plan as a new one, from records that are not there", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(moved(3));
    session.act({ type: "delete", planId: PLAN });
    tab.online = true;
    await tab.page("online");
    await session.pass(5000);
    expect(tab.offers).toContain("keep-as-new-plan");
    await session.clear(0);
    await session.pass(66_000);
    expect([tab.offers, reads(tab).includes("kept on this device")]).toEqual([["reload"], false]);
  });

  it.each([["the window that sends", 0], ["the other window", 1]] as const)("and one of two windows side by side, %s, loaded again since: it saves, whatever the other says of the records it lost", async (_what, which) => {
    const session = new Session(annasPlan());
    const tabs = [await session.open(PLAN), await session.open(PLAN)] as const;
    await session.pass(61_000);
    await session.clear(0);
    const [again, other] = [tabs[which], tabs[which === 0 ? 1 : 0]];
    await again.press("reload");
    await session.pass(5000);
    await again.change(moved(6));
    await session.pass(130_000);
    expect([placeHere(again), place(session), reads(again).includes("missing or cannot be read"), again.offers]).toEqual([6, 6, false, []]);
    expect([other.shown.detail, other.offers]).toEqual([GONE, ["reload"]]);
    await other.page("hidden");
    await session.pass(61_000);
    expect(place(session)).toBe(6);
  });
});

describe("a window whose records are gone, beside one that has them again", () => {
  it.each([
    ["the plan was deleted", { type: "delete", planId: PLAN }],
    ["it was sent to the venue", { type: "review", planId: PLAN, status: "submitted" }],
    ["a colleague has saved", { type: "colleague-saves", planId: PLAN, document: moved(9)(documentOf(piece(1), piece(2))) }],
  ] as const)("goes on asking for nothing but the reload, whatever the other is told: %s", async (_what, act) => {
    const session = new Session(annasPlan());
    const [again, other] = [await session.open(PLAN), await session.open(PLAN)];
    await session.pass(61_000);
    await session.clear(0);
    await again.press("reload");
    await session.pass(5000);
    const before = other.shown;
    expect([before.detail, other.offers]).toEqual([GONE, ["reload"]]);
    session.act(act);
    await again.change(moved(6));
    await session.pass(130_000);
    expect(again.shown.words).not.toBe("Saved");
    expect(other.shown).toEqual(before);
  });
});

describe("work from when nobody was signed in that makes no plan as it stands", () => {
  it.each([
    ["a table with a note was removed", without(1)],
    ["a label holds a character that no plan may hold", worded(1, { label: `a${String.fromCharCode(0)}b` })],
  ] as const)("is named to whoever signs in there: %s", async (_what, change) => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null, secret: "of another browser" })]));
    const tab = await session.open(PLAN, { person: null });
    await tab.change(worded(1, { notes: "Vegan" }));
    await session.pass(5000);
    await tab.change(change);
    await tab.change(moved(7, 2));
    await session.pass(5000);
    expect(reads(tab)).toContain("Not saved");
    tab.close();
    await session.signIn(0, BEN);
    const his = await session.open(PLAN);
    await session.pass(61_000);
    expect(his.shown.deviceOnly).toEqual([NOBODYS]);
  });
});

describe("a note that a colleague has taken away after a save that nobody answered", () => {
  it("is not put back by what its writer did since: they are asked", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
    const tab = await session.open(PLAN);
    await tab.change(worded(1, { notes: "Vegan" }));
    await session.pass(5000);
    session.answers = false;
    await tab.change(moved(3, 1));
    await session.pass(1500);
    for (const one of session.wire) session.arrive(one);
    for (const one of session.wire) session.lose(one);
    expect([planAt(session).versions.length, standing(session).room.pieces[0]?.notes]).toEqual([3, "Vegan"]);
    await tab.change(moved(4, 1));
    tab.close();
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: true, clearsNotes: true });
    session.answers = true;
    tab.start();
    await session.settle();
    await session.pass(61_000);
    expect([tab.shown.words, tab.offers]).toEqual(["Changed elsewhere", ["mine", "theirs"]]);
    expect(standing(session).room.pieces[0]?.notes).toBe("");
    allIsWell(session);
  });
});

describe("a page whose records here are gone, and which is not given the plan any more", () => {
  it("does not say that the plan is saved: it can no longer tell", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await session.clear(0);
    await session.pass(2000);
    expect(tab.shown.words).toBe("Not saved");
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    await session.pass(61_000);
    expect([tab.shown.words, tab.offers.includes("reload")]).toEqual(["Not saved", true]);
  });
});

describe("a newer version that is read while nobody looks at the page", () => {
  it("is offered when they come back, also where the connection has gone by then", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(5)(documentOf(piece(1), piece(2))) });
    session.answers = false;
    await session.pass(61_000);
    const asked: string[] = [];
    for (let [one] = session.wire; one !== undefined; [one] = session.wire) {
      asked.push(one.asked.what);
      if (one.asked.what === "load") await tab.page("hidden");
      session.arrive(one);
      session.answer(session.wire[0] ?? one);
      await session.settle();
    }
    await offline(tab);
    await tab.page("visible");
    expect(asked).toEqual(["state", "load"]);
    expect([reads(tab), tab.offers]).toEqual([expect.stringContaining("A newer version is ready"), ["reload"]]);
    allIsWell(session);
  });
});

describe("somebody who read the plan's notes and has it by its link alone since", () => {
  const start = async (): Promise<{ readonly session: Session; readonly tab: Tab }> => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: "Vegan" }), piece(2)), { owner: null })], { staff: ["anna"] }));
    const tab = await session.open(PLAN);
    session.server = { ...session.server, staff: [] };
    return { session, tab };
  };

  it("goes on saving, told of no change that nobody made, and the notes stay in the plan", async () => {
    const { session, tab } = await start();
    await tab.change(moved(4, 2));
    await session.pass(5000);
    expect([tab.shown.words, standing(session).room.pieces[1]?.positionX, planAt(session).versions.length, standing(session).room.pieces[0]?.notes]).toEqual(["Saved", 4, 2, "Vegan"]);
    allIsWell(session);
  });

  it("is asked where a colleague has changed the plan meanwhile", async () => {
    const { session, tab } = await start();
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(standing(session)) });
    await tab.change(moved(4, 2));
    await session.pass(5000);
    expect([tab.shown.words, tab.offers]).toEqual(["Changed elsewhere", ["mine", "theirs"]]);
    allIsWell(session);
  });

  it.each([
    ["a note", { clearsNotes: true }],
    ["a label", { label: "Top table" }],
  ] as const)("nor is a colleague's change of nothing but %s passed over in silence, under the same revision", async (_what, change) => {
    const { session, tab } = await start();
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: false, ...change });
    await tab.change(moved(4, 2));
    await session.pass(5000);
    expect([tab.shown.words, tab.offers]).toEqual(["Changed elsewhere", ["mine", "theirs"]]);
    allIsWell(session);
  });
});
