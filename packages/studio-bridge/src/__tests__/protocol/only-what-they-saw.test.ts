import { describe, expect, it } from "vitest";
import { deviceKey, scopeOf } from "../../core/records/scope.js";
import type { BridgeRecordV1 } from "../../core/records/types.js";
import { annasPlan, documentOf, moved, piece, PLAN, planOf, worded } from "../../model/protocol/made-up.js";
import { serverWith, VENUE, type Asked } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, place, placeHere, planAt, reads, standing } from "./at-the-page.js";

// ---------------------------------------------------------------------------
// Where a send meets what is not settled at this page yet (contract 4.6, 6.1,
// row 60): words that may have been taken out of the plan, a copy of work from
// when nobody was signed in, notes that this page was not shown, records that
// have gone from the device. The venue gets what they saw and kept, and nothing
// goes by itself once the matter is settled: they press again.
// ---------------------------------------------------------------------------

const ANNA = { kind: "signed-in", personId: "anna" } as const;
const OPEN = { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } as const;
const NAME = "The table of Mary Smith";
const NOTE = "Table 1: nut allergy";
const BUTTON = "Send to The venue";
const CHANGED = "The plan changed. Check it and send again.";
const LONGER = 130_000;
const ONE = documentOf(piece(1), piece(2));
const NOTED = documentOf(piece(1, { notes: NOTE }), piece(2));

const recordOf = (session: Session, tab: Tab): BridgeRecordV1 | null =>
  JSON.parse(session.deviceOf(tab).kept.get(deviceKey(scopeOf("anna", VENUE.id, PLAN), "bridge", "base")) ?? "null") as BridgeRecordV1 | null;
/** How many requests to send have come to the platform, and how often the venue has it. */
const sends = (session: Session): readonly number[] => [session.sent("send").length, planAt(session).sends?.length ?? 0];
const noteHere = (tab: Tab): boolean => tab.plan?.store.read("room")?.includes(NOTE) === true;
/** The button, and what the form says first: why the plan was not sent, or what is under way, or what it asks. */
function says(tab: Tab): readonly (string | null)[] {
  const { button, form } = tab.sending;
  return [button, form === null ? null : form.working ?? form.lines[0] ?? form.title];
}
async function offline(tab: Tab): Promise<void> {
  tab.online = false;
  await tab.page("offline");
}
async function online(session: Session, tab: Tab): Promise<void> {
  tab.online = true;
  await tab.page("online");
  await session.pass(5000);
}
/** No answer comes to it, whether or not it had arrived. */
async function lost(session: Session, what: Asked["what"], arrives: boolean): Promise<void> {
  const one = session.wire.find((sending) => !sending.alone && sending.asked.what === what);
  if (one === undefined) throw new Error(`No ${what} is on its way`);
  if (arrives) session.arrive(one);
  session.lose(one, arrives ? "timeout" : "failed");
  await session.settle();
}
/** They press, and it is with the venue: once, as it stands there. */
async function sendsNow(session: Session, tab: Tab): Promise<void> {
  const [left = 0] = sends(session);
  if (tab.sending.form === null) await tab.opensForm();
  await tab.sendsIt();
  await session.pass(5000);
  expect([sends(session), planAt(session).review, tab.shown.words]).toEqual([[left + 1, 1], "submitted", "View only: sent to the venue"]);
  allIsWell(session);
}

