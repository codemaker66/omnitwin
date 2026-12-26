import { describe, expect, it, vi } from "vitest";
import { removeCleanCopiesOf } from "../../core/records/sign-out.js";
import { annasPlan, documentOf, moved, piece, PLAN } from "../../model/protocol/made-up.js";
import { Session } from "../../model/protocol/session.js";
import { besideThePlan } from "../../model/records/in-place.js";
import { allIsWell, place, placeHere } from "../protocol/at-the-page.js";
import { workFromNobody } from "../protocol/from-nobody.js";

// Over the device's real records, which hold more of a plan than the made-up ones: a sign-out can leave its record here without its room.
vi.mock("../../model/protocol/records.js", async (original) => ({ ...await original<object>(), ...(await import("../../model/records/in-place.js")).inASession }));

workFromNobody();

describe("a sign-out has left a version of theirs here, and then something is made with nobody signed in", () => {
  it("they sign in: it is there at the first opening, and so is the version", async () => {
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
    expect([placeHere(tab), tab.shown.detail]).toEqual([5, "Restored changes on this device."]);
    await session.pass(5000);
    expect([tab.shown.words, place(session), tab.offers, tab.shown.deviceOnly]).toEqual(["Saved", 5, ["restore"], []]);
    allIsWell(session);
  });
});
