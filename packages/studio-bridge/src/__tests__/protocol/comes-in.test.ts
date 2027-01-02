import { describe, expect, it } from "vitest";
import { documentOf, added, annasPlan, moved, piece, PLAN, planOf, worded } from "../../model/protocol/made-up.js";
import { heldHere } from "../../model/protocol/records.js";
import { serverWith, VENUE } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { allIsWell, isHere, place, placeHere, reads, revision, roomHere, standing } from "./at-the-page.js";

// A colleague saves a newer version while this page stands open. It comes in as the page is, with no reload, whenever
// nothing of the person's own could be lost by it and the page would be no other one for it.

const CAME_IN = "Saved | Changed elsewhere. The newer version is on your screen.";
const WAITS = "Saved | A newer version is ready. It opens here when you have finished, or reload to open it now.";

const colleagueAdds = (session: Session, count: number, more: Parameters<typeof piece>[1] = {}): void => { session.act({ type: "colleague-adds", planId: PLAN, piece: piece(count, more) }); };
/** What this device keeps of the person's own, for them to bring back: where the first piece stands in each. */
const keptAside = (session: Session, tab: Tab): readonly (number | undefined)[] =>
  heldHere(session.deviceOf(tab), null, "anna", VENUE.id, PLAN).aside.map((room) => (JSON.parse(room) as PlanSentDocumentV1).room.pieces[0]?.positionX);
/** How many of them the plan's record on this device names. */
const named = (session: Session, tab: Tab): number => (JSON.parse(heldHere(session.deviceOf(tab), null, "anna", VENUE.id, PLAN).record ?? "") as BridgeRecordV1).setAside.length;
/** The page asks how the plan stands, and has its answer. */
const asks = async (session: Session, tab: Tab): Promise<void> => {
  await tab.page("hidden");
  await tab.page("visible");
  await session.pass(60_000);
};
const opens = async (server = annasPlan(), isAtRest = true): Promise<{ readonly session: Session; readonly tab: Tab }> => {
  const session = new Session(server), tab = await session.open(PLAN);
  await tab.rests(isAtRest);
  return { session, tab };
};

