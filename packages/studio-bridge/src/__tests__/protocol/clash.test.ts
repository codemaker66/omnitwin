import { describe, expect, it } from "vitest";
import { deviceKey, scopeOf } from "../../core/records/scope.js";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import type { PlanSaveRequest } from "@omnitwin/types/plan-save";
import { NOTICE_WORDS } from "../../core/protocol/words.js";
import { annasPlan, documentOf, moved, piece, PLAN, planOf } from "../../model/protocol/made-up.js";
import { serverWith, VENUE } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, place, placeHere, planAt, reads, revision, standing } from "./at-the-page.js";

// Two people have changed one plan. What the older planner's clash taught is held here, a lesson to a group: a
// refused save chooses nothing, nothing of the person's is replaced on one press, each version set aside is named,
// "Saved" speaks of what the platform holds, a "Keep mine" that failed has chosen nothing, and the device's record
// names the version the choice is asked from.

const colleague = { type: "colleague-adds", planId: PLAN, piece: piece(9) } as const;
const another = { type: "colleague-adds", planId: PLAN, piece: piece(8) } as const;
const recordOf = (session: Session, tab: Tab): BridgeRecordV1 => JSON.parse(session.deviceOf(tab).kept.get(deviceKey(scopeOf("anna", VENUE.id, PLAN), "bridge", "base")) ?? "null") as BridgeRecordV1;
const saves = (session: Session): readonly PlanSaveRequest[] => session.sent("save").flatMap((asked) => (asked.what === "save" ? [asked.body as PlanSaveRequest] : []));

/** A piece is moved here to 3 while a colleague puts one in, and the save has been refused. */
async function clash(staff: readonly string[] = []): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(annasPlan({}, { staff }));
  const tab = await session.open(PLAN);
  session.act(colleague);
  await tab.change(moved(3));
  await session.pass(5000);
  expect(tab.shown.words).toBe("Changed elsewhere");
  return { session, tab };
}

describe("the very same change, which a colleague saved first", () => {
  // The id of a save is worked out from the plan, its version and the document, so the platform holds this save already.
  it("is no clash: the page says Saved, the plan has it once, and the next change follows from there", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(3)(documentOf(piece(1), piece(2))) });
    await tab.change(moved(3));
    await session.pass(5000);
    expect([tab.shown.words, tab.offers, placeHere(tab), revision(session)]).toEqual(["Saved", [], 3, 2]);
    await tab.change(moved(4));
    await session.pass(5000);
    expect([tab.shown.words, place(session), revision(session)]).toEqual(["Saved", 4, 3]);
    allIsWell(session);
  });

  it("and what the colleague changed after it is a clash like any other", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(3)(documentOf(piece(1), piece(2))) });
    session.act(colleague);
    await tab.change(moved(3));
    await session.pass(5000);
    await tab.change(moved(4));
    await session.pass(5000);
    expect([tab.shown.words, tab.offers, placeHere(tab), revision(session)]).toEqual(["Changed elsewhere", ["mine", "theirs"], 4, 3]);
    allIsWell(session);
  });
});

