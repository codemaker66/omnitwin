import type { PlanAct, PlanAround, PlanAroundEvent } from "@omnitwin/types/plan-around";
import { describe, expect, it } from "vitest";
import { annasPlan, documentOf, moved, piece, PLAN, said, worded } from "../../model/protocol/made-up.js";
import type { ServerPlan, ServerState, ServerVersion } from "../../model/protocol/server.js";
import { Session, type Sending, type Tab } from "../../model/protocol/session.js";
import type { NetworkAnswer } from "../../ports/index.js";
import type { DiaryAct } from "../../ports/studio-surface.js";
import { allIsWell, placeHere, planAt, revision } from "./at-the-page.js";

// ---------------------------------------------------------------------------
// What each part of an event's day goes by, on the page (contract 6.6 and 6.8):
// the venue's people are told it beside the event, choose this plan for one of
// them, and look at the version that it goes by. Nobody else hears of it.
// ---------------------------------------------------------------------------

const EVENT = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d01", OTHER = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d02", DINNER = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d11", DANCE = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d12", DRINKS = "0c6f4a52-3f0e-4c53-9f0a-3f4b8a1f6d13";
const act = (id: string, name: string, more: Partial<PlanAct> = {}): PlanAct => ({ id, name, startsAt: null, roomName: "Grand Hall", isThisRoom: true, layout: null, ...more });
const goesBy = (revisionOf: number | null, more: Partial<NonNullable<PlanAct["layout"]>> = {}): NonNullable<PlanAct["layout"]> =>
  ({ planId: PLAN, name: "A made-up plan", isThisPlan: true, opensHere: true, chosenAt: "2026-12-20T09:02:00.000Z", revision: revisionOf, isShown: true, hasChanged: false, ...more });
const ACTS = [act(DINNER, "Dinner"), act(DANCE, "Dance"), act(DRINKS, "Drinks", { roomName: "Saloon", isThisRoom: false })];
const around = (acts: readonly PlanAct[] = ACTS, more: Partial<PlanAroundEvent> = {}): PlanAround =>
  ({ revision: null, further: 0, events: [{ id: EVENT, name: "Reid wedding", isCalledOff: false, timeZone: "Europe/London", booked: [], layouts: [], acts: [...acts], mayChoose: true, ...more }], stock: null });
const theServer = (more: Partial<ServerPlan> = {}, known: PlanAround = around(), server: Partial<Omit<ServerState, "plans">> = {}): ServerState => annasPlan(more, { staff: ["ben"], around: { [PLAN]: known }, ...server });

async function opened(state: ServerState = theServer(), person = "ben"): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(state);
  return { session, tab: await session.open(PLAN, { person }) };
}
const shown = (tab: Tab, id = DINNER): DiaryAct | undefined => tab.diary?.events[0]?.day?.acts.find((one) => one.id === id);
/** What stands there, and what can be pressed or has come of a press. */
const looks = (tab: Tab, id = DINNER): readonly (string | null | undefined)[] => { const one = shown(tab, id); return [one?.stands, one?.use, one?.working, one?.problem]; };
const NONE = ["No layout yet.", "Use this plan", null, null], WORKING = ["No layout yet.", null, "Choosing this plan…", null], CHOSEN = ["Uses this plan as it is now.", null, null, null];
const chosenAt = (session: Session): readonly number[] => session.asked.flatMap((one) => (one.what === "choose" ? [one.revision] : []));
const isKept = (session: Session, id = DINNER): number | null | undefined => session.server.around?.[PLAN]?.events[0]?.acts?.find((one) => one.id === id)?.layout?.revision;

async function uses(session: Session, tab: Tab, id = DINNER): Promise<void> {
  tab.plan?.diary.use(EVENT, id);
  await session.settle();
}
function onItsWay(session: Session, what: "choose" | "around" | "save" = "choose"): Sending {
  const one = session.wire.find((sending) => sending.asked.what === what && !sending.alone);
  if (one === undefined) throw new Error(`Nothing of "${what}" is on its way`);
  return one;
}
/** What arrives is done there. Its answer gets lost, or never set out. */
async function lost(session: Session, arrives: boolean): Promise<void> {
  if (arrives) session.arrive(onItsWay(session));
  session.lose(onItsWay(session));
  await session.settle();
}
async function answers(session: Session, what: "choose" | "around" | "save", instead: NetworkAnswer | null = null): Promise<void> {
  if (instead === null) session.arrive(onItsWay(session, what));
  session.answer(onItsWay(session, what), instead);
  await session.settle();
}
const refusal = (status: number, code: string): NetworkAnswer => ({ kind: "response", status, isJson: true, json: { error: "No.", code } });

