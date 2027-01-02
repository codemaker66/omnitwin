import { describe, expect, it } from "vitest";
import { deviceKey, NOBODY, scopeOf } from "../../core/records/scope.js";
import { added, annasPlan, documentOf, moved, OTHER_PLAN, piece, PLAN, planOf, worded } from "../../model/protocol/made-up.js";
import { currentOf, serverWith, VENUE } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, place, placeHere, planAt, reads, revision } from "./at-the-page.js";

// ---------------------------------------------------------------------------
// Row 60: somebody arranges a plan with nobody signed in, and then signs in.
// What was made here is named, and is never theirs by itself, whichever way
// they signed in: a computer is used by others too. They ask for it, see it,
// and it is saved once they have said so.
// ---------------------------------------------------------------------------

const ANNA = { kind: "signed-in", personId: "anna" } as const;
const LIST = "[\"Ada\"]";
const FROM_NOBODY = "This device holds work on this plan from when nobody was signed in";
const WHOSE = "Not saved: kept on this device | This work was made here with nobody signed in. Nothing is saved until you choose.";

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

/** A change with nobody signed in whose save has no answer. */
async function unanswered(session: Session, tab: Tab, x: number): Promise<void> {
  session.answers = false;
  await tab.change(moved(x));
  await session.pass(1500);
  for (const one of [...session.wire]) session.lose(one, "failed");
  session.answers = true;
}

