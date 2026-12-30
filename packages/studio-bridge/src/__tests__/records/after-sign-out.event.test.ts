import { describe, expect, it, vi } from "vitest";
import { removeCleanCopiesOf } from "../../core/records/sign-out.js";
import { documentOf, piece, PLAN, planOf, said } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";
import { Session } from "../../model/protocol/session.js";
import { besideThePlan } from "../../model/records/in-place.js";
import { allIsWell, reads } from "../protocol/at-the-page.js";
import { eventHere, eventThere, STAYS, staysHere, WITH_EVENT } from "../protocol/event-details.js";

// Over the device's real records: a sign-out reads them, and the made-up ones hold no room of Studio's.
vi.mock("../../model/protocol/records.js", async (original) => ({ ...await original<object>(), ...(await import("../../model/records/in-place.js")).inASession }));

describe("an event of theirs under a plan whose own they are not given, and a sign-out that takes the plan's copy", () => {
  it.each([["the plan has an event", WITH_EVENT], ["the plan has none", documentOf(piece(1), piece(2))]] as const)("where %s, theirs is there when they sign in here again, and the page says that it stays", async (_what, document) => {
    const session = new Session(serverWith([planOf(document, { owner: null, secret: "a secret of another browser" })]));
    const tab = await session.open(PLAN, { person: "anna" });
    await tab.change(said({ title: "Our dinner" }));
    await session.pass(5000);
    expect([reads(tab), staysHere(tab)]).toEqual(["Saved | Not in an account: kept until Sunday 12:00.", [STAYS]]);
    tab.close();
    const kept = [{ planId: PLAN, why: "device-only-records" }];
    expect(removeCleanCopiesOf(besideThePlan(session.deviceOf(tab)), "anna")).toEqual({ removed: 0, kept });
    const next = await session.open(PLAN, { person: "anna" });
    await session.pass(5000);
    expect([reads(next), eventHere(next)?.title, staysHere(next), eventThere(session)]).toEqual(["Saved | Not in an account: kept until Sunday 12:00.", "Our dinner", [STAYS], document.brief]);
    allIsWell(session);
  });

  it("where they are given the plan's own by the time they are back, theirs is set aside and can be brought back", async () => {
    const session = new Session(serverWith([planOf(WITH_EVENT, { owner: null, secret: "a secret of another browser" })]));
    const tab = await session.open(PLAN, { person: "anna" });
    await tab.change(said({ title: "Our dinner" }));
    await session.pass(5000);
    tab.close();
    removeCleanCopiesOf(besideThePlan(session.deviceOf(tab)), "anna");
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    const next = await session.open(PLAN, { person: "anna" });
    await session.pass(5000);
    expect([next.shown.words, eventHere(next), next.offers]).toEqual(["Saved", WITH_EVENT.brief, ["restore"]]);
    await next.press("restore");
    await session.pass(5000);
    expect(eventHere(next)?.title).toBe("Our dinner");
    allIsWell(session);
  });
});

describe("what somebody wrote down for themselves beside a plan's event, and a sign-out", () => {
  it.each([["who is given the event still", ["anna"], WITH_EVENT.brief], ["who is not given it any more", [], null]] as const)("%s: only their own words waited there", async (_who, staff, brief) => {
    const session = new Session(serverWith([planOf(WITH_EVENT, { owner: null, secret: "a secret of another browser" })], { staff: ["anna"] }));
    const tab = await session.open(PLAN, { person: "anna" });
    tab.close();
    const device = session.deviceOf(tab);
    expect(removeCleanCopiesOf(besideThePlan(device), "anna")).toMatchObject({ removed: 1 });
    expect([...device.kept.values()].join()).not.toContain("Mary Smith");
    session.server = { ...session.server, staff };
    const next = await session.open(PLAN, { person: "anna" });
    await session.pass(5000);
    expect([reads(next), eventHere(next), staysHere(next)]).toEqual(["Saved | Not in an account: kept until Sunday 12:00.", brief, []]);
    allIsWell(session);
  });
});
