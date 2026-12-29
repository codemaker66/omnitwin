import { describe, expect, it } from "vitest";
import { annasPlan, documentOf, moved, OTHER_PLAN, piece, PLAN, planOf, worded } from "../../model/protocol/made-up.js";
import { serverWith, VENUE } from "../../model/protocol/server.js";
import { Session, type Sending, type Tab } from "../../model/protocol/session.js";
import type { TabFacts } from "../../core/protocol/state.js";
import { BRIDGE_KEYS, deviceKey, scopeOf } from "../../core/records/scope.js";
import { allIsWell, place, placeHere, reads, revision, standing } from "./at-the-page.js";

// Two tabs at one plan on one device share its records, and one of them sends.

const colleague = { type: "colleague-adds", planId: PLAN, piece: piece(9) } as const;

async function two(options: { readonly locks?: boolean } = {}): Promise<{ readonly session: Session; readonly first: Tab; readonly second: Tab }> {
  const session = new Session(annasPlan(), options);
  return { session, first: await session.open(PLAN), second: await session.open(PLAN) };
}

/** The tab that has the plan's lock. */
const sender = (session: Session): Tab | undefined => session.locks.get(`0 ${BRIDGE_KEYS}${scopeOf("anna", VENUE.id, PLAN).id}`)?.[0]?.tab;

/** The first tab is left for the second one. */
async function left(first: Tab, second: Tab): Promise<void> {
  await second.page("hidden");
  await first.page("hidden");
  await second.page("visible");
}

it("a plan with a number in it that the platform had to replace: every tab opens it to look at, also one that has it from the device alone", async () => {
  const session = new Session(serverWith([planOf(documentOf(piece(1, { label: "A number was replaced" }), piece(2)))]));
  const opens = ({ outcome, shown }: Tab): readonly unknown[] => [outcome?.kind, shown.readOnly?.reason];
  const tabs = [await session.open(PLAN), await session.open(PLAN)];
  expect(tabs.map(opens)).toEqual([["refused", "refused-layout"], ["refused", "refused-layout"]]);
  for (const tab of tabs) tab.close();
  const later = await session.open(PLAN, { online: false });
  await session.pass(20_000);
  expect(opens(later)).toEqual(["refused", "refused-layout"]);
  expect([await later.change(moved(3)), session.sent("save")]).toEqual([false, []]);
});

describe("a plan this room cannot show, opened a second time", () => {
  const shows = documentOf(piece(1, { label: "Studio cannot show this" }), piece(2));

  it.each(["is looked at", "sleeps with the lock in its hand", "is hidden"] as const)("while the first tab %s: the second opens to look at too, and takes no change", async (first) => {
    const session = new Session(serverWith([planOf(shows)]));
    const before = await session.open(PLAN);
    if (first === "sleeps with the lock in its hand") before.sleeps("kept");
    if (first === "is hidden") await before.page("hidden");
    const tab = await session.open(PLAN);
    expect(tab.outcome).toMatchObject({ kind: "refused", words: "This plan cannot be shown exactly: 1 piece.", issues: [{ index: 0, source: "studio" }] });
    await session.pass(120_000);
    expect([reads(tab), await tab.change(moved(3)), session.sent("save")]).toEqual(["View only: this plan cannot be shown exactly", false, []]);
  });

  it("with no answer from the platform: what this device has of it opens to look at, and takes no change", async () => {
    const session = new Session(serverWith([planOf(shows)]));
    (await session.open(PLAN)).close();
    const tab = await session.open(PLAN, { online: false });
    await session.pass(20_000);
    expect(tab.outcome).toMatchObject({ kind: "refused", issues: [{ index: 0, source: "studio" }] });
    expect([tab.shown.readOnly?.reason, await tab.change(moved(3))]).toEqual(["refused-layout", false]);
  });
});

describe("\"Keep it as a new plan\", pressed in the tab that does not send", () => {
  async function claimed(): Promise<{ readonly session: Session; readonly first: Tab; readonly second: Tab }> {
    const there = await two();
    there.session.act({ type: "claim", planId: PLAN, by: "ben" });
    await there.second.change(moved(3));
    await there.session.pass(65_000);
    expect([sender(there.session), there.second.offers]).toEqual([there.first, ["keep-as-new-plan"]]);
    return there;
  }

  it("the tab it was pressed in goes to the new plan, and there is one", async () => {
    const { session, first, second } = await claimed();
    await second.press("keep-as-new-plan");
    await session.pass(5000);
    const [target] = second.went;
    const ref = target?.kind === "plan" ? target.ref : "";
    expect([ref !== PLAN && session.server.plans[ref] !== undefined, Object.keys(session.server.plans).length, first.went]).toEqual([true, 2, second.went]);
  });

  it("the tab it was not pressed in stays where it is when the sender is pressed", async () => {
    const { session, first, second } = await claimed();
    await first.press("keep-as-new-plan");
    await session.pass(5000);
    expect([first.went.length, second.went, placeHere(second)]).toEqual([1, [], 3]);
  });

  it("pressed while the tab that sends is asleep: nobody carries that press out, and a later making in the other tab does not take this one along", async () => {
    const { session, first, second } = await claimed();
    first.sleeps("kept");
    await second.press("keep-as-new-plan");
    await session.pass(5000);
    expect([sender(session), second.went]).toEqual([second, []]);
    await first.wakes("visible");
    await left(second, first);
    await session.pass(5000);
    expect(sender(session)).toBe(first);
    await first.press("keep-as-new-plan");
    await session.pass(5000);
    expect([first.went.length, second.went]).toEqual([1, []]);
  });

  it("refused: both say so, and a later making in the other tab takes nobody along", async () => {
    const { session, first, second } = await claimed();
    session.act({ type: "switches", switches: { saveRoute: "open", adoption: "open", newPlans: "closed" } });
    await second.press("keep-as-new-plan");
    expect([first.shown.detail, second.shown.detail]).toEqual(Array.from({ length: 2 }, () => "The new plan was not made. Your work is kept on this device. You can no longer change this plan."));
    session.act({ type: "switches", switches: { saveRoute: "open", adoption: "open", newPlans: "open" } });
    await first.press("keep-as-new-plan");
    await session.pass(5000);
    expect([first.went.length, second.went]).toEqual([1, []]);
  });
});

