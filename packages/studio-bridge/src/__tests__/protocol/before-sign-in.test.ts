import { describe, expect, it } from "vitest";
import { deviceKey, NOBODY, scopeOf } from "../../core/records/scope.js";
import { added, annasPlan, documentOf, moved, OTHER_PLAN, piece, PLAN, planOf, worded } from "../../model/protocol/made-up.js";
import { currentOf, serverWith, VENUE } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, place, placeHere, planAt, reads, revision } from "./at-the-page.js";

// ---------------------------------------------------------------------------
// Row 60: somebody arranges a plan with nobody signed in, and then signs in.
// What they made here is theirs: it comes along, and is saved or asked about
// like any work this device has kept.
// ---------------------------------------------------------------------------

const ANNA = { kind: "signed-in", personId: "anna" } as const;
const LIST = "[\"Ada\"]";
const FROM_NOBODY = "This device holds work on this plan from when nobody was signed in";

/** Nobody is signed in at a plan of nobody's. */
async function begun(plan = annasPlan({ owner: null })): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(plan);
  return { session, tab: await session.open(PLAN, { person: null }) };
}

/** What stands on the device under one person, by the names of its records. */
const under = (session: Session, person: string, name: string): string | null => session.devices[0]?.kept.get(deviceKey(scopeOf(person, VENUE.id, PLAN), "studio", name)) ?? null;

/** They sign in from this page: by its own button, which goes to the sign-in and comes back, or beside it, as the page hears. */
async function comesBack(session: Session, tab: Tab): Promise<void> {
  const goes = tab.offers.includes("sign-in");
  if (goes) {
    await tab.press("sign-in");
    tab.close();
  }
  await session.signIn(0, ANNA);
  if (goes) tab.start();
  await session.settle();
}