describe("a refused save chooses nothing", () => {
  it("the work stays on screen and on the device, nothing more is sent, and both ways are on offer", async () => {
    const { session, tab } = await clash();
    const before = saves(session).length;
    await tab.change(moved(4));
    await session.pass(600_000);
    expect(saves(session)).toHaveLength(before);
    expect([placeHere(tab), revision(session), tab.offers]).toEqual([4, 2, ["mine", "theirs"]]);
    expect(reads(tab)).toMatch(/^Changed elsewhere \| This plan was changed today at \d{2}:\d{2}\. Your changes are only on this device until you choose\. The other version stays in “Earlier versions”, without its notes\.$/u);
    allIsWell(session);
  });

  it("closed and opened again, it is asked again, and nothing has been chosen meanwhile", async () => {
    const { session, tab } = await clash();
    const before = saves(session).length;
    await tab.reopen();
    await session.pass(600_000);
    expect([tab.shown.words, tab.offers, placeHere(tab), saves(session).length]).toEqual(["Changed elsewhere", ["mine", "theirs"], 3, before]);
    allIsWell(session);
  });

  it("who changed it is said to a reader the platform tells, and never guessed for another", async () => {
    const { tab, session } = await clash(["anna"]);
    // The made-up colleague has no name on the platform.
    expect(tab.shown.detail).toMatch(/^This plan was changed today at /u);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(7) });
    session.server = { ...session.server, names: { ...session.server.names, colleague: "Cara" } };
    await tab.press("mine");
    await session.pass(5000);
    expect(tab.shown.detail).toMatch(/^Cara changed this plan today at \d{2}:\d{2}\./u);
  });

  it("what is asked stands apart from the rest for as long as it is asked, and names whose version the other is: on the button too, where the name is short", async () => {
    const { session, tab } = await clash(["anna"]);
    const label = (): string | undefined => tab.shown.actions.find(({ id }) => id === "theirs")?.label;
    expect([tab.shown.asks?.lines.at(-1), label()]).toEqual(["The other version stays in “Earlier versions”, without its notes.", "Show the other version"]);
    session.server = { ...session.server, names: { ...session.server.names, colleague: "Cara" } };
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(7) });
    await tab.press("mine");
    await session.pass(5000);
    expect(tab.shown.asks?.words).toMatch(/^Cara changed this plan today at \d{2}:\d{2}\.$/u);
    expect([tab.shown.asks?.lines, label()]).toEqual([
      ["2 versions have been saved since the one you changed.", "Your changes are only on this device until you choose.", "Cara’s version stays in “Earlier versions”, without its notes."], "Show Cara’s version",
    ]);
    session.server = { ...session.server, names: { ...session.server.names, colleague: "Alexandra Montgomery-Fairweather" } };
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(8) });
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.asks?.words.startsWith("Alexandra Montgomery-Fairweather changed this plan today at "), label()]).toEqual([true, "Show the other version"]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, tab.shown.asks]).toEqual(["Saved", null]);
    allIsWell(session);
  });

  it("somebody at work on two devices is told that it was they, and not their own name as if it were a colleague's", async () => {
    for (const staff of [[], ["anna"]]) {
      const session = new Session(annasPlan({}, { staff }));
      const tab = await session.open(PLAN), other = await session.open(PLAN, { device: 1 });
      await other.change(moved(5));
      await session.pass(5000);
      await tab.change(moved(3));
      await session.pass(5000);
      expect(reads(tab)).toMatch(/^Changed elsewhere \| You changed this plan today at \d{2}:\d{2}\. Your changes are only on this device until you choose\. The other version stays in “Earlier versions”, without its notes\.$/u);
      allIsWell(session);
    }
  });
});

