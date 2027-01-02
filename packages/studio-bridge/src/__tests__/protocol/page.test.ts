import { isIdOfASecret, planIdOfSecret } from "@omnitwin/types/plan-new-id";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { describe, expect, it } from "vitest";
import { NOTICE_WORDS, REASON_WORDS } from "../../core/protocol/words.js";
import { deviceKey, scopeOf } from "../../core/records/scope.js";
import { added, annasPlan, documentOf, moved, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
import { currentOf, serverWith, VENUE } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import type { RequestAuth } from "../../ports/index.js";
import type { ActionId } from "../../ports/studio-surface.js";
import { allIsWell, place, placeHere, reads, revision } from "./at-the-page.js";

const opened = async (): Promise<{ readonly session: Session; readonly tab: Tab }> => {
  const session = new Session(annasPlan());
  return { session, tab: await session.open(PLAN) };
};

describe("what a page asks its browser", () => {
  it("row 24: while unsent work is kept in this tab only, leaving asks first, and it stops asking once it is saved", async () => {
    const { session, tab } = await opened();
    await tab.change(moved(2));
    expect(tab.asksBeforeLeaving).toBe(false);
    session.deviceOf(tab).full = true;
    await tab.change(moved(3));
    expect([tab.asksBeforeLeaving, tab.shown.keptOn]).toEqual([true, "tab"]);
    await session.pass(5000);
    expect([tab.asksBeforeLeaving, tab.shown.words, place(session)]).toEqual([false, "Saved", 3]);
    allIsWell(session);
  });

  it("row 23: it asks for this site's storage to be kept at the first unsent work, and once", async () => {
    const { session, tab } = await opened();
    expect(tab.askedToKeepStorage).toBe(0);
    for (const at of [1, 2, 3]) {
      await tab.change(moved(at));
      await session.pass(5000);
    }
    expect(tab.askedToKeepStorage).toBe(1);
  });

  it("the words say where the work is, and never the device when only this tab has it", async () => {
    const { session, tab } = await opened();
    session.deviceOf(tab).full = true;
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(3));
    expect(reads(tab)).toBe("Offline: kept in this tab");
    expect(tab.shown.keptOn).toBe("tab");
    allIsWell(session);
  });

  it("row 24: guest names that only this tab has: the words say so, leaving asks first, and no end of a sign-in takes them away", async () => {
    const { session, tab } = await opened();
    session.deviceOf(tab).full = true;
    await tab.types("list", "[\"Ada\"]");
    expect([tab.shown.words, tab.shown.deviceOnly, tab.asksBeforeLeaving]).toEqual(["Saved", ["Guest names stay in this tab"], true]);
    for (const now of [{ kind: "signed-out" }, { kind: "signed-in", personId: "ben" }] as const) {
      await session.signIn(0, now);
      expect([tab.reloads, reads(tab), tab.offers, tab.asksBeforeLeaving]).toEqual([0, "Saved | Your sign-in has ended. Changes save when you sign in.", ["sign-in"], true]);
    }
    await session.signIn(0, { kind: "signed-in", personId: "anna" });
    await tab.change(moved(3));
    await session.pass(5000);
    expect([tab.reloads, reads(tab), place(session), tab.plan?.store.read("list")]).toEqual([0, "Saved", 3, "[\"Ada\"]"]);
    allIsWell(session);
  });

  it("rows 22 and 57: this device's records are gone, and then the plan is not theirs any more: the page goes on saying what a reload would put right", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await session.pass(61_000);
    await session.clear(0);
    await tab.change(moved(3));
    const says = [reads(tab), tab.offers];
    expect(says).toEqual([`Not saved | ${REASON_WORDS.fault}`, ["reload"]]);
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    for (const asked of session.wire) session.arrive(asked);
    expect(session.wire.map(({ asked, answer }) => [asked.what, answer?.kind === "response" ? answer.status : null])).toEqual([["state", 403]]);
    for (const asked of session.wire) session.answer(asked);
    await session.settle();
    expect([reads(tab), tab.offers]).toEqual(says);
  });

  it("guest names that only this tab has: a Reload that the page offers asks them first, and who stays has them still", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: "Old" }), piece(2)))]));
    const tab = await session.open(PLAN);
    session.deviceOf(tab).full = true;
    await tab.types("list", "[\"Ada\"]");
    session.act({ type: "retention-pass", planId: PLAN });
    await session.pass(120_000);
    expect([tab.reloads, tab.offers]).toEqual([0, ["reload"]]);
    tab.stays = true;
    await tab.press("reload");
    expect([tab.reloads, tab.over, tab.plan?.store.read("list"), tab.asksBeforeLeaving]).toEqual([1, 0, "[\"Ada\"]", true]);
    tab.stays = false;
    await tab.press("reload");
    expect([tab.reloads, reads(tab), tab.asksBeforeLeaving]).toEqual([2, `Saved | ${NOTICE_WORDS.wordsChanged({ pieces: 1, event: false })}`, false]);
    allIsWell(session);
  });

  it("set-ups that only this tab has are not in a new plan: keeping the work as one asks before it goes there", async () => {
    const { session, tab } = await opened();
    session.deviceOf(tab).full = true;
    await tab.types("setups", "{\"dinner\":1}");
    session.deviceOf(tab).full = false;
    session.act({ type: "delete", planId: PLAN });
    await tab.change(moved(3));
    await session.pass(65_000);
    expect(tab.offers).toEqual(["keep-as-new-plan"]);
    await tab.press("keep-as-new-plan");
    await session.pass(5000);
    expect([tab.went.map(({ kind }) => kind), tab.asksBeforeLeaving, tab.over]).toEqual([["plan"], true, 0]);
    allIsWell(session);
  });

  it("a plan that was laid out by Studio can be kept as a new one, and one with guests at its tables cannot: they would be left behind", async () => {
    for (const [name, offers] of [["request", ["keep-as-new-plan"]], ["list", []]] as const) {
      const { session, tab } = await opened();
      await tab.types(name, "{\"laid\":[]}");
      await tab.change(moved(3));
      session.act({ type: "delete", planId: PLAN });
      await session.pass(65_000);
      expect([name, tab.offers]).toEqual([name, offers]);
      if (offers.length === 0) continue;
      await tab.press("keep-as-new-plan");
      await session.pass(5000);
      expect(tab.went.map(({ kind }) => kind)).toEqual(["plan"]);
      allIsWell(session);
    }
  });

  it("asked before leaving, they stay and go on: pressed again it makes another new plan, and the first one is left as it was made", async () => {
    const { session, tab } = await opened();
    session.deviceOf(tab).full = true;
    await tab.types("setups", "{\"dinner\":1}");
    session.deviceOf(tab).full = false;
    session.act({ type: "delete", planId: PLAN });
    await tab.change(moved(3));
    await session.pass(65_000);
    tab.stays = true;
    await tab.press("keep-as-new-plan");
    await session.pass(5000);
    const [first] = tab.went;
    await tab.change(moved(4));
    await session.pass(5000);
    await tab.press("keep-as-new-plan");
    await session.pass(5000);
    const second = tab.went.at(-1);
    expect([tab.went.length, first?.kind === "plan" && second?.kind === "plan" && first.ref !== second.ref]).toEqual([2, true]);
    const rooms = [first, second].map((to) => (to?.kind === "plan" ? [...session.deviceOf(tab).kept].find(([key]) => key.includes(to.ref) && key.endsWith("room"))?.[1] ?? "null" : "null"));
    expect(rooms.map((room) => (JSON.parse(room) as PlanSentDocumentV1).room.pieces[0]?.positionX)).toEqual([3, 4]);
  });

  it("guest names that the device had before it was full stay on it: nothing asks, and the page of somebody who signs out goes", async () => {
    const { session, tab } = await opened();
    await tab.types("list", "[\"Ada\"]");
    session.deviceOf(tab).full = true;
    await tab.change(moved(3));
    await session.pass(5000);
    expect([tab.shown.keptOn, tab.shown.words, tab.shown.deviceOnly, tab.asksBeforeLeaving]).toEqual(["tab", "Saved", ["Guest names stay on this device"], false]);
    await session.signIn(0, { kind: "signed-out" });
    expect([tab.reloads, [...session.deviceOf(tab).kept.values()].includes("[\"Ada\"]")]).toEqual([1, true]);
  });

  it("a device that fills up between the change and the save's own record: the words say so before the save goes", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    expect(tab.shown.keptOn).toBe("device");
    session.deviceOf(tab).full = true;
    await session.pass(1500);
    expect([session.wire.length, tab.shown.keptOn, tab.asksBeforeLeaving]).toEqual([1, "tab", true]);
    allIsWell(session);
  });
});