describe("what was made before somebody signed in", () => {
  it("the plan was saved to their account meanwhile: the page asks them to sign in to save these changes, and then they are here, and saved", async () => {
    const { session, tab } = await begun();
    await tab.change(moved(3));
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await session.pass(5000);
    expect([reads(tab), tab.offers]).toEqual(["Not saved: kept on this device | This plan was not found. If it is saved to an account, sign in to save these changes.", ["sign-in", "keep-as-new-plan"]]);

    await comesBack(session, tab);
    expect([placeHere(tab), reads(tab)]).toEqual([3, "Saving | Restored changes on this device."]);
    await session.pass(5000);
    expect([tab.shown.words, place(session), revision(session)]).toEqual(["Saved", 3, 2]);
    expect(currentOf(planAt(session)).by).toBe("device 0, anna");
    expect(under(session, NOBODY, "room")).toBe(null);
    allIsWell(session);
  });

  it("somebody signs in while the page is open and a save of it has no answer: it loads itself again, and nothing of theirs is out of sight", async () => {
    const { session, tab } = await begun();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    for (const one of [...session.wire]) session.lose(one, "failed");
    session.answers = true;
    await session.signIn(0, ANNA);
    expect([tab.reloads, placeHere(tab)]).toEqual([1, 3]);
    await session.pass(5000);
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("they were asked which version they want: they are asked again, with both still there", async () => {
    const { session, tab } = await begun();
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(documentOf(piece(1), piece(2))) });
    await tab.change(moved(3));
    await session.pass(5000);
    expect(tab.shown.state).toBe("changed-elsewhere");
    await session.signIn(0, ANNA);
    expect([tab.shown.state, placeHere(tab), place(session)]).toEqual(["changed-elsewhere", 3, 9]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("a version that they had set aside comes along with the work, and can be brought back", async () => {
    const { session, tab } = await begun();
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(documentOf(piece(1), piece(2))) });
    await tab.change(moved(3));
    await session.pass(5000);
    await tab.press("theirs");
    await session.pass(5000);
    session.answers = false;
    await tab.change(moved(4));
    await session.pass(1500);
    for (const one of [...session.wire]) session.lose(one, "failed");
    session.answers = true;
    await session.signIn(0, ANNA);
    await session.pass(5000);
    expect([tab.shown.words, place(session), tab.offers.includes("restore")]).toEqual(["Saved", 4, true]);
    await tab.press("restore");
    expect([tab.shown.words, placeHere(tab), place(session)]).toEqual(["Changed elsewhere", 3, 4]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("the larger store will not take the version set aside a second time: everything stays where it was, whole", async () => {
    const { session, tab } = await begun();
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(documentOf(piece(1), piece(2))) });
    await tab.change(moved(3));
    await session.pass(5000);
    await tab.press("theirs");
    await session.pass(5000);
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(4));
    await session.pass(5000);
    session.deviceOf(tab).refusesAside = true;
    tab.online = true;
    await session.signIn(0, ANNA);
    expect([placeHere(tab), under(session, NOBODY, "room")?.includes("\"positionX\":4")]).toEqual([9, true]);
    session.deviceOf(tab).refusesAside = false;
    await tab.reopen();
    await session.pass(5000);
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 4]);
    allIsWell(session);
  });

  it("guest names come along where they have none here of their own, also with nothing unsent beside them", async () => {
    const { session, tab } = await begun();
    await tab.types("list", LIST);
    await session.signIn(0, ANNA);
    expect([tab.plan?.store.read("list"), tab.shown.deviceOnly, under(session, NOBODY, "list")]).toEqual([LIST, ["Guest names stay on this device"], null]);
    allIsWell(session);
  });

  it("a guest list of their own is not taken the place of, and the other one stays where it is", async () => {
    const session = new Session(annasPlan({ owner: null }));
    const tab = await session.open(PLAN);
    await tab.types("list", "[\"Zoe\"]");
    await session.signIn(0, { kind: "signed-out" });
    await tab.types("list", LIST);
    await tab.change(moved(3));
    await session.signIn(0, ANNA);
    await session.pass(5000);
    expect([tab.plan?.store.read("list"), under(session, NOBODY, "list"), tab.shown.words, place(session)]).toEqual(["[\"Zoe\"]", LIST, "Saved", 3]);
    allIsWell(session);
  });

  it("work of their own that is not saved yet stays theirs: what was made with nobody signed in waits until that is saved", async () => {
    const session = new Session(annasPlan({ owner: null }));
    const own = await session.open(PLAN);
    own.online = false;
    await own.page("offline");
    await own.change(moved(5));
    own.close();
    await session.signIn(0, { kind: "signed-out" });
    const tab = await session.open(PLAN, { person: null });
    tab.online = false;
    await tab.page("offline");
    await tab.change(added(7));
    expect(under(session, NOBODY, "room")?.includes("\"positionZ\":7")).toBe(true);
    tab.online = true;
    await session.signIn(0, ANNA);
    expect([placeHere(tab), tab.shown.deviceOnly, tab.offers.includes("bring-along")]).toEqual([5, [FROM_NOBODY], false]);
    await session.pass(5000);
    expect([tab.shown.words, place(session), tab.shown.deviceOnly, tab.offers]).toEqual(["Saved", 5, [FROM_NOBODY], ["bring-along"]]);
    await tab.reopen();
    // Both are changes of the same version: they are asked.
    expect([tab.shown.state, tab.plan?.store.read("room")?.includes("\"positionZ\":7"), under(session, NOBODY, "room"), tab.shown.deviceOnly]).toEqual(["changed-elsewhere", true, null, []]);
    allIsWell(session);
  });

  it("somebody who is not given the plan is given nothing of it, and it is all there for whoever made it", async () => {
    const { session, tab } = await begun();
    await tab.change(moved(3));
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    await session.pass(5000);
    await comesBack(session, tab);
    expect([tab.outcome?.kind, tab.plan, under(session, "anna", "room")]).toEqual(["no-access", null, null]);
    expect(under(session, NOBODY, "room")?.includes("\"positionX\":3")).toBe(true);
  });

  it("with no connection, at a plan they have here already: it is on their screen, and goes when they are connected", async () => {
    const session = new Session(annasPlan({ owner: null }));
    const tab = await session.open(PLAN);
    await session.signIn(0, { kind: "signed-out" });
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(3));
    await session.pass(5000);
    await session.signIn(0, ANNA);
    await session.pass(12_000);
    expect(placeHere(tab)).toBe(3);
    tab.online = true;
    await tab.page("online");
    await session.pass(30_000);
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("notes were taken out of the plan meanwhile: they are taken out of what comes along too, and the rest is saved", async () => {
    const { session, tab } = await begun(serverWith([planOf(documentOf(piece(1, { notes: "Nut allergy" }), piece(2)), { owner: null, secret: "the secret of this plan" })]));
    session.deviceOf(tab).secrets.set(PLAN, "the secret of this plan");
    await tab.reopen();
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(3));
    session.act({ type: "retention-pass", planId: PLAN });
    tab.online = true;
    await comesBack(session, tab);
    await session.pass(5000);
    expect([tab.shown.words, place(session), JSON.stringify([...session.devices[0]?.kept ?? []]).includes("Nut allergy")]).toEqual(["Saved", 3, false]);
    allIsWell(session);
  });

  it("a plan that nothing was changed in leaves nothing to bring, and another plan's work is not touched", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null }), planOf(documentOf(piece(3)), { id: OTHER_PLAN, code: "event3", owner: null })]));
    const [tab, other] = [await session.open(PLAN, { person: null }), await session.open(OTHER_PLAN, { person: null })];
    other.online = false;
    await other.page("offline");
    await other.change(worded(3, { label: "Top table" }));
    other.close();
    await session.signIn(0, ANNA);
    await session.pass(5000);
    expect([tab.shown.words, tab.shown.detail]).toEqual(["Saved", null]);
    expect(session.devices[0]?.kept.get(deviceKey(scopeOf(NOBODY, VENUE.id, OTHER_PLAN), "studio", "room"))?.includes("Top table")).toBe(true);
  });
});
