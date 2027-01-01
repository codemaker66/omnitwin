import { describe, expect, it } from "vitest";
import { BRIDGE_KEYS, deviceKey, NOBODY, scopeOf } from "../../core/records/scope.js";
import { annasPlan, documentOf, moved, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
import { serverWith, tokenOf, VENUE } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import type { NetworkAnswer } from "../../ports/index.js";
import { allIsWell, place, placeHere, planAt, reads, revision } from "./at-the-page.js";

// Whose work it is. A page holds one person for its life; nothing of one is ever sent, shown or removed as another's.

const colleague = { type: "colleague-adds", planId: PLAN, piece: piece(9) } as const;
const anna = { kind: "signed-in", personId: "anna" } as const;
const ben = { kind: "signed-in", personId: "ben" } as const;
const signedOut = { kind: "signed-out" } as const;
const LAST_PERSON = `${BRIDGE_KEYS}person`;
const ended: NetworkAnswer = { kind: "response", status: 401, isJson: true, json: { error: "Your sign-in has ended.", code: "SIGN_IN_ENDED" } };
/** The platform's answer while it cannot ask the sign-in service who sent the request (E41). */
const unchecked: NetworkAnswer = { kind: "response", status: 503, isJson: true, json: { error: "We couldn't check your sign-in.", code: "SIGN_IN_UNAVAILABLE" } };
/** What a page says of a plan that the venue has, and what it says after that. The time is the platform's own: sending.test.ts looks at it. */
const withVenue = (then = ""): unknown => expect.stringMatching(new RegExp(`^With The venue · view only \\| Sent today at \\d{2}:\\d{2}\\.${then === "" ? "" : ` ${then.replaceAll(".", "\\.")}`}$`, "u"));
const roomFor = (session: Session, tab: Tab, person: string): string | null => session.deviceOf(tab).kept.get(deviceKey(scopeOf(person, VENUE.id, PLAN), "studio", "room")) ?? null;

async function opened(server = annasPlan()): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(server);
  return { session, tab: await session.open(PLAN) };
}

describe("the sign-in library, before the plan opens", () => {
  it("still loading: nothing is asked for until it has said who is there", async () => {
    const session = new Session(annasPlan());
    session.signIns.set(0, { kind: "loading" });
    const tab = await session.open(PLAN);
    expect([tab.outcome, session.log]).toEqual([null, []]);
    await session.signIn(0, anna);
    expect([reads(tab), tab.plan?.scope.person]).toEqual(["Saved", "account"]);
  });

  it("loading for longer than ten seconds, or failing: the last person it named here is asked for as themselves, and the work opens from the device", async () => {
    for (const state of [{ kind: "loading" }, { kind: "failing" }] as const) {
      const { session, tab } = await opened();
      await tab.change(moved(3));
      tab.close();
      session.signIns.set(0, state);
      session.tokens.set(0, { kind: "none" });
      tab.start();
      await session.settle();
      await session.pass(10_000);
      expect(tab.shown.words, state.kind).toBe("Offline: kept on this device");
      expect([placeHere(tab), tab.shown.detail]).toEqual([3, expect.stringMatching(/^Not checked against Venviewer since /u)]);
      expect(session.sent("save")).toEqual([]);
      allIsWell(session);
    }
  });

  it("failing at a device nobody has signed in at: a stranger's plan opens, and nobody is told that a sign-in has ended", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1)), { owner: null })]));
    session.signIns.set(0, { kind: "failing" });
    const tab = await session.open(PLAN);
    expect([reads(tab), tab.plan?.scope.person]).toEqual(["Saved | Not in an account: kept until Sunday 12:00.", "anonymous"]);
  });
});