describe("words that may have been taken out of the plan", () => {
  it.each([["words-stay", NAME], ["words-go", "Top table"]] as const)("a press waits for the last changes, and another tab finds that the words are in doubt: it ends with that question, and the plan goes when they have answered (%s) and pressed again", async (answer, label) => {
    const session = new Session(annasPlan({}, { switches: OPEN }));
    const tab = await session.open(PLAN);
    const other = await session.open(PLAN);
    await tab.change(worded(1, { label: NAME }));
    await session.pass(5000);
    await tab.opensForm();
    await offline(tab);
    await tab.change(moved(3, 2));
    await tab.sendsIt();
    expect([tab, other].map((one) => says(one))).toEqual([[null, "Saving your last changes first\u2026"], [null, "Saving your last changes first\u2026"]]);

    session.act({ type: "erasure", planId: PLAN, name: "Mary Smith" });
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: true, label: "Top table" });
    await other.reopen();
    await online(session, tab);
    await session.pass(LONGER);
    for (const one of [tab, other]) {
      expect([one.offers, says(one)]).toEqual([["words-stay", "words-go"], [null, "Not sent. Words may have been removed from this plan for privacy. Say first whether they stay."]]);
      expect(reads(one)).toContain("Do they stay?");
    }
    expect(sends(session)).toEqual([0, 0]);

    await other.press(answer);
    await session.pass(5000);
    // They have answered: the form asks that no more, while the two versions are still to be chosen between.
    expect([other.offers, says(other)]).toEqual([["mine", "theirs"], [null, CHANGED]]);
    await other.press("mine");
    await session.pass(LONGER);
    expect([other.shown.words, other.sending.button, sends(session)]).toEqual(["Saved", BUTTON, [0, 0]]);
    await sendsNow(session, other);
    expect(standing(session).room.pieces.map((one) => one.label ?? null)).toEqual([label, null]);
  });
});

/** A table was moved here with nobody signed in and no connection. The plan is theirs since, they are signed in, and the page names that work. */
async function withNobodysWork(document = ONE): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(serverWith([planOf(document, { owner: null, secret: "a secret of another browser" })], { switches: OPEN }));
  const tab = await session.open(PLAN, { person: null });
  await offline(tab);
  await tab.change(moved(3));
  await session.pass(3000);
  session.act({ type: "claim", planId: PLAN, by: "anna" });
  tab.online = true;
  await session.signIn(0, ANNA);
  await session.pass(3000);
  expect([tab.shown.words, tab.offers, says(tab)]).toEqual(["Saved", ["bring-along"], [BUTTON, null]]);
  return { session, tab };
}

describe("a copy of work from when nobody was signed in", () => {
  it.each([["mine", 3], ["theirs", 0]] as const)("opened, and nothing pressed yet: it is not sent from the page that shows it, nor from another tab with the form open. After \"%s\" the plan can go", async (press, at) => {
    const { session, tab } = await withNobodysWork();
    const other = await session.open(PLAN);
    await other.opensForm();
    await tab.press("bring-along");
    await session.pass(5000);
    expect([placeHere(tab), tab.offers, says(tab)]).toEqual([3, ["mine", "theirs"], [null, null]]);
    await tab.opensForm();
    expect(tab.sending.form).toBeNull();
    // It does not say that sending is closed: it is not.
    expect([says(other), other.sending.form?.sendWords]).toEqual([[null, CHANGED], null]);
    await session.pass(LONGER);
    expect([sends(session), place(session)]).toEqual([[0, 0], 0]);

    await tab.press(press);
    await session.pass(LONGER);
    expect([tab.shown.words, tab.sending.button, sends(session)]).toEqual(["Saved", BUTTON, [0, 0]]);
    await sendsNow(session, tab);
    expect(place(session)).toBe(at);
  });

  it.each([["a device with room", false], ["a device that is full", true]] as const)("kept, and then sent with no answer, on %s: the record has both, and the page that is opened again says that the venue has it and names that work no more", async (_where, full) => {
    const { session, tab } = await withNobodysWork();
    await tab.press("bring-along");
    await tab.press("mine");
    await session.pass(5000);
    const given = recordOf(session, tab)?.fromNobody;
    expect(given).toMatchObject({ rest: null, later: false });
    await tab.opensForm();
    session.deviceOf(tab).full = full;
    session.answers = false;
    await tab.sendsIt();
    await lost(session, "send", true);
    expect([says(tab), tab.asksBeforeLeaving, sends(session)]).toEqual([[null, "No answer yet. The plan may have gone. Checking again."], true, [1, 1]]);
    // A full device keeps what it had: the key is this tab's alone, and the page asks before it is left.
    expect([recordOf(session, tab)?.fromNobody, recordOf(session, tab)?.sending?.revision ?? null]).toEqual([given, full ? null : 2]);
    session.answers = true;
    await tab.reopen();
    await session.pass(LONGER);
    expect([tab.shown.words, tab.shown.deviceOnly, sends(session)]).toEqual(["View only: sent to the venue", [], [1, 1]]);
    expect([recordOf(session, tab)?.fromNobody, recordOf(session, tab)?.sending]).toEqual([given, null]);
    allIsWell(session);
  });

  it.each([["had arrived", true], ["had not", false]] as const)("opened with no connection while a send is noted that nobody answered, and that %s: its key stays beside the copy, and once the plan is read the page says what became of it", async (_what, arrived) => {
    const { session, tab } = await withNobodysWork();
    await tab.opensForm();
    session.answers = false;
    await tab.sendsIt();
    await lost(session, "send", arrived);
    session.answers = true;
    tab.close();
    tab.online = false;
    tab.start();
    await session.settle();
    const key = recordOf(session, tab)?.sending?.key;
    expect(key).toBeDefined();
    await tab.press("bring-along");
    await session.pass(5000);
    expect([placeHere(tab), recordOf(session, tab)?.sending?.key, recordOf(session, tab)?.personDecides]).toEqual([3, key, "opened"]);

    await online(session, tab);
    await session.pass(LONGER);
    if (arrived) expect([reads(tab), tab.offers]).toEqual(["Not saved: kept on this device | This plan was sent to the venue, so it cannot be changed now. This work was made here with nobody signed in.", ["withdraw-and-keep", "show-sent-plan", "keep-as-new-plan"]]);
    else expect([says(tab), tab.offers]).toEqual([[null, "This plan is not with The venue. A send at 12:00 was not finished."], ["mine", "theirs"]]);
    expect([placeHere(tab), place(session), recordOf(session, tab)?.sending, sends(session)]).toEqual([3, 0, null, arrived ? [1, 1] : [0, 0]]);
    allIsWell(session);
  });
});