describe("a save and what is on this device before it goes", () => {
  it("a page that waits for no sign-in: its id is on the device first, and with the device full the words say so first", async () => {
    for (const full of [false, true]) {
      const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
      const tab = await session.open(PLAN, { person: null });
      await tab.change(moved(3));
      session.deviceOf(tab).full = full;
      await session.pass(1500);
      expect([tab.shown.words, tab.shown.keptOn, place(session)]).toEqual(["Saved", full ? "tab" : "device", 3]);
      allIsWell(session);
    }
  });

  it("the plan is with the venue and is withdrawn: what was read is written down, and the save waits for its own id to be", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
    const tab = await session.open(PLAN, { person: null });
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await tab.change(moved(3));
    await session.pass(5000);
    expect(tab.shown.cause).toBe("sent");
    session.act({ type: "review", planId: PLAN, status: "withdrawn" });
    await session.pass(61_000);
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("the room's record has gone from the device without a word, between a change and its save: nothing is sent, and a reload is offered", async () => {
    const { session, tab } = await opened();
    await tab.change(moved(3));
    session.deviceOf(tab).kept.delete(deviceKey(scopeOf("anna", VENUE.id, PLAN), "studio", "room"));
    await session.pass(5000);
    expect([reads(tab), tab.offers, session.sent("save")]).toEqual([`Not saved | ${REASON_WORDS.fault}`, ["reload"], []]);
  });

  it.each([
    ["deleted", "anna", { type: "delete", planId: PLAN }, REASON_WORDS.gone],
    ["saved to somebody's account", null, { type: "claim", planId: PLAN, by: "ben" }, REASON_WORDS.signInToOpen],
  ] as const)("everything on the device is cleared under unsent work, and then the plan is %s: nothing is called kept, and no sign-in is said to save it", async (_what, person, act, why) => {
    const session = new Session(annasPlan({ owner: person }));
    const tab = await session.open(PLAN, { person });
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(3));
    await session.clear(0);
    expect(reads(tab)).toBe(`Not saved | ${REASON_WORDS.fault}`);
    session.act(act);
    await tab.page("hidden");
    tab.online = true;
    await tab.page("online");
    await tab.page("visible");
    await session.pass(5000);
    expect(reads(tab)).toBe(`Not saved | ${why}`);
  });
});