describe("two tabs, and only one of them is looked at", () => {
  it("left with nothing owed, a tab lets the one that is looked at send, and has the lock back when they return to it", async () => {
    const { session, first, second } = await two();
    await left(first, second);
    expect(sender(session)).toBe(second);
    await second.change(moved(3));
    await session.pass(1500);
    expect([first.shown.words, second.shown.words, place(session)]).toEqual(["Saved", "Saved", 3]);
    await left(second, first);
    expect(sender(session)).toBe(first);
    allIsWell(session);
  });

  it("left with work unsent, it sends that first, and only then lets go", async () => {
    const { session, first, second } = await two();
    session.answers = false;
    await first.change(moved(3));
    await session.pass(1500);
    await left(first, second);
    expect(sender(session)).toBe(first);
    session.answers = true;
    await session.settle();
    expect([sender(session), place(session), session.sent("save").length]).toEqual([second, 3, 1]);
    allIsWell(session);
  });

  it("left with a choice that nobody has made: the tab that is looked at has the lock at once, asks the same, and carries it out itself", async () => {
    const { session, first, second } = await two();
    session.act(colleague);
    await first.change(moved(3));
    await session.pass(5000);
    expect(first.offers).toEqual(["mine", "theirs"]);
    await left(first, second);
    expect([sender(session), second.offers]).toEqual([second, ["mine", "theirs"]]);
    session.answers = false;
    await second.press("mine");
    expect(session.wire.map((one) => [one.tab, one.asked.what])).toEqual([[second, "save"]]);
    session.answers = true;
    await session.settle();
    expect([first.shown.words, second.shown.words, place(session)]).toEqual(["Saved", "Saved", 3]);
    allIsWell(session);
  });

  it("the tab that is looked at closes with work unsent: the one in the background sends it, and lets go again", async () => {
    const { session, first, second } = await two();
    await left(first, second);
    await second.change(moved(3));
    second.close();
    await session.settle();
    expect([place(session), session.sent("save").length, sender(session)]).toEqual([3, 1, undefined]);
    allIsWell(session);
  });

  it("neither is looked at, and one of them has the lock with nothing owed: it is not passed to and fro", async () => {
    const { session, first, second } = await two();
    await first.page("hidden");
    await second.page("hidden");
    await session.pass(180_000);
    expect([sender(session), first.shown.words, second.shown.words]).toEqual([undefined, "Saved", "Saved"]);
    allIsWell(session);
  });

  it("two windows side by side: the one that sends answers, and keeps the lock however long the platform takes", async () => {
    const { session, first, second } = await two();
    session.answers = false;
    await second.change(moved(3));
    await session.pass(30_000);
    expect([sender(session), first.shown.words, second.shown.words]).toEqual([first, "Offline: kept on this device", "Offline: kept on this device"]);
    session.answers = true;
    await session.settle();
    await session.pass(60_000);
    expect([first.shown.words, second.shown.words, place(session)]).toEqual(["Saved", "Saved", 3]);
    allIsWell(session);
  });
});