describe("the sign-in, while a plan is open", () => {
  it("a session with no token to give, for longer than a token lives: offline, tried again, and never called signed out", async () => {
    const { session, tab } = await opened();
    session.tokens.set(0, { kind: "none" });
    await tab.change(moved(3));
    await session.pass(7_200_000);
    expect([reads(tab), session.sent("save")]).toEqual(["Offline: kept on this device", []]);
    session.tokens.delete(0);
    await tab.page("online");
    expect([reads(tab), place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("one 401 asks for a fresh token. Two after that are a sign-in that has ended, whatever the two clocks say", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    const [first] = session.wire;
    if (first !== undefined) session.answer(first, ended);
    await session.settle();
    expect([session.wire.length, tab.shown.words]).toEqual([1, "Saving"]);
    const [second] = session.wire;
    if (second !== undefined) session.answer(second, ended);
    await session.settle();
    expect(reads(tab)).toBe("Not saved: kept on this device | Your sign-in has ended. Changes save when you sign in.");
    expect(tab.offers).toEqual(["sign-in"]);
    allIsWell(session);
  });

  it("the platform alone said that the sign-in had ended: the same person is there again, and what waited goes without a press", async () => {
    for (const heard of ["the library says so", "the plan answers within the minute"] as const) {
      const { session, tab } = await opened();
      session.tokens.set(0, { kind: "signed-out" });
      await tab.change(moved(3));
      await session.pass(5000);
      expect(tab.shown.detail, heard).toBe("Your sign-in has ended. Changes save when you sign in.");
      session.tokens.delete(0);
      if (heard === "the library says so") await session.signIn(0, anna);
      else await session.pass(60_000);
      expect([reads(tab), place(session)], heard).toEqual(["Saved", 3]);
      allIsWell(session);
    }
  });

  it("it said so as the page opened, with nothing unsent: the plan is read the moment they are there again, and a colleague's change is not left unmentioned for a minute", async () => {
    const { session, tab } = await opened();
    session.tokens.set(0, { kind: "signed-out" });
    await tab.reopen();
    expect([placeHere(tab), tab.shown.detail]).toEqual([0, expect.stringContaining("Your sign-in has ended.")]);
    session.act(colleague);
    session.tokens.delete(0);
    await session.signIn(0, anna);
    expect([tab.shown.words, tab.shown.detail]).toEqual(["Saved", expect.stringContaining("A newer version is ready")]);
    allIsWell(session);
  });

  it("the plan was not theirs as the page opened, and only this tab has the guest list: signed in again, the plan is read at once, and nobody is told for a minute that Venviewer cannot be reached", async () => {
    const { session, tab } = await opened();
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    await tab.reopen();
    session.deviceOf(tab).full = true;
    expect(await tab.types("list", '["Ada"]')).toBe(true);
    expect([placeHere(tab), tab.status?.cause]).toEqual([0, "no-access"]);
    await session.signIn(0, signedOut);
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    session.act(colleague);
    await session.signIn(0, anna);
    expect([tab.shown.words, tab.shown.detail]).toEqual(["Saved", expect.stringContaining("A newer version is ready")]);
    allIsWell(session);
  });

  it("somebody else has signed in and this page has not heard of it yet: nothing of the first one's goes with the other's sign-in", async () => {
    const { session, tab } = await opened(annasPlan({}, { staff: ["ben"] }));
    await tab.change(moved(3));
    session.signIns.set(0, ben);
    await session.pass(5000);
    expect([session.sent("save"), reads(tab)]).toEqual([[], "Not saved: kept on this device | Your sign-in has ended. Changes save when you sign in."]);
    allIsWell(session);
  });

  it("signed out with a save on its way: once that has been answered nothing is owed, and the page starts again as nobody's", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    await session.signIn(0, signedOut);
    expect([tab.reloads, tab.shown.detail]).toEqual([0, "Your sign-in has ended. Changes save when you sign in."]);
    session.answers = true;
    await session.settle();
    expect([place(session), tab.reloads, tab.person, tab.outcome?.kind]).toEqual([3, 1, NOBODY, "not-found"]);
    allIsWell(session);
  });

  it("signed out elsewhere with unsent work: nothing goes, it stays under its person, and it goes when they sign in again", async () => {
    const { session, tab } = await opened();
    await tab.change(moved(3));
    await session.signIn(0, signedOut);
    await session.pass(600_000);
    expect(reads(tab)).toBe("Not saved: kept on this device | Your sign-in has ended. Changes save when you sign in.");
    expect(session.sent("save")).toEqual([]);
    expect(roomFor(session, tab, "anna")).not.toBeNull();
    await tab.press("sign-in");
    expect(tab.went).toEqual([{ kind: "sign-in" }]);
    await session.signIn(0, anna);
    await session.pass(5000);
    expect([reads(tab), place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("signed out with nothing unsent: the page starts again as nobody's, and nothing of the person's is removed from the device by it", async () => {
    const { session, tab } = await opened();
    await session.signIn(0, signedOut);
    expect([tab.reloads, tab.outcome?.kind, tab.outcome?.actions.map((action) => action.id)]).toEqual([1, "not-found", ["sign-in"]]);
    expect(roomFor(session, tab, "anna")).not.toBeNull();
  });

  it("signed out, their change undone, and signed in again before the page has looked: the page that opens next asks for the plan as them, whatever the one before it was left for", async () => {
    const { session, tab } = await opened();
    await tab.change(moved(3));
    await session.signIn(0, signedOut);
    await tab.undo();
    tab.sleeps("kept");
    await session.signIn(0, anna);
    await tab.wakes("restored");
    await session.pass(5000);
    expect([tab.reloads, tab.person, reads(tab)]).toEqual([1, "anna", "Saved"]);
    expect(await tab.change(moved(4))).toBe(true);
    await session.pass(5000);
    expect([reads(tab), place(session)]).toEqual(["Saved", 4]);
    allIsWell(session);
  });

  it("signed out, on a device that could not forget who was here, and the library fails at the next page: that page is nobody's", async () => {
    const { session, tab } = await opened();
    const named = session.deviceOf(tab).kept.get(LAST_PERSON);
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    await session.signIn(0, signedOut);
    session.deviceOf(tab).kept.set(LAST_PERSON, named ?? "");
    session.signIns.set(0, { kind: "failing" });
    session.answers = true;
    await session.settle();
    expect([named, tab.reloads, tab.person, tab.outcome?.kind]).toEqual(["anna", 1, NOBODY, "not-found"]);
    allIsWell(session);
  });

  it("a choice open when the sign-in ends: neither way is offered until they have signed in", async () => {
    const { session, tab } = await opened();
    session.act(colleague);
    await tab.change(moved(3));
    await session.pass(5000);
    await session.signIn(0, signedOut);
    expect([tab.shown.words, tab.offers]).toEqual(["Changed elsewhere", ["sign-in"]]);
    expect(tab.shown.detail).toContain("Your sign-in has ended. Sign in to choose.");
    await session.signIn(0, anna);
    expect(tab.offers).toEqual(["mine", "theirs"]);
    allIsWell(session);
  });

  it("another person signs in while a save is on its way: it lands as the first one's, and the second is shown neither it nor its answer", async () => {
    const session = new Session(annasPlan({}, { staff: ["ben"] }));
    const tab = await session.open(PLAN);
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    await tab.change(moved(4));
    await session.signIn(0, ben);
    session.answers = true;
    await session.settle();
    await session.pass(10_000);
    expect(tab.person).toBe("ben");
    expect([tab.reloads, tab.shown.words, placeHere(tab)]).toEqual([1, "Saved", 3]);
    expect(session.log.map(({ asked }) => ("auth" in asked && asked.what === "save" ? asked.auth.token : null)).filter((token) => token !== null)).toEqual([tokenOf("anna")]);
    // Anna's last change is hers still, on this device, for when she is back.
    expect(roomFor(session, tab, "anna")).toContain('"positionX":4');
    allIsWell(session);
    await session.signIn(0, anna);
    await session.pass(10_000);
    expect([tab.person, tab.shown.words, place(session)]).toEqual(["anna", "Saved", 4]);
    allIsWell(session);
  });

  it("a person nobody has given the plan to opens it on the first one's device: they see neither the work nor a word of it", async () => {
    const { session, tab } = await opened();
    await tab.change(moved(3));
    await session.signIn(0, ben);
    expect([tab.outcome?.kind, tab.plan]).toEqual(["no-access", null]);
    expect([tab.outcome?.words, tab.outcome?.detail]).toEqual(["This plan isn’t open to you", "Ask whoever sent it for a link, or sign in with the account it belongs to."]);
    // The page has a way on, and it says nothing of whose plan this is.
    expect(tab.outcome?.actions).toEqual([{ id: "go-home", label: "Go to your home page" }]);
    await tab.press("go-home");
    expect(tab.went).toEqual([{ kind: "home" }]);
    allIsWell(session);
  });

  it("work that only this tab holds is not reloaded away when somebody else signs in", async () => {
    const { session, tab } = await opened();
    session.deviceOf(tab).full = true;
    await tab.change(moved(3));
    await session.signIn(0, ben);
    expect([tab.reloads, reads(tab)]).toEqual([0, "Not saved: kept in this tab | Your sign-in has ended. Changes save when you sign in."]);
    expect(session.sent("save")).toEqual([]);
  });

  it("open without signing in: asked for as a stranger's from then on, once, and the next page asks again", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1)), { owner: null })]));
    session.tokens.set(0, { kind: "signed-out" });
    const tab = await session.open(PLAN);
    expect([tab.outcome?.kind, tab.outcome?.actions.map((action) => action.id)]).toEqual(["no-access", ["sign-in", "open-without-sign-in"]]);
    await tab.press("open-without-sign-in");
    expect([tab.outcome?.kind, tab.plan?.scope.person, tab.plan?.reader]).toEqual(["plan", "anonymous", "link"]);
  });
});