describe("leaving the page", () => {
  it("work that only this tab holds: no reload is made by itself, Studio at rest or not, and a press has the browser ask first", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: "Old" }), piece(2)))]));
    const tab = await session.open(PLAN);
    session.deviceOf(tab).full = true;
    await tab.change(moved(3));
    session.act({ type: "retention-pass", planId: PLAN });
    await session.pass(5000);
    await tab.rests(true);
    await session.pass(120_000);
    expect([tab.reloads, tab.offers, tab.shown.words, tab.asksBeforeLeaving]).toEqual([0, ["reload"], "Not saved: kept in this tab", true]);
    allIsWell(session);
    await tab.press("reload");
    expect(tab.reloads).toBe(1);
    allIsWell(session);
  });

  it("they press Reload, and answer the browser that they stay: the page goes on, takes what they do next, and Studio is not told that it is over", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: "Old" }), piece(2)))]));
    const tab = await session.open(PLAN);
    session.deviceOf(tab).full = true;
    await tab.change(moved(3));
    session.act({ type: "retention-pass", planId: PLAN });
    await session.pass(5000);
    tab.stays = true;
    await tab.press("reload");
    expect([tab.reloads, tab.over]).toEqual([1, 0]);
    await tab.change(moved(7));
    expect([tab.shown.words, tab.asksBeforeLeaving]).toEqual(["Not saved: kept in this tab", true]);
    allIsWell(session);
    tab.stays = false;
    await tab.press("reload");
    expect([tab.reloads, tab.over]).toEqual([2, 0]);
    allIsWell(session);
  });

  it("a page that goes for good says so to Studio first, whether it loads itself again or goes to a new plan", async () => {
    const { session, tab } = await opened();
    await tab.rests(true);
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(9)(documentOf(piece(1), piece(2, { label: "A number was replaced" }))) });
    await session.pass(125_000);
    expect([tab.reloads, tab.over, placeHere(tab)]).toEqual([1, 1, 9]);
    const { session: other, tab: sent } = await opened();
    other.act({ type: "review", planId: PLAN, status: "submitted" });
    await sent.change(moved(3));
    await other.pass(5000);
    await sent.press("keep-as-new-plan");
    expect([sent.went.map(({ kind }) => kind), sent.over]).toEqual([["plan"], 1]);
    expect(() => sent.plan?.store.write("list", "[]")).toThrow();
  });

  it("each action that leaves gives one target and no address, with the work on the device before it", async () => {
    const { session, tab } = await opened();
    session.deviceOf(tab).olderDrafts = [{ planId: PLAN, person: "anna" }];
    session.deviceOf(tab).studioDraft = true;
    await tab.reopen();
    session.answers = false;
    await tab.change(moved(3));
    for (const action of ["open-earlier-planner", "open-device-draft"] satisfies readonly ActionId[]) await tab.press(action);
    expect(tab.went).toEqual([{ kind: "earlier-planner", planId: PLAN }, { kind: "device-draft" }]);
    expect([...session.deviceOf(tab).kept.values()].some((text) => text.includes('"positionX":3'))).toBe(true);
    allIsWell(session);
  });

  it("an action that is not on offer does nothing, whatever asks for it", async () => {
    const { session, tab } = await opened();
    for (const action of ["mine", "theirs", "restore", "withdraw-and-keep", "keep-as-new-plan", "reload", "words-go", "sign-in"] satisfies readonly ActionId[]) await tab.press(action);
    expect([tab.reloads, tab.went, session.log.length, reads(tab)]).toEqual([0, [], 1, "Saved"]);
  });

  it("this device's records go while a press is under way: the press is over, and a reload is what is offered", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.change(moved(3));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(5000);
    session.answers = false;
    await tab.press("withdraw-and-keep");
    await session.clear(0);
    expect([tab.shown.words, tab.offers]).toEqual(["Not saved", ["reload"]]);
    session.answers = true;
    await session.settle();
    await tab.press("reload");
    expect(tab.shown.readOnly).toBeNull();
  });

  it("restored, and the answer to what was sent before the freeze comes after all: it is sent once more and no more", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    const [first] = session.wire;
    await tab.page("restored");
    first?.answered({ kind: "response", status: 401, isJson: true, json: { error: "Your sign-in has ended.", code: "SIGN_IN_ENDED" } });
    await session.settle();
    expect(session.wire.filter((one) => !one.alone).map((one) => one.asked.what)).toEqual(["save"]);
    session.answers = true;
    await session.settle();
    expect([tab.shown.words, revision(session)]).toEqual(["Saved", 2]);
    allIsWell(session);
  });

  it("the page restored from the browser's cache with a save on its way: it is sent again as it was, and stored once", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    const [first] = session.wire;
    if (first !== undefined) session.arrive(first);
    await tab.page("restored");
    session.answers = true;
    await session.settle();
    expect([tab.shown.words, revision(session), session.sent("save").length]).toEqual(["Saved", 2, 2]);
    allIsWell(session);
  });
});