describe("nothing of the person's is replaced on one press", () => {
  it("show the other version: theirs is set aside and read back first, then the other opens, and it is Saved", async () => {
    const { session, tab } = await clash();
    await tab.press("theirs");
    expect([tab.reloads, placeHere(tab), tab.plan?.store.read("room")?.includes(piece(9).id)]).toEqual([1, 0, true]);
    expect(reads(tab)).toMatch(/^Saved \| Your version from \d{2}:\d{2} is kept on this device until 23 January\.$/u);
    allIsWell(session);
  });

  it("the device would not take it: nothing is replaced, and it says so", async () => {
    const { session, tab } = await clash();
    session.deviceOf(tab).refusesAside = true;
    await tab.press("theirs");
    expect([tab.reloads, placeHere(tab), tab.offers]).toEqual([0, 3, ["mine", "theirs"]]);
    expect(tab.shown.detail).toContain("Your version could not be kept on this device, so nothing was replaced.");
    expect(tab.shown.words).toBe("Changed elsewhere");
    session.meant = session.meant.map((one) => ({ ...one, mayBeAside: false }));
    allIsWell(session);
  });

  it("the saved version could not be read: the press has done nothing, says so, and what was on offer is on offer again", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.change(moved(3));
    await tab.reopen();
    expect(tab.offers).toEqual(["open-saved-version"]);
    session.answers = false;
    await tab.press("open-saved-version");
    const [load] = session.wire;
    if (load !== undefined) session.lose(load);
    await session.settle();
    // The lost request may arrive there yet, and nobody waits for it.
    expect([tab.reloads, reads(tab), session.wire.filter((one) => !one.alone)]).toEqual([0, `Saving | ${NOTICE_WORDS.savedVersionUnread}`, []]);
    session.answers = true;
    await session.pass(5000);
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("a change made while it is being set aside stops the press: the change is there still, and the person is asked again", async () => {
    const { session, tab } = await clash();
    const pressed = tab.plan?.choose("theirs");
    // The larger store has not answered yet.
    void tab.change(moved(5));
    await pressed;
    await session.settle();
    expect([tab.reloads, placeHere(tab), tab.offers]).toEqual([0, 5, ["mine", "theirs"]]);
    expect(tab.shown.detail).toContain("Something was changed here meanwhile, so nothing was replaced.");
    allIsWell(session);
  });

  it("ten versions are kept already: the eleventh is not taken, none of the ten goes, and nothing is replaced", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    for (let time = 1; time <= 11; time += 1) {
      session.act({ type: "colleague-adds", planId: PLAN, piece: piece(20 + time) });
      await tab.change(moved(time));
      await session.pass(5000);
      await tab.press("theirs");
      if (time <= 10) await session.pass(1000);
    }
    expect(recordOf(session, tab).setAside).toHaveLength(10);
    expect(tab.shown.words).toBe("Changed elsewhere");
    expect(tab.shown.detail).toContain("Ten versions are kept on this device already. Your version could not be kept on this device, so nothing was replaced.");
    expect(placeHere(tab)).toBe(11);
  });

  it("between two devices day after day: only the newest last save is kept here, and the ten places stay free for work that is nowhere else", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    for (let time = 1; time <= 11; time += 1) {
      await tab.change(moved(time));
      await session.pass(5000);
      session.act({ type: "colleague-adds", planId: PLAN, piece: piece(20 + time) });
      await tab.reopen();
      await session.settle();
    }
    expect(recordOf(session, tab).setAside.map(({ why }) => why)).toEqual(["own-last-save"]);
    expect(session.deviceOf(tab).large.size).toBe(1);
    session.act(colleague);
    await tab.change(moved(12));
    await session.pass(5000);
    await tab.press("theirs");
    await session.pass(1000);
    expect([tab.shown.words, placeHere(tab)]).toEqual(["Saved", 11]);
    expect(recordOf(session, tab).setAside.map(({ why }) => why)).toEqual(["own-last-save", "mine"]);
    await tab.press("restore");
    await session.pass(5000);
    expect(placeHere(tab)).toBe(12);
  });

  it("their last save is spoken of and given back until they have saved from here again and come back: then it is old news, and kept until its day", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.change(moved(1));
    await session.pass(5000);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(21) });
    await tab.reopen();
    await session.settle();
    const told = (): readonly unknown[] => [tab.shown.detail?.includes("Your last saved version, set aside at") === true, tab.offers.includes("restore")];
    expect(told()).toEqual([true, true]);
    await tab.reopen();
    await session.settle();
    // Nothing was saved from here since: it is what they made last.
    expect(told()).toEqual([true, true]);
    await tab.change(moved(2));
    await session.pass(5000);
    // A line that they may be about to press does not go while they look at it.
    expect([tab.shown.words, ...told()]).toEqual(["Saved", true, true]);
    await tab.reopen();
    await session.settle();
    expect([tab.shown.words, tab.shown.detail, tab.offers]).toEqual(["Saved", null, []]);
    expect([recordOf(session, tab).setAside.map(({ why }) => why), session.deviceOf(tab).large.size]).toEqual([["own-last-save"], 1]);
    // The next one takes its place, and is news.
    session.act(colleague);
    await tab.reopen();
    await session.settle();
    expect([...told(), recordOf(session, tab).setAside.length, placeHere(tab)]).toEqual([true, true, 1, 2]);
    await tab.press("restore");
    await session.pass(5000);
    expect(placeHere(tab)).toBe(2);
    allIsWell(session);
  });

  it("work of their own set aside before is spoken of again, where a last save beside it is old news", async () => {
    const { session, tab } = await clash();
    await tab.press("theirs");
    await session.pass(5000);
    await tab.change(moved(4));
    await session.pass(5000);
    session.act(another);
    await tab.reopen();
    await session.settle();
    expect(recordOf(session, tab).setAside.map(({ why }) => why)).toEqual(["mine", "own-last-save"]);
    await tab.change(moved(5));
    await session.pass(5000);
    await tab.reopen();
    await session.settle();
    expect([tab.shown.detail?.startsWith("Your version from"), tab.shown.actions.map(({ label }) => label)]).toEqual([true, ["Restore your version"]]);
    await tab.press("restore");
    await session.pass(5000);
    // Their work from before the colleague's, and not the save that is old news.
    expect(placeHere(tab)).toBe(3);
    allIsWell(session);
  });

  it("mine, then the other version back, then that one kept: what stood here in between is in the plan's own history", async () => {
    const { session, tab } = await clash();
    await tab.press("mine");
    await session.pass(5000);
    await tab.press("restore");
    await session.pass(5000);
    expect([tab.shown.words, placeHere(tab), tab.offers]).toEqual(["Changed elsewhere", 0, ["mine", "theirs"]]);
    session.act(another);
    await session.pass(61_000);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), revision(session)]).toEqual(["Saved", 0, 5]);
    expect(planAt(session).versions.at(-3)?.document.room.pieces.map((one) => one.positionX)).toEqual([3, 0]);
    allIsWell(session);
  });

  it("restore: it comes back with nothing sent, and the person is asked as before", async () => {
    const { session, tab } = await clash();
    await tab.press("theirs");
    expect(tab.shown.actions).toEqual([{ id: "restore", label: "Restore your version" }]);
    const before = saves(session).length;
    await tab.press("restore");
    expect([tab.shown.words, tab.offers, placeHere(tab)]).toEqual(["Changed elsewhere", ["mine", "theirs"], 3]);
    await session.pass(60_000);
    expect([saves(session).length, revision(session)]).toEqual([before, 2]);
    allIsWell(session);
  });
});