describe("notes that this page was not shown", () => {
  it("the plan has become theirs while they had it open by its link: within a minute the page says that there are notes, and it is sent from no tab before that tab has shown them", async () => {
    const session = new Session(serverWith([planOf(NOTED, { owner: null, secret: "a secret of another browser" })], { switches: OPEN }));
    const tabs = [await session.open(PLAN), await session.open(PLAN)];
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await session.pass(61_000);
    for (const tab of tabs) {
      await tab.opensForm();
      expect([reads(tab), noteHere(tab), tab.sending]).toEqual(["Saved | This plan has notes that can be shown to you now. Reload to show them.", false, { button: null, form: null, answer: null }]);
    }
    const [first, second] = tabs as [Tab, Tab];
    await first.press("reload");
    await session.pass(5000);
    expect([noteHere(first), says(first), second.offers, says(second)]).toEqual([true, [BUTTON, null], ["reload"], [null, null]]);
    await sendsNow(session, first);
  });

  it("the plan has none: there is a button within the minute, in both tabs, and nothing has to be loaded again", async () => {
    const session = new Session(serverWith([planOf(ONE, { owner: null, secret: "a secret of another browser" })], { switches: OPEN }));
    const tabs = [await session.open(PLAN), await session.open(PLAN)];
    expect(tabs.map((tab) => tab.sending.button)).toEqual([null, null]);
    session.act({ type: "claim", planId: PLAN, by: "anna" });
    await session.pass(61_000);
    expect(tabs.map((tab) => [reads(tab), tab.offers, tab.sending.button])).toEqual([["Saved", [], BUTTON], ["Saved", [], BUTTON]]);
    await sendsNow(session, tabs[0] as Tab);
  });

  it("work that was made without them is kept over a colleague's version, with the form open in another tab: a press there comes to nothing, and it goes once the notes have been shown", async () => {
    const { session, tab } = await withNobodysWork(NOTED);
    await tab.press("bring-along");
    await tab.press("mine");
    await session.pass(5000);
    expect([noteHere(tab), tab.offers, says(tab)]).toEqual([false, ["restore", "reload"], [null, null]]);
    // Their next change meets a colleague's, and theirs is set aside: it was made without the notes.
    await offline(tab);
    await tab.change(moved(5));
    session.act({ type: "colleague-saves", planId: PLAN, document: moved(9, 2)(NOTED) });
    await online(session, tab);
    await tab.press("theirs");
    await session.pass(5000);
    const other = await session.open(PLAN);
    await other.opensForm();
    expect(says(other)[0]).toBe(BUTTON);
    await tab.press("restore");
    session.answers = false;
    await tab.press("mine");
    await other.sendsIt();
    expect(says(other)).toEqual([null, CHANGED]);
    session.answers = true;
    for (const one of [...session.wire]) {
      session.arrive(one);
      session.answer(one);
    }
    await session.pass(LONGER);
    expect([place(session), sends(session), tab.offers.includes("reload"), other.offers.includes("reload"), tab.sending.button, other.sending.button]).toEqual([5, [0, 0], true, true, null, null]);
    await tab.press("reload");
    await session.pass(5000);
    expect(noteHere(tab)).toBe(true);
    await sendsNow(session, tab);
    expect([place(session), standing(session).room.pieces[0]?.notes]).toEqual([5, NOTE]);
  });
});