describe("a version that a colleague has saved", () => {
  it("comes in as the page stands, and what is changed here next is saved on top of it", async () => {
    const { session, tab } = await opens();
    colleagueAdds(session, 9);
    await asks(session, tab);
    expect([tab.reloads, isHere(tab, 9), reads(tab), tab.offers.includes("reload")]).toEqual([0, true, CAME_IN, false]);
    await tab.change(moved(3));
    await session.pass(10_000);
    expect([tab.reloads, place(session), standing(session).room.pieces.length, reads(tab)]).toEqual([0, 3, 3, "Saved"]);
    allIsWell(session);
  });

  it("causes no save of its own, and comes in once", async () => {
    const { session, tab } = await opens();
    colleagueAdds(session, 9);
    await asks(session, tab);
    await session.pass(300_000);
    expect([session.asked.filter(({ what }) => what === "save").length, session.asked.filter(({ what }) => what === "load").length, revision(session)]).toEqual([0, 2, 2]);
  });

  it("one after the other comes in, and the page is never loaded again for it", async () => {
    const { session, tab } = await opens();
    for (let count = 10; count < 20; count += 1) {
      colleagueAdds(session, count);
      await session.pass(61_000);
      expect([tab.reloads, isHere(tab, count)]).toEqual([0, true]);
    }
    allIsWell(session);
  });

  it("waits for as long as the person has something in hand, and comes in the moment they let go", async () => {
    const { session, tab } = await opens(annasPlan(), false);
    colleagueAdds(session, 9);
    await asks(session, tab);
    tab.plan?.atRest();
    await session.settle();
    expect([tab.reloads, isHere(tab, 9), tab.offers.includes("reload")]).toEqual([0, false, true]);
    tab.busy = false;
    tab.plan?.atRest();
    await session.settle();
    expect([tab.reloads, isHere(tab, 9), reads(tab)]).toEqual([0, true, CAME_IN]);
    allIsWell(session);
  });

  it("where a second one waits, the line says no more that they see the newer one", async () => {
    const { session, tab } = await opens();
    colleagueAdds(session, 9);
    await asks(session, tab);
    expect(reads(tab)).toBe(CAME_IN);
    await tab.rests(false);
    colleagueAdds(session, 10);
    await asks(session, tab);
    expect([reads(tab), tab.offers]).toEqual([WAITS, ["reload"]]);
    await tab.rests(true);
    tab.plan?.atRest();
    await session.settle();
    expect([tab.reloads, isHere(tab, 10), reads(tab)]).toEqual([0, true, CAME_IN]);
  });

  it("they change something while their own last save is being set aside in a slow store: it goes at its time, and they are asked", async () => {
    const { session, tab } = await opens(annasPlan(), false);
    await tab.change(moved(3));
    await session.pass(10_000);
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(7)(standing(session)) });
    await asks(session, tab);
    let isDone = (): void => undefined;
    session.deviceOf(tab).asideWaits = new Promise((done) => { isDone = done; });
    await tab.rests(true);
    tab.plan?.atRest();
    await session.settle();
    tab.busy = false;
    await tab.change(moved(4));
    tab.busy = true;
    await session.pass(6000);
    isDone();
    await session.settle();
    await session.pass(3000);
    expect([tab.shown.state, tab.reloads, placeHere(tab)]).toEqual(["changed-elsewhere", 0, 4]);
  });

  it("they look at another tab when they have finished: it comes in as they come back, and the page is not loaded again behind their back", async () => {
    const { session, tab } = await opens(annasPlan(), false);
    colleagueAdds(session, 9);
    await asks(session, tab);
    await tab.page("hidden");
    tab.busy = false;
    tab.plan?.atRest();
    await session.pass(30_000);
    expect([tab.reloads, isHere(tab, 9)]).toEqual([0, false]);
    await tab.page("visible");
    await session.pass(1000);
    expect([tab.reloads, isHere(tab, 9), reads(tab)]).toEqual([0, true, CAME_IN]);
    allIsWell(session);
  });

  it("one that is newer still is known of by then: that one is read, and comes in", async () => {
    const { session, tab } = await opens(annasPlan(), false);
    colleagueAdds(session, 9);
    await asks(session, tab);
    colleagueAdds(session, 10);
    await asks(session, tab);
    tab.busy = false;
    tab.plan?.atRest();
    await session.settle();
    expect([tab.reloads, isHere(tab, 9), isHere(tab, 10), revision(session)]).toEqual([0, true, true, 3]);
    allIsWell(session);
  });

  it("they have changed something while their own last save was set aside, and let go again: that is not written over, and they are asked", async () => {
    const { session, tab } = await opens(annasPlan(), false);
    await tab.change(moved(3));
    await session.pass(10_000);
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(7)(standing(session)) });
    await asks(session, tab);
    tab.busy = false;
    tab.plan?.atRest();
    await tab.change(moved(8));
    await session.pass(10_000);
    expect([tab.reloads, placeHere(tab), tab.shown.words]).toEqual([0, 8, "Changed elsewhere"]);
    allIsWell(session);
  });

  it("the venue has begun to review the plan since: the page that it comes in to is one to look at only", async () => {
    const { session, tab } = await opens(annasPlan(), false);
    colleagueAdds(session, 9);
    await asks(session, tab);
    session.act({ type: "review", planId: PLAN, status: "under_review" });
    await asks(session, tab);
    tab.busy = false;
    tab.plan?.atRest();
    await session.settle();
    expect([isHere(tab, 9), tab.status?.readOnly?.reason]).toEqual([true, "in-review"]);
    allIsWell(session);
  });

  it("they have taken the plan back since it was read, and for a while no answer comes: the page is loaded again once there is one, and can be changed", async () => {
    const { session, tab } = await opens(annasPlan({ review: "submitted", sentAt: "2026-12-24T09:00:00.000Z" }), false);
    colleagueAdds(session, 9);
    await asks(session, tab);
    session.answers = false;
    await tab.press("withdraw");
    const withdrawal = session.wire.find((one) => one.asked.what === "withdraw");
    if (withdrawal === undefined) throw new Error("nothing was taken back");
    session.arrive(withdrawal);
    const back = session.wire.find((one) => one.answered === withdrawal.answered);
    if (back !== undefined) session.answer(back);
    await session.settle();
    // The first tries go out again at once.
    for (let tries = 0; tries < 5 && session.wire.length > 0; tries += 1) {
      for (const one of [...session.wire]) session.lose(one, "failed");
      await session.settle();
    }
    expect(session.wire.length).toBe(0);
    tab.busy = false;
    tab.plan?.atRest();
    await session.settle();
    expect([tab.reloads, isHere(tab, 9), tab.shown.detail?.includes("Sent ") === true]).toEqual([0, false, false]);
    session.answers = true;
    await session.pass(61_000);
    expect([tab.reloads > 0, isHere(tab, 9), tab.status?.readOnly]).toEqual([true, true, null]);
    allIsWell(session);
  });

  it("the plan is somebody else's by then: what was read while it was theirs does not come in any more", async () => {
    for (const isTakenBack of [false, true]) {
      const { session, tab } = await opens(annasPlan({ review: "submitted", sentAt: "2026-12-24T09:00:00.000Z" }), false);
      colleagueAdds(session, 9);
      await asks(session, tab);
      expect(tab.status?.readOnly?.reason).toBe("sent");
      session.answers = false;
      if (isTakenBack) {
        await tab.press("withdraw");
        const withdrawal = session.wire.find((one) => one.asked.what === "withdraw");
        if (withdrawal === undefined) throw new Error("nothing was taken back");
        session.arrive(withdrawal);
      }
      session.act({ type: "claim", planId: PLAN, by: "ben" });
      session.answers = true;
      await session.settle();
      await asks(session, tab);
      tab.busy = false;
      tab.plan?.atRest();
      await session.settle();
      expect([isTakenBack, isHere(tab, 9), tab.status?.detail?.includes("Sent ") === true]).toEqual([isTakenBack, false, false]);
      allIsWell(session);
    }
  });

  it("never comes in over a change made here: then the person is asked, as before", async () => {
    const { session, tab } = await opens(annasPlan(), false);
    colleagueAdds(session, 9);
    await asks(session, tab);
    await tab.change(moved(3));
    tab.busy = false;
    tab.plan?.atRest();
    await session.pass(10_000);
    expect([tab.reloads, placeHere(tab), isHere(tab, 9), tab.shown.words]).toEqual([0, 3, false, "Changed elsewhere"]);
    allIsWell(session);
  });

  it("takes the place of this device's own last save only once that is set aside, and it can be brought back", async () => {
    const { session, tab } = await opens();
    await tab.change(moved(3));
    await session.pass(10_000);
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(7)(standing(session)) });
    await asks(session, tab);
    expect([tab.reloads, placeHere(tab), tab.offers.includes("restore")]).toEqual([0, 7, true]);
    await tab.press("restore");
    await session.pass(10_000);
    expect(placeHere(tab)).toBe(3);
    allIsWell(session);
  });

  it("they have begun something while that was set aside: it waits until they let go, and nothing is kept twice", async () => {
    const { session, tab } = await opens(annasPlan(), false);
    await tab.change(moved(3));
    await session.pass(10_000);
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(7)(standing(session)) });
    await asks(session, tab);
    tab.busy = false;
    tab.plan?.atRest();
    tab.busy = true;
    await session.settle();
    expect([tab.reloads, placeHere(tab)]).toEqual([0, 3]);
    expect(keptAside(session, tab)).toEqual([]);
    tab.busy = false;
    tab.plan?.atRest();
    await session.settle();
    expect([tab.reloads, placeHere(tab), tab.offers.includes("restore"), keptAside(session, tab)]).toEqual([0, 7, true, [3]]);
    allIsWell(session);
  });

  it("of its own last saves only the newest is kept", async () => {
    const { session, tab } = await opens();
    for (const to of [3, 4, 5]) {
      await tab.change(moved(to));
      await session.pass(10_000);
      session.act({ type: "colleague-saves", planId: PLAN, document: moved(to + 0.5)(standing(session)) });
      await asks(session, tab);
      expect([placeHere(tab), keptAside(session, tab), named(session, tab)]).toEqual([to + 0.5, [to], 1]);
    }
    await tab.press("restore");
    await session.pass(10_000);
    expect([placeHere(tab), tab.offers.includes("restore")]).toEqual([5, false]);
    allIsWell(session);
  });
});