describe("what is brought back takes the place of nothing that nobody has saved", () => {
  it("their own last save, set aside as a colleague's came in: it stays on screen when it is brought back, and the person is asked", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    await tab.change(moved(3));
    await session.pass(5000);
    session.act(colleague);
    await tab.reopen();
    expect([placeHere(tab), tab.offers]).toEqual([3, ["restore"]]);
    await tab.press("restore");
    await session.pass(61_000);
    expect([tab.shown.words, tab.offers, tab.plan?.store.read("room")?.includes(piece(9).id), revision(session)]).toEqual(["Changed elsewhere", ["mine", "theirs"], false, 3]);
    allIsWell(session);
  });

  it("a change made just after Restore is pressed stays: the press has done nothing, and says so", async () => {
    const { session, tab } = await clash();
    await tab.press("theirs");
    await session.pass(5000);
    const pressed = tab.plan?.choose("restore");
    void tab.change(moved(6));
    await pressed;
    await session.settle();
    expect([tab.reloads, placeHere(tab)]).toEqual([1, 6]);
    expect(tab.shown.detail).toContain(NOTICE_WORDS.notRestored);
    await session.pass(5000);
    expect([reads(tab).startsWith("Saved"), place(session), tab.offers]).toEqual([true, 6, ["restore"]]);
    allIsWell(session);
  });
});

describe("a version set aside is named, and so is the one that comes back", () => {
  it("keep mine: the other version is kept, and is what the button brings back", async () => {
    const { session, tab } = await clash();
    await tab.press("mine");
    await session.pass(5000);
    expect(reads(tab)).toMatch(/^Saved \| The other version, set aside at \d{2}:\d{2}, is kept on this device until 23 January\.$/u);
    expect(tab.shown.actions).toEqual([{ id: "restore", label: "Restore the other version" }]);
    expect([place(session), revision(session)]).toEqual([3, 3]);
    allIsWell(session);
  });

  it("two set aside: the line and the button speak of the same one, the last", async () => {
    const { session, tab } = await clash();
    await tab.press("mine");
    await session.pass(5000);
    session.act(another);
    await tab.change(moved(6));
    await session.pass(5000);
    await tab.press("theirs");
    expect(tab.shown.detail).toMatch(/Your version from \d{2}:\d{2} is kept/u);
    expect(tab.shown.actions).toEqual([{ id: "restore", label: "Restore your version" }]);
    await tab.press("restore");
    expect(placeHere(tab)).toBe(6);
    allIsWell(session);
  });
});

