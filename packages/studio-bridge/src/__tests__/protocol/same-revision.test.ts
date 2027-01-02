import type { PlanSaveRequest } from "@omnitwin/types/plan-save";
import { describe, expect, it } from "vitest";
import { annasPlan, moved, PLAN } from "../../model/protocol/made-up.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, place, placeHere, planAt, reads, revision } from "./at-the-page.js";

// A save that is refused with a 409 while the plan's revision is the very one the device sent. No newer version stands
// behind such a refusal unless the answer says so, and each of the three has its own row in contract 4.5: only the last
// of them offers another version to look at.

const saves = (session: Session): readonly PlanSaveRequest[] => session.sent("save").flatMap((asked) => (asked.what === "save" ? [asked.body as PlanSaveRequest] : []));
const refusals = (session: Session): readonly unknown[] => session.log.flatMap(({ asked, answer }) => (asked.what === "save" && answer.kind === "response" && answer.status === 409 ? [(answer.json as { readonly code: unknown }).code] : []));

/** Anna's plan is open and saved; something of it changes on the platform with no new revision; then she moves a piece. */
async function refusedAt(change: (session: Session) => void): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(annasPlan());
  const tab = await session.open(PLAN);
  change(session);
  await tab.change(moved(3));
  await session.pass(5000);
  // The save named the revision the plan still has.
  expect([saves(session)[0]?.expectedRevision, revision(session)]).toEqual([1, 1]);
  return { session, tab };
}

describe("a 409 while the plan is at the revision the device sent", () => {
  it("ROOM_NOT_FURNISHED: it stops, says where the room opens, and offers that and no other version", async () => {
    const { session, tab } = await refusedAt((now) => {
      now.server = { ...now.server, plans: { ...now.server.plans, [PLAN]: { ...planAt(now), spaceSlug: "a-room-studio-does-not-furnish" } } };
    });
    expect(refusals(session)).toEqual(["ROOM_NOT_FURNISHED"]);
    expect([reads(tab), tab.offers, placeHere(tab)]).toEqual(["Not saved: kept on this device | This room opens in the earlier planner.", ["open-earlier-planner"], 3]);
    await session.pass(600_000);
    expect(saves(session)).toHaveLength(1);
    expect([reads(tab), tab.offers, placeHere(tab), revision(session)]).toEqual(["Not saved: kept on this device | This room opens in the earlier planner.", ["open-earlier-planner"], 3, 1]);
    allIsWell(session);
  });

  it("CONFIG_LOCKED: the plan was sent to the venue, and that is what it says; the work stays, and no other version is offered", async () => {
    const { session, tab } = await refusedAt((now) => { now.act({ type: "review", planId: PLAN, status: "submitted" }); });
    expect(refusals(session)).toEqual(["CONFIG_LOCKED"]);
    expect([tab.shown.words, tab.shown.cause, tab.shown.readOnly?.reason, placeHere(tab)]).toEqual(["Changed elsewhere", "sent", "sent", 3]);
    expect(tab.offers).toEqual(["withdraw-and-keep", "show-sent-plan", "keep-as-new-plan"]);
    await session.pass(600_000);
    expect(saves(session)).toHaveLength(1);
    allIsWell(session);
  });

  it("REVISION_CONFLICT: somebody wrote over the version in place, so there is another one, and the person chooses", async () => {
    for (const choice of ["mine", "theirs"] as const) {
      const { session, tab } = await refusedAt((now) => { now.act({ type: "older-route-writes", planId: PLAN, movesRevision: false }); });
      const other = place(session);
      expect(refusals(session)).toEqual(["REVISION_CONFLICT"]);
      expect([tab.shown.words, tab.offers, placeHere(tab)]).toEqual(["Changed elsewhere", ["mine", "theirs"], 3]);
      expect(reads(tab)).toMatch(/^Changed elsewhere \| This plan was changed today at \d{2}:\d{2}\. Your changes are only on this device until you choose\. The other version stays in “Earlier versions”, without its notes\.$/u);
      await session.pass(600_000);
      expect(saves(session)).toHaveLength(1);
      await tab.press(choice);
      await session.pass(5000);
      expect([tab.shown.words, place(session), placeHere(tab), revision(session)]).toEqual(choice === "mine" ? ["Saved", 3, 3, 2] : ["Saved", other, other, 1]);
      allIsWell(session);
    }
  });
});