describe("what was made before somebody signed in", () => {
  it("the plan was saved to their account meanwhile: the page asks them to sign in, and then it is named, opens when they ask, and is saved when they say so", async () => {
    const { session, tab } = await begun();
    await tab.change(moved(3));
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await session.pass(5000);
    expect([reads(tab), tab.offers]).toEqual(["Not saved: kept on this device | This plan was not found. If it is saved to an account, sign in to save these changes.", ["sign-in", "keep-as-new-plan"]]);

    await comesBack(session, tab);
    await session.pass(60_000);
    expect([reads(tab), placeHere(tab), place(session), tab.shown.deviceOnly, tab.offers]).toEqual(["Saved", 0, 0, [FROM_NOBODY], ["bring-along"]]);
    const made = under(session, NOBODY, "room");
    await tab.press("bring-along");
    await session.pass(60_000);
    expect([reads(tab), placeHere(tab), place(session), tab.offers, tab.shown.deviceOnly]).toEqual([WHOSE, 3, 0, ["mine", "theirs"], []]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), revision(session), currentOf(planAt(session)).by]).toEqual(["Saved", 3, 2, "device 0, anna"]);
    // It was a copy: what they made is under nobody's name still, and is not named to them again.
    expect([under(session, NOBODY, "room"), tab.shown.deviceOnly]).toEqual([made, []]);
    allIsWell(session);
  });

  it("somebody signs in while the page is open and a save of it has no answer: it loads itself again, and says what is here", async () => {
    const { session, tab } = await begun();
    await unanswered(session, tab, 3);
    await session.signIn(0, ANNA);
    await session.pass(60_000);
    expect([tab.reloads, tab.shown.words, placeHere(tab), place(session), tab.shown.deviceOnly]).toEqual([1, "Saved", 0, 0, [FROM_NOBODY]]);
    allIsWell(session);
  });

  it("they were asked which version they want: they are asked again once they have opened it, with both still there", async () => {
    const { session, tab } = await begun();
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(documentOf(piece(1), piece(2))) });
    await tab.change(moved(3));
    await session.pass(5000);
    expect(tab.shown.state).toBe("changed-elsewhere");
    await session.signIn(0, ANNA);
    expect([tab.shown.words, placeHere(tab), tab.shown.deviceOnly]).toEqual(["Saved", 9, [FROM_NOBODY]]);
    await tab.press("bring-along");
    expect([tab.shown.words, placeHere(tab), place(session)]).toEqual(["Changed elsewhere", 3, 9]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("a version set aside beside the work: it is named once they have kept the work, comes when they ask, and is asked about when it is brought back", async () => {
    const { session, tab } = await begun();
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(documentOf(piece(1), piece(2))) });
    await tab.change(moved(3));
    await session.pass(5000);
    await tab.press("theirs");
    await session.pass(5000);
    await unanswered(session, tab, 4);
    await session.signIn(0, ANNA);
    await tab.press("bring-along");
    expect([placeHere(tab), tab.offers, tab.shown.deviceOnly]).toEqual([4, ["mine", "theirs"], []]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), tab.shown.deviceOnly, tab.offers]).toEqual(["Saved", 4, [FROM_NOBODY], ["restore", "bring-along"]]);
    await tab.press("bring-along");
    await session.pass(5000);
    expect([tab.shown.words, tab.shown.deviceOnly, tab.offers]).toEqual(["Saved", [], ["restore"]]);
    await tab.press("restore");
    await session.pass(60_000);
    expect([tab.shown.state, placeHere(tab), place(session), tab.offers]).toEqual(["changed-elsewhere", 3, 4, ["mine", "theirs"]]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), tab.shown.deviceOnly]).toEqual(["Saved", 3, []]);
    allIsWell(session);
  });

  it("guest names alone: they are named, and a copy comes when they ask", async () => {
    const { session, tab } = await begun();
    await tab.types("list", LIST);
    await session.signIn(0, ANNA);
    expect([tab.plan?.store.read("list"), tab.shown.deviceOnly, tab.offers]).toEqual([null, [FROM_NOBODY], ["bring-along"]]);
    await tab.press("bring-along");
    expect([tab.shown.words, tab.plan?.store.read("list"), tab.shown.deviceOnly, tab.offers, under(session, NOBODY, "list")]).toEqual(["Saved", LIST, ["Guest names stay on this device"], [], LIST]);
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
    await tab.press("bring-along");
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.plan?.store.read("list"), under(session, NOBODY, "list"), tab.shown.words, place(session), tab.shown.deviceOnly]).toEqual(["[\"Zoe\"]", LIST, "Saved", 3, ["Guest names stay on this device"]]);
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
    const made = under(session, NOBODY, "room");
    expect(made?.includes("\"positionZ\":7")).toBe(true);
    tab.online = true;
    await session.signIn(0, ANNA);
    expect([placeHere(tab), tab.shown.deviceOnly, tab.offers.includes("bring-along")]).toEqual([5, [FROM_NOBODY], false]);
    await session.pass(5000);
    expect([tab.shown.words, place(session), tab.shown.deviceOnly, tab.offers]).toEqual(["Saved", 5, [FROM_NOBODY], ["bring-along"]]);
    await tab.press("bring-along");
    // Both are changes of the same version: they are asked.
    expect([tab.shown.words, tab.plan?.store.read("room")?.includes("\"positionZ\":7"), under(session, NOBODY, "room"), tab.shown.deviceOnly]).toEqual(["Changed elsewhere", true, made, []]);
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

  it("with no connection, at a plan they have here already: it opens when they ask, and is saved once they are connected and have said so", async () => {
    const session = new Session(annasPlan({ owner: null }));
    const tab = await session.open(PLAN);
    await session.signIn(0, { kind: "signed-out" });
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(3));
    await session.pass(5000);
    await session.signIn(0, ANNA);
    await session.pass(12_000);
    expect([placeHere(tab), tab.shown.deviceOnly, tab.offers]).toEqual([0, [FROM_NOBODY], ["retry", "bring-along"]]);
    await tab.press("bring-along");
    await session.pass(12_000);
    expect([tab.shown.words, placeHere(tab)]).toEqual(["Offline: kept on this device", 3]);
    tab.online = true;
    await tab.page("online");
    await session.pass(30_000);
    expect([reads(tab), tab.offers, place(session)]).toEqual([WHOSE, ["mine", "theirs"], 0]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("notes were taken out of the plan meanwhile: they are not in what opens, nor in what is saved", async () => {
    const { session, tab } = await begun(serverWith([planOf(documentOf(piece(1, { notes: "Nut allergy" }), piece(2)), { owner: null, secret: "the secret of this plan" })]));
    session.deviceOf(tab).secrets.set(PLAN, "the secret of this plan");
    await tab.reopen();
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(3));
    session.act({ type: "retention-pass", planId: PLAN });
    tab.online = true;
    await comesBack(session, tab);
    await tab.press("bring-along");
    expect([placeHere(tab), JSON.stringify(tab.plan?.store.read("room")).includes("Nut allergy")]).toEqual([3, false]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), under(session, "anna", "room")?.includes("Nut allergy")]).toEqual(["Saved", 3, false]);
    allIsWell(session);
  });

  it("a plan that nothing was changed in leaves nothing to name, and another plan's work is not touched", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null }), planOf(documentOf(piece(3)), { id: OTHER_PLAN, code: "event3", owner: null })]));
    const [tab, other] = [await session.open(PLAN, { person: null }), await session.open(OTHER_PLAN, { person: null })];
    other.online = false;
    await other.page("offline");
    await other.change(worded(3, { label: "Top table" }));
    other.close();
    await session.signIn(0, ANNA);
    await session.pass(5000);
    expect([tab.shown.words, tab.shown.detail, tab.shown.deviceOnly]).toEqual(["Saved", "Not in an account: kept until Sunday 12:00.", []]);
    expect(session.devices[0]?.kept.get(deviceKey(scopeOf(NOBODY, VENUE.id, OTHER_PLAN), "studio", "room"))?.includes("Top table")).toBe(true);
  });
});