describe("Saved speaks of what the platform holds, and of nothing that lies elsewhere", () => {
  it("work that the device holds and the platform does not is never Saved, whatever was pressed", async () => {
    const { session, tab } = await clash();
    session.answers = false;
    await tab.press("mine");
    expect(tab.shown.words).toBe("Saving");
    for (const sending of session.wire) session.lose(sending);
    await session.pass(30_000);
    expect(tab.shown.words).toBe("Offline: kept on this device");
    expect(tab.statuses.map((status) => status.words).slice(1)).not.toContain("Saved");
    allIsWell(session);
  });

  it("the line about the version set aside stands beside Saved, and not beside unsent work", async () => {
    const { session, tab } = await clash();
    await tab.press("mine");
    await session.pass(5000);
    session.answers = false;
    await tab.change(moved(7));
    expect([tab.shown.words, tab.shown.detail]).toEqual(["Saving", null]);
    expect(recordOf(session, tab).setAside).toHaveLength(1);
  });
});

describe("a Keep mine that failed has chosen nothing", () => {
  it("refused, because somebody saved again: nothing of either is saved over, and the person is asked about the newest", async () => {
    const { session, tab } = await clash();
    session.act(another);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, tab.offers, revision(session)]).toEqual(["Changed elsewhere", ["mine", "theirs"], 3]);
    expect(saves(session).at(-1)?.expectedRevision).toBe(2);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), revision(session)]).toEqual(["Saved", 3, 4]);
    allIsWell(session);
  });

  it.each([1000, 120_000])("unanswered, and the page closed: opened again the choice is asked first, and nothing is sent before it (%i ms later)", async (later) => {
    const { session, tab } = await clash();
    session.answers = false;
    await tab.press("mine");
    await session.settle();
    expect(session.wire).toHaveLength(1);
    session.wire = [];
    session.answers = true;
    const before = session.log.length;
    await tab.reopen();
    await session.pass(later);
    expect(session.log.slice(before).filter((one) => one.asked.what === "save")).toEqual([]);
    expect([tab.shown.words, tab.offers, placeHere(tab)]).toEqual(["Changed elsewhere", ["mine", "theirs"], 3]);
    // The version they are asked about is the one on screen here, so one press is enough.
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), revision(session)]).toEqual(["Saved", 3, 3]);
    allIsWell(session);
  });

  it("told to wait: it goes again as it was, and this device holds its id all the while", async () => {
    const { session, tab } = await clash();
    session.answers = false;
    await tab.press("mine");
    const [sending] = session.wire;
    if (sending !== undefined) session.answer(sending, { kind: "response", status: 429, isJson: true, json: { error: "Too many.", code: "RATE_LIMITED", details: { retryAfterSeconds: 3 } } });
    await session.settle();
    expect(reads(tab)).toBe("Saving is paused for a moment. Kept on this device.");
    expect(recordOf(session, tab).unanswered.map((one) => one.chosen)).toEqual([true]);
    session.answers = true;
    await session.pass(3000);
    expect([tab.shown.words, place(session), revision(session)]).toEqual(["Saved", 3, 3]);
    allIsWell(session);
  });

  it("unanswered, and it had landed: that is known at the next opening, and nothing is asked", async () => {
    const { session, tab } = await clash();
    session.answers = false;
    await tab.press("mine");
    const [sending] = session.wire;
    if (sending === undefined) throw new Error("Nothing was sent");
    session.arrive(sending);
    session.answers = true;
    await tab.reopen();
    expect([tab.shown.words, place(session), recordOf(session, tab).choice]).toEqual(["Saved", 3, null]);
    allIsWell(session);
  });

  it("the other version could not be kept here: nothing is sent until they press again, knowing it", async () => {
    const { session, tab } = await clash();
    session.deviceOf(tab).refusesAside = true;
    await tab.press("mine");
    await session.pass(10_000);
    expect([revision(session), tab.shown.words]).toEqual([2, "Changed elsewhere"]);
    expect(tab.shown.detail).toContain("The other version could not be kept on this device. Press Keep mine again to go on without it.");
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, tab.offers, place(session)]).toEqual(["Saved", [], 3]);
  });

  it("pressed twice, it is one press", async () => {
    const { session, tab } = await clash();
    const before = saves(session).length;
    await Promise.all([tab.press("mine"), tab.plan?.choose("mine"), tab.plan?.choose("theirs")]);
    await session.settle();
    await session.pass(5000);
    expect([saves(session).length - before, revision(session), tab.reloads, tab.shown.words]).toEqual([1, 3, 0, "Saved"]);
    allIsWell(session);
  });
});