describe("what each part of the day goes by, beside the event", () => {
  it("is told to the venue's people, and to nobody of a client's", async () => {
    const { session, tab } = await opened();
    expect(tab.diary?.events[0]?.day?.acts.map(({ name, when, stands, use }) => [name, when, stands, use])).toEqual([
      ["Dinner", "Grand Hall", "No layout yet.", "Use this plan"], ["Dance", "Grand Hall", "No layout yet.", "Use this plan"], ["Drinks", "Saloon", "No layout yet.", null],
    ]);
    allIsWell(session);
    const { tab: hers } = await opened(theServer(), "anna");
    expect([hers.diary?.events.length, hers.diary?.events[0]?.day]).toEqual([1, null]);
    // And she can press for nothing, whatever a page may ask.
    hers.plan?.diary.use(EVENT, DINNER);
    hers.plan?.diary.see(DINNER);
    expect(hers.history.sheet).toBeNull();
  });

  it("somebody of the venue's who may not choose is told all of it, and has nothing to press", async () => {
    const { session, tab } = await opened(theServer({}, around(ACTS, { mayChoose: false })));
    expect(looks(tab)).toEqual(["No layout yet.", null, null, null]);
    await uses(session, tab);
    expect(chosenAt(session)).toEqual([]);
  });
});