describe("too many plans were opened from this network as this one is", () => {
  it("that is said, and not that nobody answered, and a try after the minute opens it", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1)), { owner: null })]));
    session.answers = false;
    const tab = await session.open(PLAN, { person: null });
    const [asked] = session.wire;
    if (asked !== undefined) session.answer(asked, { kind: "response", status: 429, isJson: true, json: { error: "Too many.", code: "RATE_LIMITED", details: { retryAfterSeconds: 40 } } });
    await session.settle();
    expect([tab.outcome?.kind, tab.outcome?.code, tab.outcome?.actions.map((action) => action.id)]).toEqual(["unreachable", "too-many", ["retry"]]);
    expect([tab.outcome?.words, tab.outcome?.detail]).toEqual(["This plan couldn’t be opened", "Too many plans were opened from this network. Try again in a minute."]);
    session.answers = true;
    await session.pass(40_000);
    await tab.press("retry");
    expect(tab.outcome?.kind).toBe("plan");
    allIsWell(session);
  });
});

describe("nobody can check the sign-in as the plan opens", () => {
  const visitorsPlan = (): ReturnType<typeof serverWith> => serverWith([planOf(documentOf(piece(1)), { owner: null })]);
  const offered = (tab: Tab): readonly unknown[] => [tab.outcome?.kind, tab.outcome?.code, tab.outcome?.actions.map((action) => action.id)];

  it("the platform could not ask who they are, and nothing is on this device: that is said, they can try again, and a plan open to anybody opens without a sign-in", async () => {
    const session = new Session(visitorsPlan());
    session.answers = false;
    const tab = await session.open(PLAN);
    const [asked] = session.wire;
    if (asked !== undefined) session.answer(asked, unchecked);
    await session.settle();
    expect(offered(tab)).toEqual(["unreachable", "sign-in-unchecked", ["retry", "open-without-sign-in"]]);
    expect([tab.outcome?.words, tab.outcome?.detail]).toEqual(["Your sign-in couldn’t be checked", "Try again in a moment, or open this without signing in."]);
    session.answers = true;
    await tab.press("open-without-sign-in");
    expect([tab.outcome?.kind, tab.plan?.scope.person, tab.plan?.reader]).toEqual(["plan", "anonymous", "link"]);
    allIsWell(session);
  });

  it("the library knows them and has no token to give: the same, and a try once it has one opens the plan as theirs", async () => {
    const session = new Session(annasPlan());
    session.tokens.set(0, { kind: "none" });
    const tab = await session.open(PLAN);
    await session.pass(10_000);
    expect(offered(tab)).toEqual(["unreachable", "sign-in-unchecked", ["retry", "open-without-sign-in"]]);
    session.tokens.delete(0);
    await tab.press("retry");
    expect([tab.outcome?.kind, tab.plan?.scope.person]).toEqual(["plan", "account"]);
    allIsWell(session);
  });

  it("somebody's own plan, opened without a sign-in meanwhile, is not called gone: they are asked to sign in", async () => {
    const session = new Session(annasPlan());
    session.tokens.set(0, { kind: "none" });
    const tab = await session.open(PLAN);
    await session.pass(10_000);
    await tab.press("open-without-sign-in");
    expect(offered(tab)).toEqual(["not-found", "sign-in-or-not-found", ["sign-in"]]);
  });

  it("no connection either: that is what is said, and nothing is offered that needs one", async () => {
    const session = new Session(annasPlan());
    session.tokens.set(0, { kind: "none" });
    const tab = await session.open(PLAN, { online: false });
    await session.pass(10_000);
    expect(offered(tab)).toEqual(["unreachable", "offline", ["retry"]]);
  });

  it("their work is on this device: it opens from there as theirs, and nothing is offered that would leave it", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    tab.close();
    tab.start();
    await session.settle();
    const load = session.wire.find(({ asked }) => asked.what === "load");
    if (load !== undefined) session.answer(load, unchecked);
    await session.settle();
    expect([tab.shown.words, placeHere(tab), tab.plan?.scope.person, tab.offers]).toEqual(["Offline: kept on this device", 3, "account", ["retry"]]);
    session.answers = true;
    await session.pass(60_000);
    expect([reads(tab), place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });
});

describe("what the plan itself says to a person", () => {
  it("no longer theirs to change: the work stays, and a new plan is offered only where one can be made", async () => {
    for (const newPlans of ["open", "closed"] as const) {
      const { session, tab } = await opened();
      session.act({ type: "claim", planId: PLAN, by: "ben" });
      session.act({ type: "switches", switches: { saveRoute: "open", adoption: "open", newPlans } });
      await tab.change(moved(3));
      await session.pass(5000);
      expect(reads(tab)).toBe("Not saved: kept on this device | You can no longer change this plan.");
      expect(tab.offers).toEqual(newPlans === "open" ? ["keep-as-new-plan"] : []);
      expect(placeHere(tab)).toBe(3);
      allIsWell(session);
    }
  });

  it("no longer theirs while an earlier sending had no answer, and theirs again: it is saved within a minute, once", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) {
      session.arrive(sending);
      session.lose(session.wire[0] ?? sending);
    }
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    session.answers = true;
    await session.pass(20_000);
    expect(reads(tab)).toBe("Not saved: kept on this device | You can no longer change this plan.");
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await session.pass(60_000);
    expect([reads(tab), place(session), revision(session)]).toEqual(["Saved", 3, 2]);
    allIsWell(session);
  });

  it("opened while it was not theirs, and theirs again: the plan is read within a minute, and the page is not left without it", async () => {
    const { session, tab } = await opened();
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    await tab.reopen();
    expect(reads(tab)).toBe("Not saved: kept on this device | You can no longer change this plan.");
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await session.pass(60_000);
    expect([reads(tab), tab.offers]).toEqual(["Saved", []]);
    allIsWell(session);
  });

  it("no longer theirs while a choice stands: no choice is shown that could not be carried out, and it stands again when the plan is theirs again", async () => {
    const { session, tab } = await opened();
    session.act(colleague);
    await tab.change(moved(3));
    await session.pass(5000);
    expect(tab.offers).toEqual(["mine", "theirs"]);
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    await tab.press("mine");
    await session.pass(5000);
    expect([reads(tab), tab.offers]).toEqual(["Not saved: kept on this device | You can no longer change this plan.", ["keep-as-new-plan"]]);
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await session.pass(61_000);
    expect([tab.shown.words, tab.offers, place(session)]).toEqual(["Changed elsewhere", ["mine", "theirs"], 0]);
    allIsWell(session);
  });

  it("gone: said only when the platform said so to a request that carried a token", async () => {
    const { session, tab } = await opened();
    session.act({ type: "delete", planId: PLAN });
    await tab.change(moved(3));
    await session.pass(5000);
    expect(tab.shown).toMatchObject({ cause: "gone", detail: "This plan is no longer on Venviewer.", asks: { words: "This plan is no longer on Venviewer.", lines: ["What you see is only on this device."] } });
    allIsWell(session);
  });

  it("gone with nothing unsent: the page stops calling it saved within a minute, as a page opened anew does, and what it shows can be kept as a new plan", async () => {
    const { session, tab } = await opened();
    await tab.change(moved(3));
    await session.pass(5000);
    expect(reads(tab)).toBe("Saved");
    session.act({ type: "delete", planId: PLAN });
    await session.pass(61_000);
    expect([reads(tab), tab.offers]).toEqual(["Not saved: kept on this device | This plan is no longer on Venviewer.", ["keep-as-new-plan"]]);
    await tab.reopen();
    await session.pass(1000);
    expect([reads(tab), tab.offers]).toEqual(["Not saved: kept on this device | This plan is no longer on Venviewer.", ["keep-as-new-plan"]]);
    await tab.press("keep-as-new-plan");
    await session.pass(5000);
    const next = await session.open(tab.went[0]?.kind === "plan" ? tab.went[0].ref : "");
    await session.pass(5000);
    expect([reads(next), placeHere(next)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("gone, or saved to an account, with nothing unsent and nobody signed in: both are said, and neither page is called saved", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
    const [tab, second] = [await session.open(PLAN, { person: null }), await session.open(PLAN, { person: null })];
    session.act({ type: "delete", planId: PLAN });
    await session.pass(61_000);
    const said = ["Not saved: kept on this device | This plan was not found. If it is saved to an account, sign in to open it.", ["sign-in", "keep-as-new-plan"]];
    expect([[reads(tab), tab.offers], [reads(second), second.offers]]).toEqual([said, said]);
    allIsWell(session);
  });

  it("no longer theirs with nothing unsent: what they made is on Venviewer, so it stays Saved, and the next change is told why it is not", async () => {
    const { session, tab } = await opened();
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    await session.pass(61_000);
    expect([reads(tab), tab.offers]).toEqual(["Saved", []]);
    await tab.change(moved(3));
    expect(reads(tab)).toBe("Not saved: kept on this device | You can no longer change this plan.");
    allIsWell(session);
  });

  it("claimed between two sessions, and opened as a stranger's: it may be saved to an account, and nothing calls it gone", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
    const tab = await session.open(PLAN, { person: null });
    await tab.change(moved(3));
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await session.pass(5000);
    expect(reads(tab)).toBe("Not saved: kept on this device | This plan was not found. If it is saved to an account, sign in to save these changes.");
    expect(tab.offers).toEqual(["sign-in", "keep-as-new-plan"]);
    expect(roomFor(session, tab, NOBODY)).toContain('"positionX":3');
    allIsWell(session);
  });
});

describe("a plan that has been sent to the venue", () => {
  async function sentWithWork(server = annasPlan()): Promise<{ readonly session: Session; readonly tab: Tab }> {
    const { session, tab } = await opened(server);
    await tab.change(moved(3));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(5000);
    return { session, tab };
  }

  it("withdraw and keep my changes: today's route, and then the work goes against the revision that stands", async () => {
    const { session, tab } = await sentWithWork();
    expect([tab.shown.cause, tab.offers.includes("withdraw-and-keep"), tab.shown.readOnly?.reason]).toEqual(["sent", true, "sent"]);
    await tab.press("withdraw-and-keep");
    await session.pass(5000);
    expect([reads(tab), planAt(session).review, place(session), revision(session)]).toEqual(["Saved", "withdrawn", 3, 2]);
    allIsWell(session);
  });

  it("is offered only where the load said that this person may", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
    const tab = await session.open(PLAN, { person: null });
    await tab.change(moved(3));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(5000);
    expect(tab.offers).toEqual(["show-sent-plan", "keep-as-new-plan"]);
  });

  it("show the sent plan, with a save on its way that nobody answered: once is enough, and theirs is set aside and named", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) session.lose(sending);
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    session.answers = true;
    await session.pass(65_000);
    expect(tab.shown.cause).toBe("sent");
    await tab.press("show-sent-plan");
    await session.pass(61_000);
    expect([tab.shown.words, tab.shown.detail, placeHere(tab)]).toEqual(["With The venue · view only", expect.stringMatching(/^Sent today at \d{2}:\d{2}\. Your version from \d{2}:\d{2} is kept on this device until /u), 0]);
    // It can be taken back from here, though nobody can say yet what became of that save.
    expect(tab.offers).toEqual(["withdraw"]);
    allIsWell(session);
    // Open again, what became of that save is asked, and then theirs can be brought back.
    await tab.press("withdraw");
    expect(planAt(session).review).toBe("withdrawn");
    await session.pass(65_000);
    expect([tab.shown.words, tab.offers, place(session)]).toEqual(["Saved", ["restore"], 0]);
    allIsWell(session);
  });

  it("a save that nobody answered was stored before the plan was sent, and it was undone here: the page does not pass its own screen off as what the venue has", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) {
      session.arrive(sending);
      session.lose(session.wire[0] ?? sending);
    }
    await tab.undo();
    session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    // Opened again: the plan is read, and when words went out of it is not answered.
    await tab.reopen();
    for (const answer of [null, { kind: "none", why: "failed" }] as const) {
      const [asked] = session.wire.filter((one) => !one.alone);
      if (asked === undefined) throw new Error("Nothing was asked");
      if (answer === null) session.arrive(asked);
      session.answer(session.wire.find((one) => one.asked === asked.asked) ?? asked, answer);
      await session.settle();
    }
    expect(tab.offers).toEqual(["reload"]);
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    session.answers = true;
    await session.pass(65_000);
    expect([place(session), placeHere(tab), tab.shown.words, tab.offers.includes("show-sent-plan")]).toEqual([3, 0, "Changed elsewhere", true]);
    allIsWell(session);
    await tab.press("show-sent-plan");
    await session.pass(5000);
    expect([placeHere(tab), tab.shown.words]).toEqual([3, "With The venue · view only"]);
    allIsWell(session);
  });

  it("a press for another version finds that the plan has been sent, and comes to nothing: the page says that it was sent, and saves nothing over it", async () => {
    const { session, tab } = await opened();
    await tab.change(moved(3));
    await tab.reopen();
    expect(tab.offers).toEqual(["open-saved-version"]);
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    session.deviceOf(tab).refusesAside = true;
    await tab.press("open-saved-version");
    expect([tab.shown.words, tab.shown.cause, placeHere(tab)]).toEqual(["Changed elsewhere", "sent", 3]);
    await session.pass(5000);
    expect(session.sent("save")).toEqual([]);
    allIsWell(session);
  });

  it("the withdrawal is refused: the choice is as it was, and it says that nothing was changed", async () => {
    const { session, tab } = await sentWithWork();
    session.act({ type: "review", planId: PLAN, status: "approved" });
    await tab.press("withdraw-and-keep");
    await session.settle();
    expect([tab.shown.cause, planAt(session).review, placeHere(tab), revision(session)]).toEqual(["sent", "approved", 3, 1]);
    expect(tab.shown.detail).toContain("The plan was not withdrawn. Nothing was changed.");
    allIsWell(session);
  });

  it("withdraw and keep my changes, and the plan was theirs again already: that is no refusal, and the work goes", async () => {
    const { session, tab } = await sentWithWork();
    session.act({ type: "review", planId: PLAN, status: "rejected" });
    await tab.press("withdraw-and-keep");
    await session.pass(5000);
    expect([reads(tab), place(session), planAt(session).review]).toEqual(["Saved", 3, "rejected"]);
    allIsWell(session);
  });

  it.each([
    ["no answer", null],
    ["a redirect, which no page follows", { kind: "response", status: 0, isJson: false, json: null }],
    ["somebody else's page", { kind: "response", status: 404, isJson: false, json: null }],
  ] as const)("%s to the withdrawal: it does not say that nothing was changed, and the plan is read to find out", async (_what, instead) => {
    const { session, tab } = await sentWithWork();
    session.answers = false;
    await tab.press("withdraw-and-keep");
    const [sending] = session.wire;
    if (sending === undefined) throw new Error("Nothing was sent");
    session.arrive(sending);
    if (instead === null) session.lose(session.wire[0] ?? sending);
    else session.answer(session.wire[0] ?? sending, instead);
    await session.settle();
    expect(tab.shown.detail).toContain("No answer came, so it is not known whether the plan was withdrawn.");
    session.answers = true;
    await session.settle();
    await session.pass(5000);
    expect([tab.shown.words, place(session), planAt(session).review]).toEqual(["Saved", 3, "withdrawn"]);
    allIsWell(session);
  });

  it("show the sent plan: the work is set aside first, and the plan opens to look at", async () => {
    const { session, tab } = await sentWithWork();
    await tab.press("show-sent-plan");
    expect(tab.shown).toMatchObject({ state: "view-only", words: "With The venue · view only" });
    expect([placeHere(tab), tab.shown.detail]).toEqual([0, expect.stringMatching(/^Sent today at \d{2}:\d{2}\. Your version from \d{2}:\d{2} is kept on this device until 23 January\.$/u)]);
    allIsWell(session);
  });

  it("show the sent plan, just after it was withdrawn, and the work cannot be set aside: nothing is replaced, and nothing says that it is with the venue still", async () => {
    const { session, tab } = await opened();
    session.deviceOf(tab).full = true;
    await tab.change(moved(3));
    session.act(colleague);
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(5000);
    expect([tab.shown.cause, tab.shown.keptOn]).toEqual(["sent", "tab"]);
    session.act({ type: "review", planId: PLAN, status: "withdrawn" });
    await tab.press("show-sent-plan");
    expect([tab.shown.cause, tab.shown.readOnly, placeHere(tab)]).toEqual(["newer", null, 3]);
    expect(tab.shown.detail).toMatch(/^This device could not take the other version, so nothing was replaced\. /u);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), revision(session)]).toEqual(["Saved", 3, 3]);
    allIsWell(session);
  });

  it("it is withdrawn on another device: the work here goes within the minute, and nobody presses anything", async () => {
    const { session, tab } = await sentWithWork();
    session.act({ type: "review", planId: PLAN, status: "withdrawn" });
    await session.pass(62_000);
    expect([reads(tab), place(session), revision(session), tab.reloads]).toEqual(["Saved", 3, 2, 0]);
    allIsWell(session);
  });

  it("nothing owed here: it is closed and opened again elsewhere, and each time the page says which", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    const says = async (status: "submitted" | "withdrawn"): Promise<string> => {
      session.act({ type: "review", planId: PLAN, status });
      await session.pass(61_000);
      return reads(tab);
    };
    const open = "View only | This plan can be changed again. Reload to change it.";
    expect([await says("submitted"), await says("withdrawn"), await says("submitted"), await says("withdrawn")]).toEqual([withVenue(), open, withVenue(), open]);
    expect(await tab.change(moved(3))).toBe(false);
    await tab.press("reload");
    expect(await tab.change(moved(3))).toBe(true);
    await session.pass(2000);
    expect([reads(tab), place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("withdrawn, and the sign-in ends before the plan is read again: signing in is offered, and the work then goes", async () => {
    const { session, tab } = await sentWithWork();
    session.answers = false;
    await tab.press("withdraw-and-keep");
    const [withdrawal] = session.wire;
    if (withdrawal !== undefined) session.arrive(withdrawal);
    const [answered] = session.wire;
    if (answered !== undefined) session.answer(answered);
    await session.settle();
    for (let time = 0; time < 2; time += 1) {
      const load = session.wire.find((one) => one.asked.what === "load");
      if (load !== undefined) session.answer(load, { kind: "response", status: 401, isJson: true, json: { error: "Unauthorized", code: "UNAUTHORIZED" } });
      await session.settle();
    }
    // The platform had said that the plan is theirs again: only the sign-in is in the way of the work now.
    expect([tab.shown.cause, tab.offers]).toEqual(["signed-out", ["sign-in"]]);
    session.answers = true;
    await session.pass(61_000);
    expect([reads(tab), place(session), planAt(session).review]).toEqual(["Saved", 3, "withdrawn"]);
    allIsWell(session);
  });

  it("while a reload waits it still says whether the plan can be changed, and no longer names what is over", async () => {
    const closedAndOpened = async (before: Parameters<Session["act"]>[0]): Promise<readonly string[]> => {
      const session = new Session(annasPlan());
      const tab = await session.open(PLAN);
      session.act(before);
      await session.pass(61_000);
      const said = [reads(tab)];
      for (const status of ["submitted", "withdrawn"] as const) {
        session.act({ type: "review", planId: PLAN, status });
        await session.pass(61_000);
        said.push(reads(tab));
      }
      return said;
    };
    const newer = "A newer version is ready. Reload to open it.";
    expect(await closedAndOpened({ type: "colleague-adds", planId: PLAN, piece: piece(9) })).toEqual([`Saved | ${newer}`, withVenue(newer), `View only | ${newer}`]);
    const removed = "Words were removed from this plan for privacy. Reload to open it without them.";
    expect(await closedAndOpened({ type: "retention-pass", planId: PLAN })).toEqual([`Saved | ${removed}`, withVenue(removed), `View only | ${removed}`]);
  });

  it("two tabs, nothing owed: both say that it can be changed again, and each opens for changes by its own reload", async () => {
    const session = new Session(annasPlan());
    const tabs = [await session.open(PLAN), await session.open(PLAN)];
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(61_000);
    expect(tabs.map(reads)).toEqual([withVenue(), withVenue()]);
    session.act({ type: "review", planId: PLAN, status: "withdrawn" });
    await session.pass(61_000);
    expect(tabs.map(reads)).toEqual(Array.from({ length: 2 }, () => "View only | This plan can be changed again. Reload to change it."));
    for (const tab of tabs) {
      await tab.press("reload");
      expect([reads(tab), tab.shown.readOnly]).toEqual(["Saved", null]);
    }
    allIsWell(session);
  });

  it("two tabs, and only the one that does not send is loaded again: what is changed in it is sent all the same", async () => {
    const session = new Session(annasPlan());
    const [first, second] = [await session.open(PLAN), await session.open(PLAN)];
    for (const status of ["submitted", "withdrawn"] as const) {
      session.act({ type: "review", planId: PLAN, status });
      await session.pass(61_000);
    }
    await second.press("reload");
    expect(await second.change(moved(3))).toBe(true);
    expect([first, second].map(reads)).toEqual(["Saving", "Saving"]);
    await session.pass(2000);
    expect([reads(first), reads(second), place(session), first.reloads]).toEqual(["Saved", "Saved", 3, 0]);
    allIsWell(session);
  });
});