describe("keep it as a new plan", () => {
  async function gone(): Promise<{ readonly session: Session; readonly tab: Tab }> {
    const { session, tab } = await opened();
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    await tab.change(moved(3));
    await session.pass(5000);
    return { session, tab };
  }

  it("ends on the new plan's own reference, with every id renewed, and the old plan's copy as it was", async () => {
    const { session, tab } = await gone();
    const kept = (): readonly string[] => [...session.deviceOf(tab).kept].filter(([key]) => key.endsWith("room")).map((entry) => entry.join(" "));
    const before = kept();
    await tab.press("keep-as-new-plan");
    const [target] = tab.went;
    expect(target?.kind).toBe("plan");
    const ref = target?.kind === "plan" ? target.ref : "";
    // The page has left, so its store answers no more: what the device holds is looked at.
    expect([tab.reloads, ref === PLAN, before.length, kept().filter((one) => before.includes(one)).length]).toEqual([0, false, 1, 1]);
    const next = await session.open(ref);
    await session.pass(5000);
    const made = session.server.plans[ref];
    if (made === undefined) throw new Error("The new plan was not made");
    const pieces = currentOf(made).document.room.pieces;
    expect([next.shown.words, pieces.length, pieces[0]?.positionX, pieces.some((one) => one.id === piece(1).id || one.id === piece(2).id)]).toEqual(["Saved", 2, 3, false]);
    expect(revision(session)).toBe(1);
  });

  it.each(["stays open", "closes before it is asked for again"])("no answer, and saving %s: the same plan is asked for again, and one is made however often it is sent", async (saving) => {
    const { session, tab } = await gone();
    session.answers = false;
    await tab.press("keep-as-new-plan");
    const [sending] = session.wire;
    if (sending === undefined) throw new Error("Nothing was sent");
    session.arrive(sending);
    session.lose(session.wire[0] ?? sending);
    if (saving !== "stays open") session.act({ type: "switches", switches: { saveRoute: "closed", adoption: "open", newPlans: "closed" } });
    session.answers = true;
    await session.settle();
    await session.pass(5000);
    expect([Object.keys(session.server.plans).length, tab.went.length, session.sent("make").length]).toEqual([2, 1, 2]);
  });

  /** Rooms on the device, whichever plan's. */
  const rooms = (session: Session, tab: Tab): number => [...session.deviceOf(tab).kept.keys()].filter((key) => key.endsWith("room")).length;

  /** No answer comes to anything that is asked, for as long as this. */
  async function silence(session: Session, ms: number): Promise<void> {
    for (let spent = 0; spent < ms; spent += 1000) {
      for (const one of [...session.wire]) session.lose(one);
      await session.pass(1000);
    }
  }

  it("no answer however often it is asked: it says that nobody knows, the button is there again, and pressed again it asks for the same plan", async () => {
    const { session, tab } = await gone();
    session.answers = false;
    await tab.press("keep-as-new-plan");
    const [sending] = session.wire;
    if (sending === undefined) throw new Error("Nothing was sent");
    // The first one arrives and makes it. Its answer is lost, like every other.
    session.arrive(sending);
    await silence(session, 60_000);
    expect([reads(tab), tab.offers]).toEqual(["Not saved: kept on this device | It is not known whether the new plan was made. Your work is kept on this device. You can no longer change this plan.", ["keep-as-new-plan"]]);
    const asked = session.sent("make").length;
    await silence(session, 600_000);
    expect([session.sent("make").length, tab.went.length]).toEqual([asked, 0]);
    session.answers = true;
    await tab.press("keep-as-new-plan");
    await session.pass(5000);
    const ids = session.sent("make").flatMap((one) => (one.what === "make" ? [one.body.id] : []));
    expect([Object.keys(session.server.plans).length, new Set(ids).size, tab.went]).toEqual([2, 1, [{ kind: "plan", ref: ids[0] }]]);
    allIsWell(session);
  });

  it("no answer, and at the next press it is refused: an asking before it may have made it all the same, so that isn't said to be known", async () => {
    const { session, tab } = await gone();
    session.answers = false;
    await tab.press("keep-as-new-plan");
    await silence(session, 60_000);
    session.act({ type: "switches", switches: { saveRoute: "open", adoption: "open", newPlans: "closed" } });
    session.answers = true;
    await tab.press("keep-as-new-plan");
    expect(tab.shown.detail).toContain("It is not known whether the new plan was made.");
  });

  it("refused, however often it is pressed: nothing of a plan that was never made stays on the device", async () => {
    const { session, tab } = await gone();
    const before = rooms(session, tab);
    session.act({ type: "switches", switches: { saveRoute: "open", adoption: "open", newPlans: "closed" } });
    for (const _press of [1, 2, 3]) await tab.press("keep-as-new-plan");
    expect([before, rooms(session, tab), placeHere(tab)]).toEqual([1, 1, 3]);
    allIsWell(session);
  });

  it("refused: it says that no plan was made, and the work is where it was", async () => {
    const { session, tab } = await gone();
    session.act({ type: "switches", switches: { saveRoute: "open", adoption: "open", newPlans: "closed" } });
    await tab.press("keep-as-new-plan");
    expect(tab.shown.detail).toBe("The new plan was not made. Your work is kept on this device. You can no longer change this plan.");
    expect([tab.went, placeHere(tab), Object.keys(session.server.plans).length]).toEqual([[], 3, 1]);
    allIsWell(session);
  });

  it("is not offered while a record names seats or tables by id, and a taken id is not renewed around one", async () => {
    for (const name of ["list", "cards", "market/fair", "something nobody has placed"]) {
      const { session, tab } = await gone();
      expect(tab.offers).toEqual(["keep-as-new-plan"]);
      tab.plan?.store.write(name, "[]");
      await session.settle();
      expect(tab.offers, name).toEqual([]);
      expect(tab.shown.words).toBe("Not saved: kept on this device");
    }
  });
});