describe("a tab that the browser puts to sleep", () => {
  it("with the lock in its hand: the tab that is looked at takes it and sends within five seconds, and the sleeper, awake again, sends nothing beside it", async () => {
    const { session, first, second } = await two();
    first.sleeps("kept");
    await second.change(moved(3));
    await session.pass(5000);
    expect([sender(session), second.shown.words, place(session)]).toEqual([second, "Saved", 3]);
    await first.wakes("visible");
    expect(sender(session)).toBe(second);
    await first.change(moved(4));
    await session.pass(5000);
    expect([first.shown.words, second.shown.words, place(session), revision(session), session.sent("save").length]).toEqual(["Saved", "Saved", 4, 3, 2]);
    allIsWell(session);
  });

  it("with the lock in its hand and a save on its way: the other settles it, and nothing is saved twice", async () => {
    const { session, first, second } = await two();
    session.answers = false;
    await first.change(moved(3));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) session.arrive(sending);
    await first.page("hidden");
    first.sleeps("kept");
    session.answers = true;
    await second.page("visible");
    await session.pass(5000);
    expect([sender(session), second.shown.words, revision(session), place(session)]).toEqual([second, "Saved", 2, 3]);
    await first.wakes("restored");
    await session.pass(5000);
    expect([sender(session), first.shown.words, revision(session)]).toEqual([second, "Saved", 2]);
    allIsWell(session);
  });

  it.each([["says that it is back", false], ["hears that the lock is lost", true]])("and its lock given to the next: awake again, it knows that it sends no longer, also when it first %s", async (_what, newsFirst) => {
    const { session, first, second } = await two();
    session.answers = false;
    await first.change(moved(3));
    await session.pass(1500);
    await first.page("hidden");
    first.sleeps("given-away");
    session.answers = true;
    await session.settle();
    expect(sender(session)).toBe(second);
    await second.change(moved(4));
    await first.wakes("restored", newsFirst);
    await first.change(moved(5));
    await session.pass(10_000);
    expect([sender(session), first.shown.words, second.shown.words, place(session)]).toEqual([second, "Saved", "Saved", 5]);
    allIsWell(session);
  });

  it("while it waits for the lock: awake again it still waits, and does not send as if it had it", async () => {
    const { session, first, second } = await two();
    second.sleeps("given-away");
    await second.wakes("restored");
    session.answers = false;
    await second.change(moved(3));
    await session.pass(1500);
    expect([sender(session), session.wire.map((one) => one.tab)]).toEqual([first, [first]]);
    session.answers = true;
    await session.settle();
    expect([first.shown.words, second.shown.words, place(session)]).toEqual(["Saved", "Saved", 3]);
    allIsWell(session);
  });

  it("alone on the device, with a choice standing: awake again it has the lock again, and asks the same", async () => {
    const session = new Session(annasPlan());
    const only = await session.open(PLAN);
    session.act(colleague);
    await only.change(moved(3));
    await session.pass(5000);
    await only.page("hidden");
    only.sleeps("given-away");
    await only.wakes("restored");
    expect([sender(session), only.shown.words, only.offers]).toEqual([only, "Changed elsewhere", ["mine", "theirs"]]);
    await only.press("mine");
    await session.pass(5000);
    expect([only.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("beside one that they look at all the while, and touch nothing in: within a minute or so that one sends, and hears of a colleague's change", async () => {
    const { session, first, second } = await two();
    first.sleeps("kept");
    session.act(colleague);
    await session.pass(130_000);
    expect([sender(session), second.shown.words, second.shown.detail]).toEqual([second, "Saved", expect.stringContaining("A newer version is ready")]);
    allIsWell(session);
  });

  it("the connection came back while it slept, and nobody told it: awake again it knows, and says of the next change that it is being saved", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.page("offline");
    tab.sleeps("given-away");
    tab.online = true;
    await tab.wakes("restored");
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    expect(tab.shown.words).toBe("Saving");
    session.answers = true;
    await session.settle();
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("awake again, it says what stands on the device before the platform has said anything", async () => {
    const { session, first, second } = await two();
    first.sleeps("kept");
    await second.change(moved(3));
    await session.pass(10_000);
    expect([second.shown.words, place(session)]).toEqual(["Saved", 3]);
    second.close();
    session.answers = false;
    await first.wakes("visible");
    expect([first.shown.words, placeHere(first)]).toEqual(["Saved", 3]);
    session.answers = true;
    await session.pass(65_000);
    expect(first.shown.words).toBe("Saved");
    allIsWell(session);
  });

  it("the same with no lock to be had: the plan went to the venue while it slept, and it takes no change from then on", async () => {
    const { session, first, second } = await two({ locks: false });
    first.sleeps("kept");
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(61_000);
    expect(second.shown.readOnly?.reason).toBe("sent");
    second.close();
    session.answers = false;
    await first.wakes("visible");
    expect([first.shown.words, first.shown.readOnly?.reason, await first.change(moved(3))]).toEqual(["View only: sent to the venue", "sent", false]);
    session.answers = true;
    await session.pass(65_000);
    allIsWell(session);
  });

  it("nobody looks at the other tab either: it leaves the lock where it is until they do", async () => {
    const { session, first, second } = await two();
    await second.page("hidden");
    session.answers = false;
    await first.change(moved(3));
    first.sleeps("kept");
    session.answers = true;
    await session.pass(120_000);
    expect([sender(session), place(session)]).toEqual([first, 0]);
    await second.page("visible");
    await session.pass(5000);
    expect([sender(session), second.shown.words, place(session)]).toEqual([second, "Saved", 3]);
    allIsWell(session);
  });

  it("left again before the three seconds are over, the other tab does not take the lock either", async () => {
    const { session, first, second } = await two();
    first.sleeps("kept");
    await second.change(moved(3));
    await session.pass(1000);
    await second.page("hidden");
    await session.pass(120_000);
    expect([sender(session), place(session)]).toEqual([first, 0]);
    await second.page("visible");
    await session.pass(5000);
    expect([sender(session), second.shown.words, place(session)]).toEqual([second, "Saved", 3]);
    allIsWell(session);
  });

  it("brought back by the browser's way back, it is looked at: it stands in line again, and sends when the other is left", async () => {
    const { session, first, second } = await two();
    await left(first, second);
    first.sleeps("given-away");
    await first.wakes("restored");
    await second.page("hidden");
    expect(sender(session)).toBe(first);
    await first.change(moved(3));
    await session.pass(5000);
    expect([first.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("in the middle of a press: the press has chosen nothing, and the tab that is looked at asks again", async () => {
    const { session, first, second } = await two();
    session.act(colleague);
    await first.change(moved(3));
    await session.pass(5000);
    session.answers = false;
    await first.press("mine");
    first.sleeps("kept");
    await second.page("visible");
    session.answers = true;
    await session.pass(5000);
    expect([sender(session), second.shown.words]).toEqual([second, "Saved"]);
    await first.wakes("visible");
    await session.pass(5000);
    expect([first.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });
});

describe("two tabs on one device", () => {
  it("a change in either tab is sent once, by the first, and both say the same words", async () => {
    const { session, first, second } = await two();
    await second.change(moved(3));
    expect([first.shown.words, second.shown.words]).toEqual(["Saving", "Saving"]);
    await session.pass(5000);
    expect([first.shown.words, second.shown.words, session.sent("save").length, place(session)]).toEqual(["Saved", "Saved", 1, 3]);
    expect(session.log.filter((one) => one.asked.what === "save")).toHaveLength(1);
    allIsWell(session);
  });

  it("the connection goes: the tab that does not send says so too", async () => {
    const { session, first, second } = await two();
    first.online = false;
    await first.page("offline");
    await second.change(moved(3));
    await session.pass(20_000);
    expect([first.shown.words, second.shown.words]).toEqual(["Offline: kept on this device", "Offline: kept on this device"]);
    allIsWell(session);
  });

  it("the sending tab closes with a save nobody answered: the other settles it, and says Saved once", async () => {
    const { session, first, second } = await two();
    session.answers = false;
    await first.change(moved(3));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) session.arrive(sending);
    first.close();
    session.answers = true;
    await session.settle();
    await session.pass(10_000);
    expect([second.shown.words, revision(session), place(session)]).toEqual(["Saved", 2, 3]);
    allIsWell(session);
  });

  it("a tab opened while the other's save stands refused says the same, and so does one whose own plan could not be read", async () => {
    const { session, first, second } = await two();
    second.close();
    session.answers = false;
    await first.change(moved(3));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) session.answer(sending, { kind: "response", status: 422, isJson: true, json: { error: "No.", code: "PLACEMENT_OUT_OF_BOUNDS", details: { invalid: [{ index: 0, positionX: 400, positionZ: 1 }] } } });
    await session.settle();
    session.answers = true;
    second.start();
    await session.settle();
    expect([second.shown.words, second.shown.detail]).toEqual([first.shown.words, first.shown.detail]);
    second.close();
    second.online = false;
    second.start();
    await session.settle();
    expect([second.shown.words, second.shown.detail]).toEqual([first.shown.words, first.shown.detail]);
    allIsWell(session);
  });

  it("sent to the venue, and words taken out that nobody can name: the tab that opens on the first one's records takes no changes either", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: "Old" }), piece(2)))]));
    const first = await session.open(PLAN);
    session.act({ type: "retention-pass", planId: PLAN });
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    first.close();
    session.answers = false;
    first.start();
    await session.settle();
    // The device did not know that the plan was sent: it is read once more before that is believed.
    for (const answer of [null, null, { kind: "none", why: "failed" }] as const) {
      const [sending] = session.wire;
      if (sending === undefined) throw new Error("Nothing was asked");
      if (answer === null) session.arrive(sending);
      session.answer(session.wire[0] ?? sending, answer);
      await session.settle();
    }
    session.answers = true;
    const second = await session.open(PLAN);
    expect([first.shown.words, second.shown.words, second.shown.readOnly?.reason]).toEqual(["View only: sent to the venue", "View only: sent to the venue", "sent"]);
    allIsWell(session);
  });

  it("a newer version is ready and a second tab is open: the page that is loaded again opens it, says so, and the other has it too", async () => {
    const { session, first, second } = await two();
    session.act(colleague);
    await session.pass(60_000);
    expect(reads(first)).toBe("Saved | A newer version is ready. Reload to open it.");
    await first.press("reload");
    await session.pass(5000);
    expect([reads(first), first.plan?.store.read("room")?.includes(piece(9).id)]).toEqual(["Saved | The newer saved version is open.", true]);
    expect([second.shown.words, second.plan?.store.read("room")?.includes(piece(9).id)]).toEqual(["Saved", true]);
    allIsWell(session);
  });

  it.each([
    ["a newer version was ready here", { type: "colleague-adds", planId: PLAN, piece: piece(9) }, "A newer version is ready. Reload to open it."],
    ["words were to be taken out here", { type: "retention-pass", planId: PLAN }, "Words were removed from this plan for privacy. Reload to open it without them."],
  ] as const)("%s, and a second tab that opens has seen to it: the first one has it too, and stops offering a reload", async (_what, act, offer) => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: "Old" }), piece(2)))]));
    const first = await session.open(PLAN);
    session.act(act);
    await session.pass(60_000);
    expect([first.shown.detail, first.offers]).toEqual([offer, ["reload"]]);
    await session.open(PLAN);
    await session.pass(5000);
    expect([reads(first), first.offers]).toEqual(["Saved", []]);
    allIsWell(session);
  });

  it("a newer version was ready here, a second tab has opened it, and this one reads the plan before it hears of that: it has it too, offers it no more, and opens for changes by its own reload", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)))]));
    const first = await session.open(PLAN);
    const asks = (what: "state" | "load"): Sending => {
      const asked = session.wire.find((sent) => sent.tab === first && sent.asked.what === what);
      if (asked === undefined) throw new Error(`The first tab has not asked for the ${what}`);
      return asked;
    };
    session.act({ type: "switches", switches: { saveRoute: "closed", adoption: "open", newPlans: "open" } });
    session.act(colleague);
    await session.pass(60_000);
    expect([reads(first), first.offers]).toEqual(["View only: saving is not open yet | A newer version is ready. Reload to open it.", ["reload"]]);
    session.act({ type: "switches", switches: { saveRoute: "open", adoption: "open", newPlans: "open" } });
    session.answers = false;
    await session.pass(60_000);
    const state = asks("state");
    session.arrive(state);
    session.answers = true;
    const opening = session.open(PLAN);
    session.answer(state);
    await opening;
    await session.pass(5000);
    const now = (): readonly unknown[] => [reads(first), first.offers, first.plan?.store.read("room")?.includes(piece(9).id)];
    // What the second tab wrote is no work of this one's that waits to be saved: a page that could only be looked at stays so until it is loaded again.
    expect(now()).toEqual(["View only | This plan can be changed again. Reload to change it.", ["reload"], true]);
    await first.press("reload");
    expect([first.shown.words, first.offers, await first.change(moved(3))]).toEqual(["Saved", [], true]);
    allIsWell(session);
  });

  it("words were taken out with work unsent and a second tab open: one reload takes them out here, and the work is sent", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: "Mary Smith, wheelchair" }), piece(2)))]));
    const [first, second] = [await session.open(PLAN), await session.open(PLAN)];
    session.act({ type: "retention-pass", planId: PLAN });
    await first.change(moved(3));
    await session.pass(5000);
    expect([first.offers, second.shown.words]).toEqual([["reload"], "Not saved: kept on this device"]);
    await first.press("reload");
    expect(reads(first)).toBe("Saving | Words were removed from 1 piece for privacy.");
    await session.pass(5000);
    expect([reads(first), second.shown.words, place(session)]).toEqual(["Saved | Words were removed from 1 piece for privacy.", "Saved", 3]);
    expect(JSON.stringify([...session.deviceOf(first).kept.values()])).not.toContain("Mary Smith");
    allIsWell(session);
  });

  it("a colleague puts a note on a piece, and neither tab may read it: the one that is loaded again holds the piece, and the other asks for a reload", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
    const [first, second] = [await session.open(PLAN, { person: null }), await session.open(PLAN, { person: null })];
    session.act({ type: "colleague-saves", planId: PLAN, document: worded(2, { notes: "By the door" })(documentOf(piece(1), piece(2))) });
    await session.pass(60_000);
    await first.press("reload");
    await session.pass(5000);
    expect([first.plan?.held.ids(), reads(second), second.offers]).toEqual([[piece(2).id], "Saved | Reload to continue.", ["reload"]]);
    await second.press("reload");
    expect([second.plan?.held.ids(), second.offers]).toEqual([[piece(2).id], []]);
    allIsWell(session);
  });

  it("changed by a colleague and sent to the venue, and the other tab opens on that: the tab that sends takes no changes from then on", async () => {
    const { session, first, second } = await two();
    session.act(colleague);
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await second.reopen();
    await session.pass(5000);
    expect([first.shown.words, second.shown.words]).toEqual(["View only: sent to the venue", "View only: sent to the venue"]);
    allIsWell(session);
  });

  it("the plan is sent to the venue: the tab that does not send is closed for changes too, and its unsent work is said to be here", async () => {
    for (const unsent of [false, true]) {
      const { session, first, second } = await two();
      session.act({ type: "review", planId: PLAN, status: "submitted" });
      if (unsent) await second.change(moved(3));
      await session.pass(61_000);
      const expected = unsent ? "Changed elsewhere" : "View only: sent to the venue";
      expect([first, second].map((tab) => [tab.shown.words, tab.shown.readOnly?.reason])).toEqual([[expected, "sent"], [expected, "sent"]]);
      expect([await first.change(moved(4)), await second.change(moved(4))]).toEqual([false, false]);
      allIsWell(session);
    }
  });

  it("the plan is withdrawn elsewhere, and the other tab says that nothing is in the way: this one opens for changes by its own reload", async () => {
    const { session, first, second } = await two();
    for (const status of ["submitted", "withdrawn"] as const) {
      session.act({ type: "review", planId: PLAN, status });
      await session.pass(61_000);
    }
    const open: TabFacts = { stopped: null, notice: null, told: null, paused: false, silent: false, lastLoss: "offline", unchecked: false, newOpen: null, readOnly: null, made: null, send: null };
    session.wrote(first, deviceKey(scopeOf("anna", VENUE.id, PLAN), "bridge", "told"), JSON.stringify(open));
    await session.settle();
    expect([second.shown.words, second.offers, await second.change(moved(3))]).toEqual(["View only", ["reload"], false]);
    await second.press("reload");
    expect(await second.change(moved(3))).toBe(true);
    await session.pass(5000);
    expect([second.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("a page that cannot read the plan's document stays closed for changes, whatever the other tab says", async () => {
    const { session, first, second } = await two();
    second.close();
    session.answers = false;
    second.start();
    await session.settle();
    const load = session.wire.find((one) => one.asked.what === "load");
    const [known] = session.log;
    if (load === undefined || known?.answer.kind !== "response") throw new Error("The plan was not loaded");
    const { data } = known.answer.json as { readonly data: { readonly document: object } };
    session.answer(load, { ...known.answer, json: { data: { ...data, document: { ...data.document, schema: "venviewer.plan-document.v9", newThing: true } } } });
    session.answers = true;
    await session.settle();
    await first.change(moved(3));
    await session.pass(5000);
    expect([first.shown.words, second.outcome?.kind, second.shown.readOnly?.reason, await second.change(moved(4))]).toEqual(["Saved", "newer", "newer-document", false]);
    allIsWell(session);
  });

  it("undone in the tab that does not send: nothing is owed, and it says so within two seconds", async () => {
    const { session, second } = await two();
    await second.change(moved(3));
    expect(second.shown.words).toBe("Saving");
    await second.undo();
    await session.pass(2000);
    expect([second.shown.words, session.sent("save").length]).toEqual(["Saved", 0]);
    allIsWell(session);
  });

  it("a tab whose question the full device did not keep takes the other's place, and both say the same", async () => {
    const { session, first, second } = await two();
    second.close();
    session.deviceOf(first).full = true;
    second.online = false;
    second.start();
    await session.settle();
    expect(second.shown.cause).toBe("offline");
    session.deviceOf(first).full = false;
    second.online = true;
    await session.pass(60_000);
    expect([sender(session), first.shown.words, second.shown.words, second.shown.detail]).toEqual([second, "Saved", "Saved", null]);
    allIsWell(session);
  });

  it("what the device will not keep, in the tab that does not send, is sent by that tab", async () => {
    const { session, first, second } = await two();
    session.deviceOf(first).full = true;
    await second.change(moved(3));
    expect(second.shown.keptOn).toBe("tab");
    // No later than any other save: it does not first ask for the lock, and wait for an answer that a full device cannot keep.
    await session.pass(2000);
    expect([second.shown.words, place(session), session.sent("save").length]).toEqual(["Saved", 3, 1]);
    await session.pass(5000);
    // The tab that had the lock has it still.
    expect(sender(session)).toBe(first);
    allIsWell(session);
  });

  it("the same in the tab that sends: the other gets the lock, and its own work goes too", async () => {
    const { session, first, second } = await two();
    const device = session.deviceOf(first);
    device.full = true;
    await first.change(moved(3));
    // At once: the other tab has not had to ask for it.
    expect(sender(session)).toBe(second);
    await session.pass(5000);
    expect([first.shown.words, place(session)]).toEqual(["Saved", 3]);
    device.full = false;
    await second.change(moved(4));
    await session.pass(5000);
    expect(second.shown.words).toBe("Changed elsewhere");
    await second.press("mine");
    expect([second.shown.words, place(session)]).toEqual(["Saved", 4]);
    allIsWell(session);
  });

  it("with no lock: a plan that was read before the other tab saved is read again, and does not take the place of what was saved", async () => {
    const session = new Session(annasPlan(), { locks: false });
    const first = await session.open(PLAN);
    session.answers = false;
    const second = await session.open(PLAN);
    const load = session.wire.find((one) => one.asked.what === "load");
    if (load !== undefined) session.arrive(load);
    const read = session.wire.find((one) => one.asked.what === "load");
    await first.change(moved(3));
    await session.pass(1500);
    const save = session.wire.find((one) => one.asked.what === "save");
    if (save !== undefined) session.arrive(save);
    const saved = session.wire.find((one) => one.asked.what === "save");
    if (saved !== undefined) session.answer(saved);
    if (read !== undefined) session.answer(read);
    await session.settle();
    expect([first.shown.words, second.plan, session.wire.map((one) => one.asked.what)]).toEqual(["Saved", null, ["load"]]);
    session.answers = true;
    await session.settle();
    expect([second.shown.words, placeHere(second), place(session), session.deviceOf(first).large.size]).toEqual(["Saved", 3, 3, 0]);
    allIsWell(session);
  });

  it("a press in the tab that does not send is carried out by the one that does", async () => {
    const { session, first, second } = await two();
    session.act(colleague);
    await second.change(moved(3));
    await session.pass(5000);
    expect([first.offers, second.offers]).toEqual([["mine", "theirs"], ["mine", "theirs"]]);
    await second.press("mine");
    await session.pass(5000);
    expect([first.shown.words, second.shown.words, place(session), session.sent("save").length]).toEqual(["Saved", "Saved", 3, 2]);
    allIsWell(session);
  });

  it("what another bridge's tab left on the device, or anything else that stands there, is not taken", async () => {
    const { session, first, second } = await two();
    const key = deviceKey(scopeOf("anna", VENUE.id, PLAN), "bridge", "told");
    for (const text of ["{", "null", "[]", "{\"stopped\":{\"cause\":\"gone\"}}", "{\"paused\":true}"]) session.wrote(first, key, text);
    await session.settle();
    await second.change(moved(3));
    await session.pass(5000);
    expect([first.shown.words, second.shown.words]).toEqual(["Saved", "Saved"]);
    allIsWell(session);
  });

  it("the other version is shown in one tab: the other holds an old room, and is asked to reload before anything of it goes", async () => {
    const { session, first, second } = await two();
    session.act(colleague);
    await first.change(moved(3));
    await session.pass(5000);
    await first.press("theirs");
    await session.pass(5000);
    expect([first.reloads, placeHere(first), placeHere(second)]).toEqual([1, 0, 0]);
    allIsWell(session);
  });

  it("with no lock to be had, one tab still sends, and nothing is stored twice", async () => {
    const { session, first, second } = await two({ locks: false });
    await first.change(moved(3));
    await session.pass(120_000);
    expect([first.shown.words, second.shown.words, revision(session), place(session)]).toEqual(["Saved", "Saved", 2, 3]);
    allIsWell(session);
  });

  it("with no lock, one save goes from both tabs, and one of them is told to wait: the other's may have landed, and its id stays on the device", async () => {
    const { session, first, second } = await two({ locks: false });
    session.answers = false;
    await first.change(moved(3));
    await session.pass(120_000);
    const [other, one] = session.wire.filter((sent) => sent.asked.what === "save");
    if (one === undefined || other === undefined || one.tab === other.tab) throw new Error("The two tabs did not both send it");
    session.arrive(one);
    const landed = session.wire.find((sent) => sent.asked.what === "save" && sent.tab === one.tab);
    if (landed !== undefined) session.lose(landed);
    session.answer(other, { kind: "response", status: 429, isJson: true, json: { error: "Too many.", code: "RATE_LIMITED", details: { retryAfterSeconds: 3 } } });
    await session.settle();
    expect(JSON.parse(session.deviceOf(first).kept.get(deviceKey(scopeOf("anna", VENUE.id, PLAN), "bridge", "base")) ?? "null")).toMatchObject({ unanswered: [{ saveId: one.asked.what === "save" ? one.asked.saveId : "" }] });
    await first.change(moved(4));
    session.answers = true;
    await session.pass(120_000);
    expect([first.shown.words, second.shown.words, place(session), revision(session)]).toEqual(["Saved", "Saved", 4, 3]);
    allIsWell(session);
  });

  it.each(["submitted", "withdrawn"] as const)("with no lock, a tab opened with no connection could not read what was sent, and the other tab went back to it (%s): connected again, it reads the plan it still owes a look", async (status) => {
    const { session, first } = await two({ locks: false });
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await first.change(moved(3));
    await session.pass(5000);
    const late = await session.open(PLAN, { online: false });
    await late.press("show-sent-plan");
    expect(late.shown.detail).toContain("The saved version could not be read. Nothing was changed.");
    session.act({ type: "review", planId: PLAN, status });
    await first.press("show-sent-plan");
    await late.page("online");
    await session.pass(5000);
    expect([first, late].map((tab) => [tab.shown.words, placeHere(tab)])).toEqual(Array.from({ length: 2 }, () => [status === "submitted" ? "View only: sent to the venue" : "Saved", 0]));
    allIsWell(session);
  });

  it("with no lock, one save goes from both tabs, and the notes go before the second hears that it is stored: what the first has gone through stands", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2)))]), { locks: false });
    const [first, second] = [await session.open(PLAN), await session.open(PLAN)];
    session.answers = false;
    await first.change(moved(3));
    await session.pass(120_000);
    const waiting = (tab: Tab) => session.wire.find((sent) => sent.asked.what === "save" && sent.tab === tab);
    for (const tab of [first, second]) {
      const sent = waiting(tab);
      if (sent === undefined) throw new Error(`${tab.name} did not send it`);
      session.arrive(sent);
    }
    session.act({ type: "retention-pass", planId: PLAN });
    for (let sent = waiting(first); sent !== undefined; sent = session.wire.find((one) => one.tab === first)) {
      session.arrive(sent);
      session.answer(session.wire.find((one) => one.tab === first) ?? sent);
      await session.settle();
    }
    await first.reopen();
    for (let sent = session.wire.find((one) => one.tab === first); sent !== undefined; sent = session.wire.find((one) => one.tab === first)) {
      session.arrive(sent);
      session.answer(session.wire.find((one) => one.tab === first) ?? sent);
      await session.settle();
    }
    const record = (): string => session.deviceOf(first).kept.get(deviceKey(scopeOf("anna", VENUE.id, PLAN), "bridge", "base")) ?? "";
    expect([first.shown.words, record().includes("Nut allergy")]).toEqual(["Saved", false]);
    const late = waiting(second);
    if (late === undefined) throw new Error("The second tab has its answer already");
    const stood = record();
    session.answer(late);
    await session.settle();
    expect(record()).toBe(stood);
    session.answers = true;
    await session.settle();
    await session.pass(120_000);
    expect([first.shown.words, second.shown.words, first.offers, second.offers, record().includes("Nut allergy"), revision(session)]).toEqual(["Saved", "Saved", [], [], false, 2]);
    allIsWell(session);
  });

  it.each([["with", true], ["without", false]] as const)("%s the browser's locks, a page that nobody looks at asks the platform nothing, and asks once when they look again", async (_with, locks) => {
    const session = new Session(annasPlan(), { locks });
    const tab = await session.open(PLAN);
    await tab.page("hidden");
    const before = session.log.length;
    await session.pass(600_000);
    expect(session.log.length).toBe(before);
    await tab.page("visible");
    expect(session.log.slice(before).map(({ asked }) => asked.what)).toEqual(["state"]);
    allIsWell(session);
  });

  it("two tabs on two plans never read or write each other's records", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2))), planOf(documentOf(piece(11), piece(12)), { id: OTHER_PLAN, code: "event3" })]));
    const [first, second] = [await session.open(PLAN), await session.open(OTHER_PLAN)];
    const other = scopeOf("anna", VENUE.id, OTHER_PLAN);
    const before = session.deviceOf(second).kept.get(deviceKey(other, "studio", "room"));
    await first.change(moved(3));
    await session.pass(5000);
    expect([first.shown.words, second.shown.words, place(session), place(session, OTHER_PLAN)]).toEqual(["Saved", "Saved", 3, 0]);
    expect(session.deviceOf(second).kept.get(deviceKey(other, "studio", "room"))).toBe(before);
    allIsWell(session);
  });

  it("Restore in one tab, just after a change in the other: the change is seen first, and is not replaced", async () => {
    const { session, first, second } = await two();
    session.act(colleague);
    await first.change(moved(3));
    await session.pass(5000);
    await first.press("theirs");
    await session.pass(5000);
    await second.reopen();
    const sender = first.offers.includes("restore") ? first : second;
    const other = sender === first ? second : first;
    void other.change(moved(6));
    await sender.plan?.choose("restore");
    await session.settle();
    await session.pass(5000);
    expect([placeHere(first), placeHere(second), place(session)]).toEqual([6, 6, 6]);
    allIsWell(session);
  });

  it("row 48: two tabs change the room before either has heard of the other's change: the later one is refused, its page shows the first, and can go on from there", async () => {
    const { session, first, second } = await two();
    const changes = [first.change(moved(3)), second.change(moved(4, 2))];
    expect(await Promise.all(changes)).toEqual([true, false]);
    expect([placeHere(first), placeHere(second), second.wrongOfScreen]).toEqual([3, 3, []]);
    expect(await second.change(moved(4, 2))).toBe(true);
    await session.pass(5000);
    expect([first.shown.words, place(session), standing(session).room.pieces[1]?.positionX]).toEqual(["Saved", 3, 4]);
    allIsWell(session);
  });

  it.each(["visible", "restored"] as const)("a page the browser had put to sleep, %s again, was not told what another tab saved: its room is that one's before it says anything, and its next change undoes nothing", async (as) => {
    const { session, first, second } = await two();
    first.sleeps("given-away");
    await second.change(moved(3));
    await session.pass(5000);
    second.close();
    await first.wakes(as);
    expect([first.wrongOfScreen, first.shown.words]).toEqual([[], "Saved"]);
    expect(await first.change(moved(5, 2))).toBe(true);
    await session.pass(5000);
    expect([first.shown.words, place(session), standing(session).room.pieces[1]?.positionX]).toEqual(["Saved", 3, 5]);
    allIsWell(session);
  });

  it("a replace just before a reload compares first: the records are not the ones judged, so nothing is written and the person is asked again", async () => {
    const { session, first, second } = await two();
    session.act(colleague);
    await first.change(moved(3));
    await session.pass(5000);
    const pressed = first.plan?.choose("theirs");
    void second.change(moved(5));
    await pressed;
    await session.settle();
    expect([first.reloads, placeHere(first), placeHere(second), first.shown.words]).toEqual([0, 5, 5, "Changed elsewhere"]);
    allIsWell(session);
  });
});