describe("this plan is chosen for a part of the day", () => {
  it("at the version on the page, and the diary says so once it has been read again", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await uses(session, tab);
    expect([looks(tab), chosenAt(session)]).toEqual([WORKING, [1]]);
    await uses(session, tab);
    await answers(session, "choose");
    // It has been chosen. What the page says of it is what the diary says, and that is on its way.
    expect([looks(tab), isKept(session), chosenAt(session).length]).toEqual([WORKING, 1, 1]);
    await answers(session, "around");
    expect([looks(tab), looks(tab, DANCE)]).toEqual([CHOSEN, NONE]);
    session.answers = true;
    allIsWell(session);
  });

  it("the last change is saved first, and what is chosen is what they see", async () => {
    const { session, tab } = await opened();
    await tab.change(moved(3));
    await uses(session, tab);
    expect([looks(tab), chosenAt(session)]).toEqual([WORKING, []]);
    await session.pass(1500);
    expect([looks(tab), chosenAt(session), isKept(session), revision(session)]).toEqual([CHOSEN, [2], 2, 2]);
    // The plan goes on, and the part of the day stays with what it was given. Nobody has to wait for the diary to be read again to be told so.
    await tab.change(moved(5));
    await session.pass(1500);
    expect([looks(tab), isKept(session)]).toEqual([["Uses this plan as it was today at 12:00.", "Use it as it is now", null, null], 2]);
    await uses(session, tab);
    expect([looks(tab), isKept(session)]).toEqual([CHOSEN, 3]);
    allIsWell(session);
  });

  it("a word about the event is no change of the room", async () => {
    const { session, tab } = await opened();
    await uses(session, tab);
    await tab.change(said({ title: "Reid and Okafor" }));
    await session.pass(1500);
    await session.pass(300_000);
    expect([revision(session), looks(tab)]).toEqual([2, CHOSEN]);
  });

  const CHOSEN_AT_NOON = ["Uses this plan as it was today at 12:00.", "Use it as it is now", null, null];
  it("\"as it is now\" is said of the room that stands here, saved or not, and of no other", async () => {
    const { session, tab } = await opened();
    await uses(session, tab);
    const reads = session.asked.filter(({ what }) => what === "around").length;
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(3));
    await session.pass(1_500);
    expect([looks(tab), revision(session)]).toEqual([CHOSEN_AT_NOON, 1]);
    // Taken back, it is the room that the diary was read beside.
    await tab.undo();
    await session.pass(1_500);
    expect(looks(tab)).toEqual(CHOSEN);
    await tab.change(moved(4));
    tab.online = true;
    await tab.page("online");
    await session.pass(10_000);
    expect([looks(tab), revision(session) > 1]).toEqual([CHOSEN_AT_NOON, true]);
    expect(session.asked.filter(({ what }) => what === "around").length).toBe(reads);
    allIsWell(session);
  });

  it("and it does not come and go while a word about the event is typed", async () => {
    const { session, tab } = await opened();
    await uses(session, tab);
    const seen: (string | undefined)[] = [];
    tab.plan?.diary.subscribe(() => { seen.push(shown(tab)?.stands); });
    for (const title of ["R", "Re", "Reid", "Reid and Okafor"]) {
      await tab.change(said({ title }));
      await session.pass(700);
    }
    await session.pass(10_000);
    expect([looks(tab), new Set(seen).size <= 1, revision(session) > 1]).toEqual([CHOSEN, true, true]);
  });

  it("offline, nothing is chosen, now or once the connection is back", async () => {
    const { session, tab } = await opened();
    tab.online = false;
    await tab.page("offline");
    await uses(session, tab);
    expect(looks(tab)).toEqual([...NONE.slice(0, 3), "You’re offline, so nothing was chosen. Try again when you’re back online."]);
    tab.online = true;
    await tab.page("online");
    await session.pass(120_000);
    expect([chosenAt(session), isKept(session)]).toEqual([[], undefined]);
    await uses(session, tab);
    expect(looks(tab)).toEqual(CHOSEN);
  });

  it("a change that cannot be saved is waited for ten seconds, and nothing is chosen", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await tab.change(moved(3));
    await uses(session, tab);
    await session.pass(9_000);
    expect(looks(tab)).toEqual(WORKING);
    await session.pass(1_500);
    expect([looks(tab), chosenAt(session)]).toEqual([[...NONE.slice(0, 3), "Your last changes are not saved yet, so nothing was chosen. Press again once they are."], []]);
    // It is saved after all: that chooses nothing by itself.
    session.answers = true;
    await session.settle();
    await session.pass(120_000);
    expect([revision(session), chosenAt(session)]).toEqual([2, []]);
  });

  it("an answer that is lost on its way back: it is asked again, and chosen once", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await uses(session, tab);
    await lost(session, true);
    expect([looks(tab), isKept(session)]).toEqual([WORKING, 1]);
    session.answers = true;
    await session.pass(1_000);
    expect([looks(tab), chosenAt(session)]).toEqual([CHOSEN, [1, 1]]);
    allIsWell(session);
  });

  it("no answer at all: after three the diary is read, and it says which it was", async () => {
    for (const arrives of [false, true]) {
      const { session, tab } = await opened();
      session.answers = false;
      await uses(session, tab);
      for (const wait of [1_000, 3_000, 0]) {
        await lost(session, arrives);
        if (wait > 0) await session.pass(wait);
      }
      expect(looks(tab), String(arrives)).toEqual([...NONE.slice(0, 3), "No answer came, so nobody can say yet whether this plan was chosen. Press again: it will not be chosen twice."]);
      await answers(session, "around");
      expect(looks(tab)[0], String(arrives)).toBe(arrives ? CHOSEN[0] : NONE[0]);
      expect(looks(tab)[3] === null, String(arrives)).toBe(arrives);
    }
  });

  it("chosen, and the diary cannot be read since: that is said, and what stands there is not", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await uses(session, tab);
    await answers(session, "choose");
    session.lose(onItsWay(session, "around"));
    await session.settle();
    expect(looks(tab)).toEqual([...NONE.slice(0, 3), "This plan was chosen. The diary could not be read again just now, so what stands here is from before."]);
    session.answers = true;
    await session.pass(5_000);
    expect(looks(tab)).toEqual(CHOSEN);
  });

  it("a colleague saved another version meanwhile: nothing is chosen that nobody here has seen", async () => {
    const { session, tab } = await opened();
    await tab.rests(false);
    session.answers = false;
    await uses(session, tab);
    session.act({ type: "colleague-saves", planId: PLAN, document: documentOf(piece(1), piece(2)) });
    session.answers = true;
    await session.settle();
    await session.pass(4_000);
    expect([looks(tab)[3], isKept(session), chosenAt(session)]).toEqual(["This plan has a newer version than the one you have open, so nothing was chosen. Look at that first, and press again.", undefined, [1]]);
    // The page waits with the newer version until they have read that, and offers it.
    await tab.rests(true);
    await session.pass(60_000);
    expect([tab.plan === null, tab.shown.reloadOffered]).toEqual([false, true]);
  });

  it("a sign-in that has ended is said as such, and so is an account that may not", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await uses(session, tab);
    await answers(session, "choose", refusal(401, "UNAUTHORIZED"));
    await answers(session, "choose", refusal(401, "UNAUTHORIZED"));
    expect(looks(tab)[3]).toBe("Your sign-in has ended, so nothing was chosen. Sign in, and press again.");
    for (const [status, code, words] of [
      [403, "FORBIDDEN", "Your account cannot choose layouts for this event, so nothing was chosen."], [404, "NOT_FOUND", "The venue’s diary does not have this part of the day any more, so nothing was chosen."],
      [409, "CONFIGURATION_SPACE_MISMATCH", "The venue’s diary did not take this plan for it. Nothing was chosen."], [429, "RATE_LIMITED", "That was asked for too often in a short time. Try again in a few minutes."],
    ] as const) {
      const { session: other, tab: theirs } = await opened();
      other.answers = false;
      await uses(other, theirs);
      await answers(other, "choose", refusal(status, code));
      expect([looks(theirs)[3], isKept(other), theirs.shown.words], code).toEqual([words, undefined, "Saved"]);
    }
  });

  it("two are chosen one after the other, and a part of the day in another room never is", async () => {
    const { session, tab } = await opened();
    tab.plan?.diary.use(EVENT, DINNER);
    tab.plan?.diary.use(EVENT, DANCE);
    tab.plan?.diary.use(EVENT, DRINKS);
    tab.plan?.diary.use(OTHER, DINNER);
    await session.settle();
    expect([looks(tab), looks(tab, DANCE), isKept(session, DRINKS), chosenAt(session)]).toEqual([CHOSEN, CHOSEN, undefined, [1, 1]]);
    allIsWell(session);
  });

  it("whoever signs out has nothing of it on the page, and an answer that comes after is told to nobody", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await uses(session, tab);
    session.arrive(onItsWay(session));
    tab.online = false;
    await tab.page("offline");
    await tab.change(moved(3));
    await session.signIn(0, { kind: "signed-out" });
    const back = session.wire.find(({ asked }) => asked.what === "choose");
    if (back !== undefined) session.answer(back);
    await session.settle();
    expect(tab.diary).toBeNull();
  });

  it("what was said of a press is over for whoever signs in again", async () => {
    const { session, tab } = await opened();
    session.answers = false;
    await uses(session, tab);
    await answers(session, "choose", refusal(429, "RATE_LIMITED"));
    expect(looks(tab)[3]).toBe("That was asked for too often in a short time. Try again in a few minutes.");
    await tab.change(moved(3));
    await session.signIn(0, { kind: "signed-out" });
    expect(tab.diary).toBeNull();
    session.answers = true;
    await session.signIn(0, { kind: "signed-in", personId: "ben" });
    await session.pass(61_000);
    expect(looks(tab)).toEqual(NONE);
  });

  const NAMED = (): ServerState => theServer({ versions: [{ revision: 1, at: "2026-12-20T09:00:00.000Z", document: worded(1, { label: "Mary Smith" })(documentOf(piece(1))), by: "anna's browser", person: "anna", saveId: null }] });

  const has = (tab: Tab, name: string): boolean => (tab.plan?.store.read("room") ?? "").includes(name);
  it("words were taken out of the plan: it is the same version and the same room, chosen without them, and they leave the page", async () => {
    const { session, tab } = await opened(NAMED());
    await tab.rests(false);
    session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    await session.pass(61_000);
    expect([tab.shown.reloadOffered, has(tab, "Mary Smith")]).toEqual([true, true]);
    await uses(session, tab);
    expect([looks(tab), chosenAt(session), isKept(session)]).toEqual([CHOSEN, [1], 1]);
    await tab.rests(true);
    await session.pass(61_000);
    expect([tab.reloads, has(tab, "Mary Smith"), looks(tab)]).toEqual([1, false, CHOSEN]);
  });

  it("nor do they wait where nothing could be chosen, because a colleague has saved another version", async () => {
    const { session, tab } = await opened(NAMED());
    await tab.rests(false);
    session.act({ type: "colleague-saves", planId: PLAN, document: worded(2, { label: "Mary Smith" })(documentOf(piece(1), piece(2))) });
    await uses(session, tab);
    await session.pass(5_000);
    expect(looks(tab)[3]).toBe("This plan has a newer version than the one you have open, so nothing was chosen. Look at that first, and press again.");
    await tab.rests(true);
    await session.pass(61_000);
    expect(tab.reloads).toBe(0);
    session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    await session.pass(61_000);
    expect([tab.reloads > 0, has(tab, "Mary Smith")]).toEqual([true, false]);
  });

  it("a page that has to be loaded again waits for the press, and no longer", async () => {
    const { session, tab } = await opened(NAMED());
    await tab.rests(true);
    await session.pass(56_000);
    session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    session.answers = false;
    await uses(session, tab);
    const press = onItsWay(session);
    // The page asks how the plan stands, as it does every minute, and hears of it. Only the press has no answer yet.
    await session.pass(5_000);
    for (let one = session.wire.find((sending) => sending !== press); one !== undefined; one = session.wire.find((sending) => sending !== press)) {
      session.arrive(one);
      session.answer(one);
      await session.settle();
    }
    expect([tab.reloads, tab.shown.reloadOffered, looks(tab)]).toEqual([0, true, WORKING]);
    session.arrive(press);
    session.answer(press);
    session.answers = true;
    await session.settle();
    expect(tab.reloads).toBe(1);
  });
});