describe("keep it as a new plan, with nobody signed in", () => {
  const OLD = "the secret this browser made the first plan with";
  const makes = (session: Session): readonly RequestAuth[] => session.sent("make").flatMap((asked) => (asked.what === "make" ? [asked.auth] : []));

  const madeIds = (session: Session): readonly string[] => session.sent("make").flatMap((asked) => (asked.what === "make" ? [asked.body.id] : []));

  /** A plan that belongs to nobody, opened by its link, is with the venue while a change of this page's waits. */
  async function sentByLink(secret: string | null = null): Promise<{ readonly session: Session; readonly tab: Tab }> {
    const session = new Session(annasPlan({ owner: null, secret }));
    if (secret !== null) session.deviceAt(0).secrets.set(PLAN, secret);
    const tab = await session.open(PLAN, { person: null });
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await tab.change(moved(3));
    await session.pass(5000);
    expect(tab.offers).toEqual(["show-sent-plan", "keep-as-new-plan"]);
    return { session, tab };
  }
  async function next(session: Session, tab: Tab): Promise<Tab> {
    const [target] = tab.went;
    const opens = await session.open(target?.kind === "plan" ? target.ref : "", { person: null });
    await session.pass(5000);
    return opens;
  }

  it.each([["opened by its link", null], ["made in this browser", OLD]] as const)("a plan %s: the new one is made under a secret of its own, and this browser opens it as its maker", async (_which, secret) => {
    const { session, tab } = await sentByLink(secret);
    await tab.press("keep-as-new-plan");
    const [asked, ...more] = makes(session);
    expect([more.length, asked?.token, typeof asked?.claimSecret, asked?.claimSecret === OLD]).toEqual([0, null, "string", false]);
    expect((asked?.claimSecret ?? "").length).toBeGreaterThanOrEqual(16);
    // Its address is the one that its secret gives (8.1): the platform makes it under no other.
    expect(madeIds(session)).toEqual([planIdOfSecret(asked?.claimSecret ?? "")]);
    const opens = await next(session, tab);
    expect([opens.plan?.reader, opens.shown.words, placeHere(opens)]).toEqual(["maker", "Saved", 3]);
    expect(session.log.filter((one) => one.asked.what === "make" || (one.asked.what === "load" && one.asked.ref === opens.ref)).map((one) => ("auth" in one.asked ? one.asked.auth.claimSecret : null))).toEqual([asked?.claimSecret, asked?.claimSecret]);
    allIsWell(session);
  });

  it("no answer: it is asked for again under the same secret, and one plan is made", async () => {
    const { session, tab } = await sentByLink();
    session.answers = false;
    await tab.press("keep-as-new-plan");
    const [sending] = session.wire;
    if (sending === undefined) throw new Error("Nothing was sent");
    session.arrive(sending);
    session.lose(session.wire[0] ?? sending);
    session.answers = true;
    await session.settle();
    await session.pass(5000);
    const secrets = makes(session).map((auth) => auth.claimSecret);
    expect([secrets.length, new Set(secrets).size, secrets.includes(null), Object.keys(session.server.plans).length, tab.went.length]).toEqual([2, 1, false, 2, 1]);
  });

  it.each([
    ["it was cut short", { kind: "response", status: 200, isJson: false, json: null }],
    ["it is somebody else's page", { kind: "response", status: 200, isJson: false, json: null }],
    ["it says something this version does not know", { kind: "response", status: 200, isJson: true, json: { data: { made: true } } }],
    ["it is a redirect, which no page follows", { kind: "response", status: 0, isJson: false, json: null }],
  ] as const)("the plan is made and its answer cannot be read, because %s: it does not say that no plan was made, and asks again for the same one", async (_why, unreadable) => {
    const { session, tab } = await sentByLink();
    session.answers = false;
    await tab.press("keep-as-new-plan");
    const [sending] = session.wire;
    if (sending === undefined) throw new Error("Nothing was sent");
    // The platform makes it, and what comes back is not what it said.
    session.arrive(sending);
    session.answer(session.wire[0] ?? sending, unreadable);
    await session.settle();
    expect(tab.shown.detail ?? "").not.toContain("was not made");
    session.answers = true;
    await session.pass(5000);
    expect([makes(session).length, new Set(session.sent("make").map((asked) => (asked.what === "make" ? asked.body.id : ""))).size, Object.keys(session.server.plans).length, tab.went.length]).toEqual([2, 1, 2, 1]);
    expect((await next(session, tab)).shown.words).toBe("Saved");
    allIsWell(session);
  });

  it.each([
    ["too many in a while", { status: 429, code: "RATE_LIMITED", details: { retryAfterSeconds: 10 } }, 10_000],
    ["the platform asks for the same once more", { status: 409, code: "RETRY", details: undefined }, 5000],
  ])("%s: nothing says that it was not made, and it is made when its turn comes", async (_why, { status, code, details }, after) => {
    const { session, tab } = await sentByLink();
    session.answers = false;
    await tab.press("keep-as-new-plan");
    const [sending] = session.wire;
    if (sending === undefined) throw new Error("Nothing was sent");
    session.answer(sending, { kind: "response", status, isJson: true, json: { error: "Not now.", code, details } });
    await session.settle();
    expect(tab.shown.detail ?? "").not.toContain("was not made");
    session.answers = true;
    await session.pass(after + 1000);
    expect([Object.keys(session.server.plans).length, tab.went.length]).toEqual([2, 1]);
    allIsWell(session);
  });

  it.each([[40, "12:01"], [3540, "13:00"]])("too many were made from this network, and it is to wait %i seconds: they are told until when, and nothing is made behind their back", async (retryAfterSeconds, time) => {
    const { session, tab } = await sentByLink();
    session.answers = false;
    await tab.press("keep-as-new-plan");
    const [sending] = session.wire;
    if (sending === undefined) throw new Error("Nothing was sent");
    session.answer(sending, { kind: "response", status: 429, isJson: true, json: { error: "Too many.", code: "RATE_LIMITED", details: { retryAfterSeconds } } });
    await session.settle();
    expect(tab.shown.detail).toContain(`The new plan was not made, because too many were asked for from this network. Try again after ${time}. Your work is kept on this device.`);
    session.answers = true;
    await session.pass(3_700_000);
    expect([Object.keys(session.server.plans).length, tab.went.length, placeHere(tab)]).toEqual([1, 0, 3]);
    await tab.press("keep-as-new-plan");
    expect([Object.keys(session.server.plans).length, tab.went.length]).toEqual([2, 1]);
    allIsWell(session);
  });

  it("refused after an asking that nobody answered: the first may have made it, and the page says no more than that", async () => {
    const { session, tab } = await sentByLink();
    session.answers = false;
    await tab.press("keep-as-new-plan");
    const [first] = session.wire;
    if (first === undefined) throw new Error("Nothing was sent");
    session.arrive(first);
    session.lose(session.wire[0] ?? first);
    await session.settle();
    await session.pass(5000);
    const second = session.wire.find((one) => one.asked.what === "make");
    if (second === undefined) throw new Error("It was not asked again");
    session.answer(second, { kind: "response", status: 409, isJson: true, json: { error: "Not open.", code: "SAVING_NOT_OPEN" } });
    await session.settle();
    expect(tab.shown.detail).toContain("It is not known whether the new plan was made. Your work is kept on this device.");
  });

  it("its id is refused: no plan is made and it says so, and the next press asks with a new secret and the id that gives", async () => {
    const { session, tab } = await sentByLink();
    session.answers = false;
    await tab.press("keep-as-new-plan");
    const [sending] = session.wire;
    const refused = sending?.asked;
    if (sending === undefined || refused?.what !== "make") throw new Error("No new plan was asked for");
    session.answer(sending, { kind: "response", status: 409, isJson: true, json: { error: "Taken.", code: "PLAN_ID_TAKEN" } });
    await session.settle();
    expect([tab.went.length, placeHere(tab)]).toEqual([0, 3]);
    expect(tab.shown.detail).toContain("The new plan was not made. Your work is kept on this device.");
    session.answers = true;
    await tab.press("keep-as-new-plan");
    const [asked, ...more] = makes(session);
    expect([more.length, asked?.claimSecret === refused.auth.claimSecret]).toEqual([0, false]);
    expect([refused.body.id, ...madeIds(session)]).toEqual([refused.auth, asked].map((auth) => planIdOfSecret(auth?.claimSecret ?? "")));
    const opens = await next(session, tab);
    expect([opens.plan?.reader, opens.shown.words, placeHere(opens)]).toEqual(["maker", "Saved", 3]);
  });

  it("the browser will not keep the secret: no plan is made that nobody could open as theirs, and it says so", async () => {
    const { session, tab } = await sentByLink();
    session.deviceAt(0).refusesSecrets = true;
    await tab.press("keep-as-new-plan");
    expect([makes(session).length, tab.went.length, placeHere(tab)]).toEqual([0, 0, 3]);
    expect(tab.shown.detail).toContain("The new plan was not made. Your work is kept on this device.");
    session.deviceAt(0).refusesSecrets = false;
    await tab.press("keep-as-new-plan");
    expect([(await next(session, tab)).shown.words, makes(session).length]).toEqual(["Saved", 1]);
    allIsWell(session);
  });

  it.each([["nobody signed in", null, "maker"], ["somebody signed in", "anna", "owner"]] as const)("from a plan opened by its link, with %s: read from this device alone, the new plan is theirs", async (_who, person, reader) => {
    const session = new Session(annasPlan({ owner: null }));
    const tab = await session.open(PLAN, { person });
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await tab.change(moved(3));
    await session.pass(5000);
    await tab.press("keep-as-new-plan");
    const [target] = tab.went;
    const opens = await session.open(target?.kind === "plan" ? target.ref : "", { person, online: false });
    expect([opens.plan?.reader, placeHere(opens)]).toEqual([reader, 3]);
  });

  it("somebody who is signed in sends their token, and no secret", async () => {
    const { session, tab } = await opened();
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    await tab.change(moved(3));
    await session.pass(5000);
    await tab.press("keep-as-new-plan");
    expect(makes(session).map((auth) => [typeof auth.token, auth.claimSecret])).toEqual([["string", null]]);
    // An id of the kind a secret gives would be refused them.
    expect(madeIds(session).map(isIdOfASecret)).toEqual([false]);
  });
});