describe("a tab that slept while another tab at the device changed the plan", () => {
  // A browser that has put a tab to sleep need not tell it what another tab wrote meanwhile, and on being looked at again a
  // tab is told no more than that it can be seen.
  it.each([["with", true], ["without", false]] as const)("does not say Saved over that change once it is looked at again, %s the browser's locks", async (_with, locks) => {
    const { session, first: slept, second: awake } = await two({ locks });
    await slept.page("hidden");
    slept.sleeps("kept");
    session.answers = false;
    await awake.change(moved(5));
    await slept.wakes("visible");
    expect([awake.shown.words, slept.shown.words]).toEqual(["Saving", "Saving"]);
    session.answers = true;
    await session.pass(65_000);
    expect([awake.shown.words, slept.shown.words]).toEqual(["Saved", "Saved"]);
    allIsWell(session);
  });
});

describe("a page that could not open its plan", () => {
  it("keeps no other tab from saving", async () => {
    const session = new Session(annasPlan());
    (await session.open(PLAN)).close();
    // Signed out and in again: which plan the reference names is still known here, and the copy is not.
    const { kept } = session.deviceAt(0);
    for (const key of [...kept.keys()]) if (!key.startsWith("vv:bridge:1:known/")) kept.delete(key);
    const first = await session.open(PLAN, { online: false });
    await session.pass(60_000);
    expect(first.outcome?.kind).toBe("unreachable");
    const second = await session.open(PLAN);
    await second.change(moved(3));
    await session.pass(600_000);
    expect([reads(second), place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });
});