describe("the version that a part of the day goes by", () => {
  const TABLES = [documentOf(piece(1)), documentOf(piece(1), piece(2)), documentOf(piece(1), piece(2), piece(3))];
  const saved = (count: number, at: string): ServerVersion => ({ revision: count, at, document: TABLES[count - 1] ?? TABLES[0] ?? documentOf(), by: "anna's browser", person: "anna", saveId: null });
  const VERSIONS = [saved(1, "2026-12-20T09:00:00.000Z"), saved(2, "2026-12-20T09:01:00.000Z"), saved(3, "2026-12-20T09:03:00.000Z")];
  const hers = (layout: PlanAct["layout"] = goesBy(2)): ServerState => theServer({ owner: "ben", versions: VERSIONS }, around([act(DINNER, "Dinner", { layout }), act(DANCE, "Dance", { layout: goesBy(null, { hasChanged: true }) })]));

  it("opens among the earlier versions, to look at, and the plan that can be changed stands behind it", async () => {
    const { session, tab } = await opened(hers());
    expect([looks(tab), shown(tab)?.see]).toEqual([["Uses this plan as it was on Sunday at 09:02.", "Use it as it is now", null, null], "See that version"]);
    const before = placeHere(tab);
    tab.plan?.diary.see(DINNER);
    await session.settle();
    const { version, entries } = tab.earlier;
    expect([version?.revision, (JSON.parse(version?.room ?? "{}") as { readonly objects?: readonly unknown[] }).objects?.length]).toEqual([2, 2]);
    // It ends a line of its own there, for all that three were saved within five minutes, and says what goes by it.
    expect(entries?.map(({ revision: of, marks }) => [of, marks.filter((mark) => mark.includes("goes by"))])).toEqual([[3, []], [2, ["Dinner goes by this version"]]]);
    await tab.looksBack((history) => { history.close(); });
    expect([tab.history.sheet, tab.shown.readOnly, placeHere(tab)]).toEqual([null, null, before]);
    allIsWell(session);
  });

  it("where parts of several events go by a version, each says of which event it is", async () => {
    const dinners = around([act(DINNER, "Dinner", { layout: goesBy(2) }), act(DANCE, "Dance", { layout: goesBy(1) })]);
    const supper = around([act(DRINKS, "Dinner", { layout: goesBy(2) })]).events.map((event) => ({ ...event, id: OTHER, name: "Guild supper" }));
    const { tab, session } = await opened(theServer({ owner: "ben", versions: VERSIONS }, { ...dinners, events: [...dinners.events, ...supper] }));
    tab.plan?.diary.see(DINNER);
    await session.settle();
    const { version, entries } = tab.earlier, said = "Dinner (Reid wedding) and Dinner (Guild supper) go by this version";
    expect(entries?.map(({ revision: of, marks }) => [of, marks.filter((mark) => mark.includes("by this version"))])).toEqual([[3, []], [2, [said]], [1, ["Dance (Reid wedding) goes by this version"]]]);
    expect(version?.lines).toContain(said);
    allIsWell(session);
  });

  it("nobody knows which one it was: there is none to look at, and a page that asks for it is told so", async () => {
    const { session, tab } = await opened(hers());
    expect(shown(tab, DANCE)?.see).toBeNull();
    tab.plan?.diary.see(DANCE);
    await session.settle();
    expect([tab.earlier.version, tab.earlier.entries?.length, tab.earlier.problem]).toEqual([null, 2, "None of these versions is marked as the one for that part of the day. The venue’s diary, beside the plan, says what it goes by."]);
    allIsWell(session);
  });

  it("is found by an address that names the part of the day, before the diary has been read", async () => {
    const session = new Session(hers());
    session.answers = false;
    const opening = session.open(PLAN, { person: "ben" });
    await session.settle();
    const load = session.wire.find(({ asked }) => asked.what === "load");
    if (load === undefined) throw new Error("The plan was not asked for");
    session.arrive(load);
    const back = session.wire.find(({ asked }) => asked.what === "load");
    if (back !== undefined) session.answer(back);
    await session.settle();
    const tab = await opening;
    expect(tab.diary).toBeNull();
    tab.plan?.diary.see(DINNER);
    session.answers = true;
    await session.settle();
    expect([tab.earlier.version?.revision, planAt(session).versions.length]).toEqual([2, 3]);
  });

  it("the plan's own client is not told that anything goes by a version, and their list is not divided for it", async () => {
    const state = theServer({ versions: VERSIONS }, around([act(DINNER, "Dinner", { layout: goesBy(2) })]));
    const { session, tab } = await opened(state, "anna");
    await tab.looksBack((history) => { history.open(); });
    await session.settle();
    expect(tab.earlier.entries?.map(({ revision: of }) => of)).toEqual([3]);
    expect(JSON.stringify([tab.earlier, tab.diary])).not.toMatch(/Dinner|goes by/iu);
  });

  it("another layout is one press away, at the version that the part of the day goes by", async () => {
    const { tab } = await opened(theServer({}, around([act(DINNER, "Dinner", { layout: goesBy(null, { planId: OTHER, name: "Long tables", isThisPlan: false }) }), act(DRINKS, "Drinks", { isThisRoom: false, roomName: "Saloon", layout: goesBy(null, { planId: OTHER, name: "Saloon", isThisPlan: false, opensHere: false, isShown: false }) }), act(DANCE, "Dance", { layout: goesBy(null, { planId: OTHER, name: "Early", isThisPlan: false, isShown: false }) })])));
    expect([shown(tab)?.stands, shown(tab)?.layout, shown(tab)?.use]).toEqual(["Uses another layout, as it was on Sunday at 09:02:", { name: "Long tables", address: `/studio/?plan=${OTHER}&act=${DINNER}`, detail: null }, "Use this plan instead"]);
    // Where its own page cannot show that version, it opens as it is by now, and nobody goes there thinking otherwise.
    expect([shown(tab, DRINKS)?.layout, shown(tab, DANCE)?.layout]).toEqual([{ name: "Saloon", address: `/plan/${OTHER}`, detail: "Opens in the earlier planner. It may have changed since" }, { name: "Early", address: `/studio/?plan=${OTHER}`, detail: "It may have changed since" }]);
  });
});

it("an event that is called off has no parts of its day here", async () => {
  const { tab } = await opened(theServer({}, around(ACTS, { isCalledOff: true })));
  expect([tab.diary?.events[0]?.over === null, tab.diary?.events[0]?.day]).toEqual([false, null]);
});
