import type { PlanBrief } from "@omnitwin/types/plan-brief";
import { describe, expect, it, vi } from "vitest";
import { activity, briefOf, moved, PLAN, planOf, said } from "../../model/protocol/made-up.js";
import { serverWith, type ServerState } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, standing } from "../protocol/at-the-page.js";
import { eventDetails, WITH_EVENT } from "../protocol/event-details.js";

// Over the device's real records: Studio keeps an event in a record of its own, with remarks that never leave the device.
vi.mock("../../model/protocol/records.js", async (original) => ({ ...await original<object>(), ...(await import("../../model/records/in-place.js")).inASession }));

eventDetails();

describe("what they noted for themselves beside an activity", () => {
  const NOTE = "Aunt Vera must not sit by the door";
  const event = (tab: Tab): { plan: { notes: string; entries: { note: string }[] } } => JSON.parse(tab.plan?.store.read("event") ?? "null") as never;
  const noted = async (server: ServerState = serverWith([planOf(WITH_EVENT)])): Promise<readonly [Session, Tab]> => {
    const session = new Session(server);
    const tab = await session.open(PLAN);
    const { plan, ...rest } = event(tab);
    expect(await tab.types("event", JSON.stringify({ ...rest, plan: { ...plan, entries: plan.entries.map((one) => ({ ...one, note: NOTE })) } }))).toBe(true);
    await session.pass(5000);
    return [session, tab];
  };
  const colleague = async (session: Session, tab: Tab, brief: PlanBrief | null): Promise<void> => {
    session.act({ type: "colleague-saves", planId: PLAN, document: { ...standing(session), brief } });
    await session.pass(61_000);
    await tab.rests(true);
    await session.pass(61_000);
  };

  it("a colleague puts another activity in its place: the newer plan opens by itself, and the note is in their team notes", async () => {
    const [session, tab] = await noted();
    await colleague(session, tab, briefOf({ schedule: [activity(2, { use: "Supper" })] }, WITH_EVENT.brief));
    expect(event(tab).plan.entries.map(({ note }) => note)).toEqual([""]);
    expect(event(tab).plan.notes).toContain(`Activity at 19:00, no longer in the running order: ${NOTE}`);
    allIsWell(session);
  });

  it("a colleague takes the whole event out and gives it again: the note is still there, once", async () => {
    const [session, tab] = await noted();
    await colleague(session, tab, null);
    expect(event(tab).plan.notes).toContain(NOTE);
    await colleague(session, tab, WITH_EVENT.brief);
    expect([event(tab).plan.entries.length, event(tab).plan.notes.split(NOTE).length]).toEqual([1, 2]);
    allIsWell(session);
  });

  it("they are not given the event for a while: the note is among their own, and is still there once they are given it again", async () => {
    const [session, tab] = await noted(serverWith([planOf(WITH_EVENT, { owner: null, secret: "a secret of another browser" })], { staff: ["anna"] }));
    for (const staff of [[], ["anna"]]) {
      session.server = { ...session.server, staff };
      await tab.reopen();
      await session.pass(5000);
      expect([staff.length, event(tab).plan.entries.length, event(tab).plan.notes.split(NOTE).length]).toEqual([staff.length, staff.length, 2]);
    }
    allIsWell(session);
  });

  it("a note written since a version was set aside is the one that stays when that version is brought back", async () => {
    const [session, tab] = await noted();
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(3));
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(standing(session)) });
    tab.online = true;
    await tab.page("online");
    await session.pass(5000);
    await tab.press("theirs");
    await session.pass(5000);
    const { plan, ...rest } = event(tab);
    expect(await tab.types("event", JSON.stringify({ ...rest, plan: { ...plan, entries: plan.entries.map((one) => ({ ...one, note: "She may sit there" })) } }))).toBe(true);
    await session.pass(5000);
    await tab.press("restore");
    await session.pass(5000);
    expect([event(tab).plan.entries.map(({ note }) => note), event(tab).plan.notes.includes(NOTE)]).toEqual([["She may sit there"], false]);
    allIsWell(session);
  });

  it("a note that only this tab has, with a full device: whoever leaves is asked first", async () => {
    const session = new Session(serverWith([planOf(WITH_EVENT)]));
    const tab = await session.open(PLAN);
    const { plan, ...rest } = event(tab);
    expect(tab.asksBeforeLeaving).toBe(false);
    session.deviceOf(tab).full = true;
    expect(await tab.types("event", JSON.stringify({ ...rest, plan: { ...plan, entries: plan.entries.map((one) => ({ ...one, note: NOTE })) } }))).toBe(true);
    await session.pass(5000);
    expect([tab.asksBeforeLeaving, tab.shown.deviceOnly]).toEqual([true, ["Event notes stay in this tab"]]);
    allIsWell(session);
  });

  it("an event said with nobody signed in, with nothing noted beside it, under a plan that has its own: nobody is offered work that a press would not bring", async () => {
    const session = new Session(serverWith([planOf(WITH_EVENT, { owner: null, secret: "a secret of another browser" })], { staff: ["anna"] }));
    const tab = await session.open(PLAN, { person: null });
    await tab.change(said({ title: "Our dinner" }));
    const { plan, ...rest } = event(tab);
    expect(await tab.types("event", JSON.stringify({ ...rest, plan: { ...plan, notes: "" } }))).toBe(true);
    await session.pass(5000);
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    await session.pass(5000);
    expect([tab.shown.words, tab.offers]).toEqual(["Saved", []]);
    allIsWell(session);
  });

  it("an earlier version of theirs that has no such activity is brought back: the note does not go with the version it takes the place of", async () => {
    const session = new Session(serverWith([planOf({ ...WITH_EVENT, brief: null })]));
    const tab = await session.open(PLAN);
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(3));
    session.act({ type: "colleague-saves", planId: PLAN, document: { ...standing(session), brief: WITH_EVENT.brief } });
    tab.online = true;
    await tab.page("online");
    await session.pass(5000);
    await tab.press("theirs");
    await session.pass(5000);
    const { plan, ...rest } = event(tab);
    expect(await tab.types("event", JSON.stringify({ ...rest, plan: { ...plan, entries: plan.entries.map((one) => ({ ...one, note: NOTE })) } }))).toBe(true);
    await session.pass(5000);
    await tab.press("restore");
    await session.pass(5000);
    expect(event(tab).plan.notes).toContain(NOTE);
    allIsWell(session);
  });

  it("a question for the venue does not go with a plan that is sent: the form says so by the name that its field has", async () => {
    const session = new Session(serverWith([planOf(WITH_EVENT)], { switches: { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } }));
    const tab = await session.open(PLAN);
    const { plan, ...rest } = event(tab);
    await tab.types("event", JSON.stringify({ ...rest, plan: { ...plan, notes: "", questions: "Can we visit before we decide?" } }));
    await session.pass(5000);
    await tab.opensForm();
    expect([tab.shown.deviceOnly, tab.form.lines.at(-1)]).toEqual([["Questions for the venue stay on this device"], "Questions for the venue stay on this device and do not go."]);
  });
});