describe("somebody saves again while the choice stands", () => {
  it("the line names the newest change and says that there is more than one, and Keep mine goes over what it names", async () => {
    const { session, tab } = await clash(["anna"]);
    const first = tab.shown.detail;
    await session.pass(120_000);
    session.act(another);
    await session.pass(61_000);
    expect(recordOf(session, tab).choice?.revision).toBe(3);
    expect(tab.shown.detail).not.toBe(first);
    expect(tab.shown.detail).toMatch(/^This plan was changed today at \d{2}:02\. 2 versions have been saved since the one you changed\. Your changes are only on this device until you choose\. The other version stays in “Earlier versions”, without its notes\.$/u);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), revision(session)]).toEqual(["Saved", 3, 4]);
    allIsWell(session);
  });

  it("each further change changes the line, also within one minute", async () => {
    const { session, tab } = await clash();
    const lines = [tab.shown.detail];
    for (const count of [7, 8]) {
      session.act({ type: "colleague-adds", planId: PLAN, piece: piece(count) });
      await tab.page("visible");
      lines.push(tab.shown.detail);
    }
    expect([recordOf(session, tab).choice?.revision, new Set(lines).size]).toEqual([4, 3]);
    allIsWell(session);
  });

  it("the first change could not be kept here and they were told: to press again is about that one, and not about the next", async () => {
    const { session, tab } = await clash();
    session.deviceOf(tab).refusesAside = true;
    await tab.press("mine");
    session.act(another);
    await session.pass(61_000);
    expect(tab.shown.detail).not.toContain("Press Keep mine again");
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, revision(session)]).toEqual(["Changed elsewhere", 3]);
    expect(tab.shown.detail).toContain("The other version could not be kept on this device. Press Keep mine again to go on without it.");
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), revision(session)]).toEqual(["Saved", 3, 4]);
  });

  it("Keep mine went with no answer and never arrived, and somebody saved again: opened again it asks about the newest by itself, and one press is enough", async () => {
    const { session, tab } = await clash();
    session.answers = false;
    await tab.press("mine");
    expect(session.wire.map(({ asked }) => asked.what)).toEqual(["save"]);
    session.wire = [];
    session.act(another);
    session.answers = true;
    await tab.reopen();
    await session.pass(1000);
    expect([tab.shown.words, tab.offers, recordOf(session, tab).choice?.revision, revision(session)]).toEqual(["Changed elsewhere", ["mine", "theirs"], 3, 3]);
    expect(tab.shown.detail).toContain("2 versions have been saved since the one you changed.");
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), revision(session)]).toEqual(["Saved", 3, 4]);
    // The one in the middle asked what had become of the first: it named the same version, and could only be refused.
    expect(saves(session).map((save) => save.expectedRevision)).toEqual([1, 2, 3]);
    allIsWell(session);
  });

  it("the older planner writes over that version in place, under the same number: the line does not go on naming the time of the change before", async () => {
    const session = new Session(annasPlan({ format: 1 }));
    const tab = await session.open(PLAN);
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: true });
    await tab.change(moved(3));
    await session.pass(5000);
    expect(tab.shown.detail).toMatch(/^This plan was changed today at \d{2}:\d{2}\. Your changes/u);
    const { choice } = recordOf(session, tab);
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: false });
    // Whether the plan can be changed is another now, so it is read again.
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(61_000);
    session.act({ type: "review", planId: PLAN, status: "withdrawn" });
    await session.pass(61_000);
    expect([recordOf(session, tab).choice?.revision, recordOf(session, tab).choice?.digest === choice?.digest]).toEqual([choice?.revision, false]);
    expect(reads(tab)).toMatch(/^Changed elsewhere \| This plan was changed elsewhere\. Your changes/u);
    allIsWell(session);
  });

  it("the older planner wrote over the version in place, and another tab has opened that: this one has it too, and offers it no longer", async () => {
    const session = new Session(annasPlan({ format: 1 }));
    const [tab, other] = [await session.open(PLAN), await session.open(PLAN)];
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: false });
    for (const status of ["submitted", "withdrawn"] as const) {
      session.act({ type: "review", planId: PLAN, status });
      await session.pass(61_000);
    }
    expect([tab.shown.detail, tab.offers, other.offers]).toEqual(["A newer version is ready. Reload to open it.", ["reload"], ["reload"]]);
    // Coming back to the page is no answer to it: nobody has opened anything.
    session.answers = false;
    await tab.page("visible");
    expect(tab.offers).toEqual(["reload"]);
    session.answers = true;
    await other.press("reload");
    await session.pass(10_000);
    expect([reads(tab), tab.offers, placeHere(tab)]).toEqual(["Saved", [], placeHere(other)]);
    allIsWell(session);
  });

  it("Keep mine went with no answer and had been stored, and somebody saved after it: nothing is asked, and the newer version is on offer", async () => {
    const { session, tab } = await clash();
    session.answers = false;
    await tab.press("mine");
    const [sending] = session.wire;
    if (sending === undefined) throw new Error("Nothing was sent");
    session.arrive(sending);
    session.wire = [];
    session.act(another);
    session.answers = true;
    await tab.reopen();
    await session.pass(1000);
    expect([tab.shown.words, tab.offers, recordOf(session, tab).choice, place(session), revision(session)]).toEqual(["Saved", ["restore", "reload"], null, 3, 4]);
    allIsWell(session);
  });

  it("closed meanwhile: opened again it names the newest one, and one press is enough", async () => {
    const { session, tab } = await clash();
    await session.pass(120_000);
    session.act(another);
    await tab.reopen();
    expect(tab.shown.detail).toMatch(/This plan was changed today at \d{2}:02\. 2 versions have been saved since the one you changed\./u);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), revision(session)]).toEqual(["Saved", 3, 4]);
    allIsWell(session);
  });
});