describe("where it cannot come in, the page is loaded again as before", () => {
  it("the device does not take it", async () => {
    const { session, tab } = await opens(annasPlan(), false);
    colleagueAdds(session, 9);
    await asks(session, tab);
    session.deviceOf(tab).room = 0;
    tab.busy = false;
    tab.plan?.atRest();
    await session.settle();
    expect([tab.reloads, isHere(tab, 9)]).toEqual([1, true]);
    allIsWell(session);
  });

  it("the device is full and the plan goes on in this tab: nothing opens by itself, and nothing says that it will", async () => {
    const { session, tab } = await opens();
    session.deviceOf(tab).room = 0;
    await tab.change(moved(3));
    await session.pass(10_000);
    expect([tab.status?.keptOn, tab.shown.words]).toEqual(["tab", "Saved"]);
    colleagueAdds(session, 9);
    await asks(session, tab);
    tab.plan?.atRest();
    await session.settle();
    expect([tab.reloads, isHere(tab, 9), tab.shown.detail?.includes("A newer version is ready. Reload to open it."), tab.offers.includes("reload")]).toEqual([0, false, true, true]);
    allIsWell(session);
  });

  it("words were taken out of the plan for somebody's privacy", async () => {
    const { session, tab } = await opens(serverWith([planOf(documentOf(piece(1, { notes: "For Agnes Carmichael" }), piece(2)))]));
    session.act({ type: "erasure", planId: PLAN, name: "Agnes Carmichael" });
    colleagueAdds(session, 9);
    await asks(session, tab);
    expect([tab.reloads > 0, isHere(tab, 9), JSON.stringify(roomHere(tab)).includes("Agnes")]).toEqual([true, true, false]);
    allIsWell(session);
  });

  it("words that this page never had were taken out of the plan", async () => {
    const { session, tab } = await opens(annasPlan(), false);
    colleagueAdds(session, 9, { notes: "For Agnes Carmichael" });
    session.act({ type: "erasure", planId: PLAN, name: "Agnes Carmichael" });
    await asks(session, tab);
    tab.busy = false;
    tab.plan?.atRest();
    await session.settle();
    expect([tab.reloads, isHere(tab, 9), JSON.stringify(roomHere(tab)).includes("Agnes")]).toEqual([1, true, false]);
    allIsWell(session);
  });

  it("they are shown less of the plan than it has: whoever has it by its link alone", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: "Near the door" }), piece(2)), { owner: null })])), tab = await session.open(PLAN, { person: null });
    await tab.rests(true);
    expect(JSON.stringify(roomHere(tab))).not.toContain("Near the door");
    colleagueAdds(session, 9);
    await asks(session, tab);
    expect([tab.reloads, isHere(tab, 9)]).toEqual([1, true]);
    allIsWell(session);
  });

  it("an older plan that is still one: today's planner has written to it", async () => {
    const { session, tab } = await opens(annasPlan({ format: 1 }));
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: true, label: "Top table" });
    await asks(session, tab);
    expect([session.server.plans[PLAN]?.format, tab.reloads, roomHere(tab).some(({ label }) => label === "Top table")]).toEqual([1, 1, true]);
    allIsWell(session);
  });

  it("the page cannot say whether it is at rest: it is loaded again by a press alone", async () => {
    const session = new Session(annasPlan()), tab = await session.open(PLAN);
    colleagueAdds(session, 9);
    await asks(session, tab);
    tab.plan?.atRest();
    await session.settle();
    expect([tab.reloads, isHere(tab, 9), tab.offers.includes("reload")]).toEqual([0, false, true]);
  });

  it("the platform had to put another number in the place of one in it: a page is told of that as it opens", async () => {
    const { session, tab } = await opens();
    session.act({ type: "colleague-saves", planId: PLAN, document: added(9, { label: "A number was replaced" })(standing(session)) });
    await asks(session, tab);
    expect([tab.reloads, isHere(tab, 9)]).toEqual([1, true]);
    allIsWell(session);
  });

  it("this room cannot draw all of it: the page that opens says so, and nothing of it can be changed here", async () => {
    const { session, tab } = await opens();
    session.act({ type: "colleague-saves", planId: PLAN, document: added(9, { label: "Studio cannot show this" })(standing(session)) });
    await asks(session, tab);
    expect([tab.reloads, tab.status?.readOnly?.reason]).toEqual([1, "refused-layout"]);
    allIsWell(session);
  });

  it("the page was open to look at only, for what stood in it then", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: "Studio cannot show this" })))])), tab = await session.open(PLAN);
    await tab.rests(true);
    session.act({ type: "colleague-saves", planId: PLAN, document: documentOf(piece(1), piece(2)) });
    await asks(session, tab);
    expect([tab.reloads, tab.status?.readOnly, roomHere(tab).length]).toEqual([1, null, 2]);
    allIsWell(session);
  });

  it("an older plan that somebody has taken over since is another record, with other rules", async () => {
    const { session, tab } = await opens(annasPlan({ format: 1 }));
    session.act({ type: "colleague-saves", planId: PLAN, document: added(9)(standing(session)) });
    await asks(session, tab);
    expect([session.server.plans[PLAN]?.format, tab.reloads, isHere(tab, 9)]).toEqual([2, 1, true]);
    allIsWell(session);
  });
});