describe("pieces that this page cannot show", () => {
  it.each([["in the tab that sends", 0], ["in the other tab", 1]] as const)("another tab has read since that there is one, and the plan is otherwise the same: pressed %s it does not go, and after a reload it does", async (_where, at) => {
    const session = new Session(annasPlan({}, { switches: OPEN }));
    const tabs = [await session.open(PLAN), await session.open(PLAN)];
    const tab = tabs[at] as Tab;
    const record = recordOf(session, tab);
    if (record === null || record.base === null) throw new Error("The device has no copy of the plan");
    await tab.opensForm();
    session.deviceOf(tab).kept.set(deviceKey(scopeOf("anna", VENUE.id, PLAN), "bridge", "base"), JSON.stringify({ ...record, base: { ...record.base, heldIds: [piece(2).id], heldToken: "one that cannot be shown" } }));
    await tab.sendsIt();
    await session.pass(5000);
    expect([says(tab), sends(session)]).toEqual([[null, CHANGED], [0, 0]]);
    await tab.press("reload");
    await session.pass(5000);
    await sendsNow(session, tab);
  });
});

describe("the records on this device are gone", () => {
  it.each([["had arrived", true], ["had not", false]] as const)("while a send is asked for again, and that %s: nothing more leaves here, and nobody says that it went or that it did not", async (_what, arrived) => {
    const session = new Session(annasPlan({}, { switches: OPEN }));
    const tab = await session.open(PLAN);
    await tab.opensForm();
    session.answers = false;
    await tab.sendsIt();
    await lost(session, "send", arrived);
    await session.clear(0);
    session.answers = true;
    await session.pass(LONGER);
    expect([says(tab), sends(session)]).toEqual([[null, "It is not known whether this plan has gone. Reload to see."], arrived ? [1, 1] : [0, 0]]);
    await tab.reopen();
    await session.pass(5000);
    expect([tab.shown.words, tab.sending.button, sends(session)]).toEqual(arrived ? ["View only: sent to the venue", null, [1, 1]] : ["Saved", BUTTON, [0, 0]]);
    allIsWell(session);
  });

  it("while their last changes are saved first: the plan is not sent, and the page says so", async () => {
    const session = new Session(annasPlan({}, { switches: OPEN }));
    const tab = await session.open(PLAN);
    await tab.opensForm();
    session.answers = false;
    await tab.change(moved(3));
    await tab.sendsIt();
    await session.clear(0);
    session.answers = true;
    await session.pass(LONGER);
    expect([says(tab), sends(session)]).toEqual([[null, "Not sent. Your last changes were not saved in time."], [0, 0]]);
    expect(planAt(session).review).toBe("draft");
  });
});