describe("a piece's id that another plan has", () => {
  const taken = { kind: "response", status: 409, isJson: true, json: { error: "Taken.", code: "PIECE_IDENTITY_TAKEN", details: { identities: [piece(5).id] } } } as const;

  it("is renewed just before the room starts again, and then the work is sent", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(added(5, { positionX: 7 }));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) session.answer(sending, taken);
    await session.settle();
    expect([reads(tab), tab.offers]).toEqual(["Not saved: kept on this device | This plan could not be saved as it is. Nothing is lost.", ["retry"]]);
    session.meant = [];
    session.answers = true;
    await tab.press("retry");
    await session.pass(10_000);
    const pieces = currentOf(session.server.plans[PLAN] ?? ({} as never)).document.room.pieces;
    expect([tab.shown.words, pieces.map((one) => one.positionX), pieces[2]?.id === piece(5).id]).toEqual(["Saved", [0, 0, 7], false]);
  });

  it("is not renewed while a card names seats by id: the work is kept, and nothing is offered that would break it", async () => {
    const { session, tab } = await opened();
    tab.plan?.store.write("cards", "[]");
    session.answers = false;
    await tab.change(added(5));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) session.answer(sending, taken);
    await session.settle();
    expect([tab.shown.words, tab.offers, tab.shown.deviceOnly]).toEqual(["Not saved: kept on this device", [], ["Guest names stay on this device"]]);
  });
});
