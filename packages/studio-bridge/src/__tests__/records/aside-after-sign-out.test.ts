import { describe, expect, it, vi } from "vitest";
import { removeCleanCopiesOf } from "../../core/records/sign-out.js";
import { documentOf, moved, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";
import { Session } from "../../model/protocol/session.js";
import { besideThePlan } from "../../model/records/in-place.js";
import { allIsWell } from "../protocol/at-the-page.js";

// Over the device's real records: a sign-out reads them, and the made-up ones hold no room of Studio's.
vi.mock("../../model/protocol/records.js", async (original) => ({ ...await original<object>(), ...(await import("../../model/records/in-place.js")).inASession }));

const NOTE = "Mary Smith: nut allergy";

describe("a version set aside, and a sign-out that takes the plan's own copy", () => {
  it.each([
    ["the notes", { type: "retention-pass", planId: PLAN }],
    ["a name", { type: "erasure", planId: PLAN, name: "Mary Smith" }],
  ] as const)("%s taken out of the plan afterwards: the next opening takes them out of the version too", async (_what, removal) => {
    const written = documentOf(piece(1, { notes: NOTE }), piece(2));
    const session = new Session(serverWith([planOf(written)]));
    const tab = await session.open(PLAN);
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(written) });
    await tab.change(moved(3));
    await session.pass(5000);
    await tab.press("theirs");
    await session.pass(5000);
    const device = session.deviceOf(tab);
    const { large } = device;
    const setAside = (): string => [...large.values()].join();
    expect(setAside()).toContain(NOTE);
    tab.close();
    expect(removeCleanCopiesOf(besideThePlan(device), "anna")).toEqual({ removed: 1, kept: [{ planId: PLAN, why: "set-aside" }] });
    session.act(removal);
    const next = await session.open(PLAN);
    await session.pass(5000);
    expect([next.shown.words, next.offers, large.size, setAside().includes("Mary Smith")]).toEqual(["Saved", ["restore"], 1, false]);
    allIsWell(session);
  });
});