describe("beside it", () => {
  it("the other tab of the same person has it too, and neither is loaded again", async () => {
    const { session, tab } = await opens(), other = await session.open(PLAN);
    await other.rests(true);
    colleagueAdds(session, 9);
    await asks(session, tab);
    await asks(session, other);
    expect([tab.reloads, other.reloads, isHere(tab, 9), isHere(other, 9)]).toEqual([0, 0, true, true]);
    await other.change(moved(4));
    await session.pass(10_000);
    expect([place(session), standing(session).room.pieces.length, placeHere(tab)]).toEqual([4, 3, 4]);
    allIsWell(session);
  });

  it("two tabs that cannot tell who of them saves: each has it once, and neither is loaded again", async () => {
    const session = new Session(annasPlan(), { locks: false }), tabs = [await session.open(PLAN), await session.open(PLAN)];
    for (const tab of tabs) await tab.rests(false);
    await tabs[0]?.change(moved(3));
    await session.pass(10_000);
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(7)(standing(session)) });
    for (const tab of tabs) await asks(session, tab);
    for (const tab of tabs) {
      tab.busy = false;
      tab.plan?.atRest();
      await session.settle();
    }
    await session.pass(61_000);
    expect(tabs.map((tab) => [tab.reloads, placeHere(tab), keptAside(session, tab)])).toEqual([[0, 7, [3]], [0, 7, [3]]]);
    allIsWell(session);
  });

  /** Two tabs that cannot tell who of them saves, each with something in hand. */
  const twoAlone = async (): Promise<{ readonly session: Session; readonly tab: Tab; readonly other: Tab }> => {
    const session = new Session(annasPlan(), { locks: false }), tab = await session.open(PLAN), other = await session.open(PLAN);
    await tab.rests(false);
    await other.rests(false);
    return { session, tab, other };
  };

  it("both let go in one moment: their own last save is set aside once", async () => {
    const { session, tab, other } = await twoAlone();
    await tab.change(moved(3));
    await session.pass(10_000);
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(7)(standing(session)) });
    await asks(session, tab);
    await asks(session, other);
    tab.busy = false;
    other.busy = false;
    tab.plan?.atRest();
    other.plan?.atRest();
    await session.pass(61_000);
    expect([tab.reloads, other.reloads, placeHere(tab), placeHere(other), keptAside(session, tab), named(session, tab)]).toEqual([0, 0, 7, 7, [3], 1]);
    allIsWell(session);
  });

  it("the other tab knows of a newer one still: that one is read, and comes in", async () => {
    const { session, tab, other } = await twoAlone();
    colleagueAdds(session, 9);
    await asks(session, tab);
    colleagueAdds(session, 10);
    await other.page("hidden");
    await other.page("visible");
    await session.settle();
    tab.busy = false;
    tab.plan?.atRest();
    await session.settle();
    expect([tab.reloads, isHere(tab, 9), isHere(tab, 10)]).toEqual([0, true, true]);
    allIsWell(session);
  });

  it("words are taken out of the plan while it waits, and the other tab has read that: the version with the words never comes in", async () => {
    const { session, tab, other } = await twoAlone();
    colleagueAdds(session, 9, { label: "Agnes Carmichael" });
    await asks(session, tab);
    session.act({ type: "erasure", planId: PLAN, name: "Agnes Carmichael" });
    await other.page("hidden");
    await other.page("visible");
    await session.settle();
    other.busy = false;
    other.plan?.atRest();
    await session.settle();
    await session.pass(5_000);
    expect([other.reloads, isHere(other, 9), tab.reloads, isHere(tab, 9)]).toEqual([1, true, 0, true]);
    tab.busy = false;
    tab.plan?.atRest();
    await session.settle();
    await session.pass(5_000);
    const kept = heldHere(session.deviceOf(tab), null, "anna", VENUE.id, PLAN);
    expect([isHere(tab, 9), isHere(other, 9), JSON.stringify(kept).includes("Carmichael"), tab.plan?.store.read("room")?.includes("Carmichael")]).toEqual([true, true, false, false]);
    allIsWell(session);
  });

  it("the other tab knows that the venue reviews the plan now: this one is to look at only, with the newer version", async () => {
    const { session, tab, other } = await twoAlone();
    colleagueAdds(session, 9);
    await asks(session, tab);
    session.act({ type: "review", planId: PLAN, status: "under_review" });
    await other.page("hidden");
    await other.page("visible");
    await session.settle();
    tab.busy = false;
    tab.plan?.atRest();
    await session.settle();
    expect([isHere(tab, 9), tab.status?.readOnly?.reason]).toEqual([true, "in-review"]);
    allIsWell(session);
  });

  it("work from when nobody was signed in is still named, and what was opened of it is not offered anew", async () => {
    const session = new Session(annasPlan({ owner: null }));
    const before = await session.open(PLAN, { person: null });
    before.online = false;
    await before.page("offline");
    await before.change(moved(30));
    await before.types("list", '["Ada"]');
    await session.pass(5_000);
    before.close();
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    const tab = await session.open(PLAN);
    await tab.press("bring-along");
    await session.pass(5_000);
    await tab.press("mine");
    await session.pass(10_000);
    // That work was read as a stranger reads it: only the page that opens after it is one with nothing held back.
    await tab.reopen();
    await session.pass(5_000);
    await tab.rests(true);
    const had = [tab.reloads, tab.offers.includes("bring-along"), tab.shown.deviceOnly];
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 30]);
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(7)(added(9)(standing(session))) });
    await asks(session, tab);
    expect([isHere(tab, 9), tab.reloads, tab.offers.includes("bring-along"), tab.shown.deviceOnly]).toEqual([true, ...had]);
    // Only the rest of it comes now: the room that they have opened and saved before does not.
    await tab.press("bring-along");
    await session.pass(10_000);
    expect([tab.shown.words, placeHere(tab), tab.plan?.store.read("list")]).toEqual(["Saved", 7, '["Ada"]']);
    allIsWell(session);
  });

  it("a plan that its venue has is only looked at, and shows what the venue has changed", async () => {
    const { session, tab } = await opens(annasPlan({ review: "under_review" }));
    session.act({ type: "colleague-saves", planId: PLAN, document: worded(1, { label: "Top table" })(moved(6)(standing(session))) });
    await asks(session, tab);
    expect([tab.reloads, placeHere(tab), roomHere(tab)[0]?.label, tab.status?.readOnly?.reason]).toEqual([0, 6, "Top table", "in-review"]);
    allIsWell(session);
  });

  it("the venue gives the plan back with it: the page is loaded again, and can be changed", async () => {
    const { session, tab } = await opens(annasPlan({ review: "under_review" }));
    colleagueAdds(session, 9);
    session.act({ type: "review", planId: PLAN, status: "changes_requested" });
    await asks(session, tab);
    await session.pass(61_000);
    expect([isHere(tab, 9), tab.reloads > 0, tab.status?.readOnly]).toEqual([true, true, null]);
    allIsWell(session);
  });
});
