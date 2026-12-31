import { describe, expect, it, vi } from "vitest";
import { removeCleanCopiesOf } from "../../core/records/sign-out.js";
import { annasPlan, documentOf, moved, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";
import { Session } from "../../model/protocol/session.js";
import { besideThePlan } from "../../model/records/in-place.js";
import { allIsWell, place, placeHere, standing } from "../protocol/at-the-page.js";
import { workFromNobody } from "../protocol/from-nobody.js";

// Over the device's real records, which hold more of a plan than the made-up ones: a sign-out can leave its record here without its room.
vi.mock("../../model/protocol/records.js", async (original) => ({ ...await original<object>(), ...(await import("../../model/records/in-place.js")).inASession }));

workFromNobody();

describe("a sign-out has left a version of theirs here", () => {
  it("then something is made with nobody signed in, and they sign in: both are named, and neither has gone for the other", async () => {
    const session = new Session(annasPlan({ owner: null }));
    const tab = await session.open(PLAN);
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(documentOf(piece(1), piece(2))) });
    await tab.change(moved(3));
    await session.pass(5000);
    await tab.press("theirs");
    await session.pass(5000);
    tab.close();
    expect(removeCleanCopiesOf(besideThePlan(session.deviceAt(0)), "anna")).toEqual({ removed: 1, kept: [{ planId: PLAN, why: "set-aside" }] });
    await session.signIn(0, { kind: "signed-out" });
    tab.start();
    await session.settle();
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(5));
    tab.online = true;
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    expect([placeHere(tab), tab.shown.detail]).toEqual([9, "Not in an account: kept until Sunday 12:00. Your version from 12:00 is kept on this device until 23 January."]);
    expect([tab.offers, tab.shown.deviceOnly]).toEqual([["restore", "bring-along"], ["This device holds work on this plan from when nobody was signed in"]]);
    await tab.press("bring-along");
    expect(placeHere(tab)).toBe(5);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 5]);
    // What stood there before, and the version of theirs before that.
    const aside = [...session.deviceAt(0).large.values()].map((version) => JSON.stringify(version));
    expect([aside.length, ...[9, 3].map((was) => aside.some((version) => version.replaceAll("\\", "").includes(`"positionX":${String(was)},`)))]).toEqual([2, true, true]);
    allIsWell(session);
  });

  it("a name is erased from the plan while nobody is signed in: it is not in the version when they bring that back", async () => {
    for (const erasures of [1, 2]) {
      const session = new Session(serverWith([planOf(documentOf(piece(1, { label: "Mary Smith" }), piece(2)))]));
      const tab = await session.open(PLAN);
      session.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(documentOf(piece(1, { label: "Mary Smith" }), piece(2))) });
      await tab.change(moved(3));
      await session.pass(5000);
      await tab.press("theirs");
      await session.pass(5000);
      tab.close();
      removeCleanCopiesOf(besideThePlan(session.deviceAt(0)), "anna");
      await session.signIn(0, { kind: "signed-out" });
      session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
      if (erasures === 2) session.act({ type: "erasure", planId: PLAN, name: "Somebody Else" });
      await session.signIn(0, { kind: "signed-in", personId: "anna" });
      tab.start();
      await session.settle();
      await session.pass(5000);
      const holds = (): boolean => session.devices.some(({ kept, large }) => JSON.stringify([[...kept.values()], [...large.values()]]).includes("Mary Smith"));
      expect(holds(), `after ${String(erasures)}`).toBe(false);
      await tab.press("restore");
      expect([placeHere(tab), tab.plan?.store.read("room")?.includes("Mary Smith")]).toEqual([3, false]);
      await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, place(session), standing(session).room.pieces[0]?.label]).toEqual(["Saved", 3, "Erased"]);
      allIsWell(session);
    }
  });
});