describe("the device's record names the version the choice is asked from", () => {
  it("the revision and digest that were shown, and they are what Keep mine goes against, even when a newer one is there", async () => {
    const { session, tab } = await clash();
    const { choice, base } = recordOf(session, tab);
    expect([choice?.revision, base?.revision]).toEqual([2, 1]);
    const shown = choice?.digest;
    session.act(another);
    await tab.press("mine");
    await session.pass(5000);
    expect([saves(session).at(-1)?.expectedRevision, saves(session).at(-1)?.baseDigest]).toEqual([2, shown]);
    // Refused, it is now asked about the third.
    expect(recordOf(session, tab).choice?.revision).toBe(3);
  });

  it("saved, the choice is over and the record says so", async () => {
    const { session, tab } = await clash();
    await tab.press("mine");
    await session.pass(5000);
    expect([recordOf(session, tab).choice, recordOf(session, tab).base?.revision]).toEqual([null, 3]);
    expect(standing(session).room.pieces.map((one) => one.id)).toEqual([piece(1).id, piece(2).id]);
  });
});

describe("mine, over a version that has a held piece this page was never told of", () => {
  it("asks for a reload, for the store takes nothing more from this page", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
    const tab = await session.open(PLAN, { person: null });
    session.answers = false;
    await tab.change(moved(3));
    session.act({ type: "colleague-saves", planId: PLAN, document: documentOf(piece(1), piece(2, { notes: "By the door" })) });
    session.answers = true;
    await session.pass(65_000);
    await tab.press("mine");
    await session.pass(10_000);
    expect([tab.plan?.held.ids(), tab.shown.words, tab.offers.includes("reload")]).toEqual([[], "Saved", true]);
  });
});
