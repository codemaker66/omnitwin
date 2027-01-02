import { describe, expect, it } from "vitest";
import { planDocumentDigest } from "@omnitwin/types/plan-document";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { canHoldAName } from "../../core/protocol/people.js";
import { knowingWhoIsThere } from "../../core/protocol/judge.js";
import { erasedFrom, removalFromAside, removalFromCopy } from "../../core/protocol/removals.js";
import { baseOfNewPlan, newRecord } from "../../core/protocol/loaded.js";
import type { BridgeRecordV1, ComposeResult, PlanBase } from "../../core/records/types.js";
import { added, annasPlan, documentOf, moved, piece, PLAN, planOf, without, worded } from "../../model/protocol/made-up.js";
import { currentOf, serverWith } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { ABOUT } from "../records/a-page.js";
import { allIsWell, place, planAt, reads, revision, standing } from "./at-the-page.js";

// Words taken out of a plan for privacy stay out (contract 4.6; T8), and no other word goes with them. The generated
// sequences over the same rule are in sessions.test.ts.

const pass = { type: "retention-pass", planId: PLAN } as const;
const erasure = (name: string) => ({ type: "erasure", planId: PLAN, name }) as const;
const colleague = { type: "colleague-adds", planId: PLAN, piece: piece(9) } as const;
const another = { type: "colleague-adds", planId: PLAN, piece: piece(8) } as const;
type Words = Partial<Record<"notes" | "label" | "centerpiece" | "chairStyle", string>>;
const wordsOf = (document: PlanSentDocumentV1): readonly Words[] => document.room.pieces.map(({ notes, label, centerpiece, chairStyle }) => ({
  ...(notes === undefined || notes === "" ? {} : { notes }), ...(label === undefined ? {} : { label }), ...(centerpiece === undefined || centerpiece === null ? {} : { centerpiece }), ...(chairStyle === undefined || chairStyle === null ? {} : { chairStyle }),
}));
const wordsHere = (tab: Tab): readonly Words[] => wordsOf(JSON.parse(tab.plan?.store.read("room") ?? "null") as PlanSentDocumentV1);

async function open(document: PlanSentDocumentV1, format: 1 | 2 = 2): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(serverWith([planOf(document, { format })]));
  return { session, tab: await session.open(PLAN) };
}
/** What a person does once the page has said that words were removed. */
async function reloads(session: Session, tab: Tab): Promise<void> {
  expect(tab.offers).toContain("reload");
  await tab.press("reload");
  await session.pass(10_000);
}

describe("words removed while a plan is open", () => {
  it.each([1, 2] as const)("row 67, a plan of format %i: with nothing unsent the words go at the next opening, and one line says so", async (format) => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table", label: "Top table" }), piece(2)), format);
    session.act(pass);
    await session.pass(60_000);
    expect(reads(tab)).toBe("Saved | Words were removed from this plan for privacy. Reload to open it without them.");
    await reloads(session, tab);
    expect(reads(tab)).toBe("Saved | Words were removed from 1 piece for privacy.");
    expect(wordsHere(tab)).toEqual([{ label: "Top table" }, {}]);
    expect(session.sent("save")).toEqual([]);
    allIsWell(session);
  });

  it.each([null, "The table of John Brown"])(
    "a name typed over %s, in a save that was stored and that a full device kept no note of, and erased since: it does not go back to the plan unasked",
    async (stood) => {
      const { session, tab } = await open(documentOf(piece(1, stood === null ? {} : { label: stood }), piece(2)));
      // One save is noted, and never arrives.
      session.answers = false;
      await tab.change(moved(3));
      await session.pass(1500);
      for (const save of session.wire) session.lose(save, "failed");
      tab.online = false;
      await tab.page("offline");
      await tab.change(worded(1, { label: "The table of Mary Smith" }));
      await session.pass(1500);
      session.answers = true;
      session.deviceOf(tab).full = true;
      tab.online = true;
      await tab.reopen();
      session.answers = false;
      await session.pass(1500);
      for (const save of session.wire) session.arrive(save);
      expect(revision(session)).toBe(2);
      if (stood !== null) session.act(erasure(stood.slice("The table of ".length)));
      session.act(erasure("Mary Smith"));
      session.deviceOf(tab).full = false;
      session.answers = true;
      await tab.reopen();
      await session.pass(61_000);
      expect(tab.offers).toEqual(["words-stay", "words-go"]);
      expect([wordsHere(tab)[0]?.label, wordsOf(standing(session))[0]?.label]).toEqual(["The table of Mary Smith", "The table of Erased"]);
      await tab.press("words-go");
      await session.pass(5000);
      if (tab.offers.includes("mine")) await tab.press("mine");
      await session.pass(5000);
      expect([tab.shown.words, wordsHere(tab)[0]?.label, wordsOf(standing(session))[0]?.label]).toEqual(["Saved", "The table of Erased", "The table of Erased"]);
      allIsWell(session);
    },
  );

  it("a name typed where another one was erased is their own writing: it stays when somebody else's name goes, and is saved", async () => {
    const { session, tab } = await open(documentOf(piece(1, { label: "The table of Mary Smith" }), piece(2, { label: "John Brown" })));
    session.act(erasure("Mary Smith"));
    await session.pass(61_000);
    await reloads(session, tab);
    tab.online = false;
    await tab.page("offline");
    await tab.change(worded(1, { label: "The table of Ann Brown" }));
    await session.pass(1500);
    session.act(erasure("John Brown"));
    tab.online = true;
    await tab.reopen();
    await session.pass(61_000);
    expect([wordsHere(tab), wordsOf(standing(session))]).toEqual([[{ label: "The table of Ann Brown" }, { label: "Erased" }], [{ label: "The table of Ann Brown" }, { label: "Erased" }]]);
    allIsWell(session);
  });

  it("row 68: with unsent work the words go first, and then the work is sent", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2)));
    session.act(pass);
    await tab.change(moved(3));
    await session.pass(5000);
    expect(reads(tab)).toBe("Not saved: kept on this device | Words were removed from this plan for privacy. Reload to remove them here. Your changes stay.");
    await session.pass(120_000);
    expect([place(session), session.sent("save").length]).toEqual([0, 1]);
    await reloads(session, tab);
    expect([reads(tab), place(session), wordsOf(standing(session))]).toEqual(["Saved | Words were removed from 1 piece for privacy.", 3, [{}, {}]]);
    allIsWell(session);
  });

  it("the notes are taken out just after the plan was read, and a name just before: both go, and the name is not sent back", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table", label: "Mary Smith" }), piece(2)));
    session.act(erasure("Mary Smith"));
    session.answers = false;
    await tab.reopen();
    for (const act of [() => { session.act(pass); }, () => undefined]) {
      const [asked] = session.wire;
      if (asked !== undefined) session.arrive(asked);
      act();
      const [answered] = session.wire;
      if (answered !== undefined) session.answer(answered);
      await session.settle();
    }
    session.answers = true;
    await session.settle();
    await session.pass(10_000);
    expect([tab.shown.words, wordsHere(tab), session.sent("save")]).toEqual(["Saved", [{ label: "Erased" }, {}], []]);
    allIsWell(session);
  });

  it("the browser freezes the page while it asks when the notes went: it asks again, and the plan opens", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2)));
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    const [save] = session.wire;
    if (save !== undefined) session.lose(save, "failed");
    session.act(pass);
    session.act(colleague);
    await tab.reopen();
    const [load] = session.wire;
    if (load !== undefined) session.arrive(load);
    const [read] = session.wire;
    if (read !== undefined) session.answer(read);
    await session.settle();
    const [asksAfter] = session.wire;
    if (asksAfter !== undefined) session.answer(asksAfter, { kind: "response", status: 502, isJson: false, json: null });
    await session.settle();
    expect([tab.plan, session.wire.map((one) => one.asked.what)]).toEqual([null, ["state"]]);
    session.answers = true;
    await tab.page("restored");
    expect([tab.shown.words, wordsHere(tab)]).toEqual(["Changed elsewhere", [{}, {}]]);
    allIsWell(session);
  });

  it("row 92: a colleague saves after the pass and the revision moves: the note still goes before Keep mine is sent", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Mary Smith, wheelchair" }), piece(2)), 1);
    await tab.change(moved(3));
    session.act(pass);
    session.act(colleague);
    await session.pass(5000);
    await reloads(session, tab);
    expect([tab.shown.words, wordsHere(tab)]).toEqual(["Changed elsewhere", [{}, {}]]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), JSON.stringify(session.server).includes("Mary Smith")]).toEqual(["Saved", 3, false]);
    allIsWell(session);
  });

  it("row 92, when the note had only gone up in a save that landed and was never answered", async () => {
    const { session, tab } = await open(documentOf(piece(1), piece(2)));
    session.answers = false;
    await tab.change(worded(1, { notes: "Mary Smith, wheelchair" }));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) session.arrive(sending);
    await tab.change(moved(3));
    session.act(pass);
    session.act(colleague);
    session.answers = true;
    await tab.reopen();
    await session.pass(5000);
    expect([tab.shown.words, wordsHere(tab)]).toEqual(["Changed elsewhere", [{}, {}]]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), JSON.stringify(standing(session)).includes("Mary Smith")]).toEqual(["Saved", 3, false]);
    allIsWell(session);
  });

  it("the pass runs while the person is being asked: the note goes before Keep mine is sent", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Mary Smith, wheelchair" }), piece(2)));
    session.act(colleague);
    await tab.change(moved(3));
    await session.pass(5000);
    expect(tab.offers).toEqual(["mine", "theirs"]);
    session.act(pass);
    await session.pass(60_000);
    await reloads(session, tab);
    expect([tab.offers, wordsHere(tab)]).toEqual([["mine", "theirs"], [{}, {}]]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), JSON.stringify(session.server).includes("Mary Smith")]).toEqual(["Saved", 3, false]);
    allIsWell(session);
  });

  it("the pass ran and then a colleague saved, with nothing unsent here: the note goes, theirs is brought in, and nothing is asked", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Mary Smith, wheelchair" }), piece(2)));
    session.act(pass);
    session.act(colleague);
    await tab.reopen();
    expect([reads(tab), wordsHere(tab)]).toEqual(["Saved | The newer saved version is open.", [{}, {}, {}]]);
    allIsWell(session);
  });

  it("a note the person has written anew since, which still says what went: they are asked whether it stays, and it is not sent before that", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2)));
    await tab.change(worded(1, { notes: "Nut allergy, two guests" }));
    session.act(pass);
    await session.pass(5000);
    await reloads(session, tab);
    expect([tab.shown.detail, tab.offers]).toEqual([expect.stringContaining("Words on 1 piece may have been removed from this plan for privacy: “Nut allergy, two guests”. Do they stay?"), ["words-stay", "words-go"]]);
    expect(wordsOf(standing(session))).toEqual([{}, {}]);
    await tab.press("words-stay");
    await session.pass(5000);
    expect([tab.shown.words, wordsOf(standing(session))]).toEqual(["Saved", [{ notes: "Nut allergy, two guests" }, {}]]);
  });

  it.each(["words-stay", "words-go"] as const)("a piece was copied before the page heard of it: both are asked about, once, and one press answers for both (%s)", async (answer) => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2)));
    const said = { notes: "Nut allergy, two guests" };
    await tab.change((now) => added(7, said)(worded(1, said)(now)));
    session.act(pass);
    await session.pass(5000);
    await reloads(session, tab);
    expect([tab.offers, standing(session).room.pieces.length, wordsOf(standing(session))]).toEqual([["words-stay", "words-go"], 2, [{}, {}]]);
    expect(tab.shown.detail).toContain("Words on 2 pieces may have been removed from this plan for privacy: “Nut allergy, two guests”. Do they stay?");
    await tab.press(answer);
    await session.pass(5000);
    const now = answer === "words-stay" ? [said, {}, said] : [{}, {}, {}];
    expect([tab.shown.words, tab.offers, wordsHere(tab), wordsOf(standing(session))]).toEqual(["Saved", [], now, now]);
    if (answer === "words-go") allIsWell(session);
  });

  it.each([["is removed", without(1)], ["says something else by now", worded(1, { notes: "By the door" })]] as const)("the piece the words were copied from %s: the copy is asked about, and is not sent before that", async (_what, change) => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2)));
    await tab.change((now) => change(added(7, { notes: "Nut allergy at this table" })(now)));
    session.act(pass);
    await session.pass(5000);
    await reloads(session, tab);
    // The very note that went, on another piece: it goes for certain.
    expect([tab.shown.words, JSON.stringify(wordsHere(tab)).includes("Nut allergy"), JSON.stringify(standing(session)).includes("Nut allergy")]).toEqual(["Saved", false, false]);
    allIsWell(session);
  });

  it.each(["after the page had asked", "together with the notes"] as const)("a name is erased for certain out of words that are in doubt, %s: this device's record of the doubt does not keep it", async (when) => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2, { label: "Mary Smith" })));
    await tab.change(worded(1, { notes: "Nut allergy, Mary Smith" }));
    session.act(pass);
    if (when === "after the page had asked") {
      await session.pass(5000);
      await reloads(session, tab);
      expect(tab.offers).toEqual(["words-stay", "words-go"]);
    }
    session.act(erasure("Mary Smith"));
    await session.pass(61_000);
    await tab.reopen();
    await session.pass(5000);
    expect([tab.offers, wordsHere(tab)[0]]).toEqual([["words-stay", "words-go"], { notes: "Nut allergy, Erased" }]);
    expect([...session.deviceOf(tab).kept.values()].join(" ")).not.toContain("Mary Smith");
    allIsWell(session);
  });

  it("words are taken out once more before they have answered: they are asked still, and nothing is sent before that", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2)));
    await tab.change(worded(1, { notes: "Nut allergy, two guests" }));
    session.act(pass);
    await session.pass(5000);
    await reloads(session, tab);
    expect(tab.offers).toEqual(["words-stay", "words-go"]);
    session.act(pass);
    await tab.reopen();
    await session.pass(5000);
    expect([tab.offers, wordsOf(standing(session))]).toEqual([["words-stay", "words-go"], [{}, {}]]);
    await tab.press("words-go");
    await session.pass(5000);
    expect([tab.shown.words, wordsHere(tab), wordsOf(standing(session))]).toEqual(["Saved", [{}, {}], [{}, {}]]);
    allIsWell(session);
  });

  it.each(["words-stay", "words-go"] as const)("with no lock, and open in two tabs: one of them answers %s and is closed, and the other asks no more, saves it, and can send", async (answer) => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2)), { format: 2 })], { switches: { saveRoute: "open", adoption: "open", newPlans: "open", sendRoute: "open" } }), { locks: false });
    const [first, second] = [await session.open(PLAN), await session.open(PLAN)];
    session.act(pass);
    await first.change(worded(1, { notes: "Nut allergy, two guests" }));
    await session.pass(5000);
    await reloads(session, first);
    expect([first.offers, second.offers]).toEqual([["words-stay", "words-go"], ["words-stay", "words-go"]]);
    session.answers = false;
    await first.press(answer);
    first.close();
    session.wire = session.wire.filter((sent) => sent.tab !== first);
    session.answers = true;
    await session.settle();
    await session.pass(120_000);
    expect([second.offers, second.shown.words, second.sending.button]).toEqual([[], "Saved", "Send to The venue"]);
    expect([wordsHere(second), wordsOf(standing(session))]).toEqual(Array<unknown>(2).fill([answer === "words-stay" ? { notes: "Nut allergy, two guests" } : {}, {}]));
    allIsWell(session);
  });

  it("a note that went up in a save nobody can speak for: they are asked whether it stays before they choose between the versions", async () => {
    const { session, tab } = await open(documentOf(piece(1), piece(2)));
    session.answers = false;
    await tab.change(worded(1, { notes: "Mary Smith, wheelchair" }));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) session.arrive(sending);
    for (const act of [{ type: "purge-save-records", planId: PLAN } as const, colleague, pass]) session.act(act);
    session.answers = true;
    await tab.reopen();
    expect([tab.offers, JSON.stringify(session.server).includes("Mary Smith")]).toEqual([["words-stay", "words-go"], false]);
    await tab.press("words-go");
    await session.pass(5000);
    expect(tab.offers).toEqual(["mine", "theirs"]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, JSON.stringify(session.server).includes("Mary Smith")]).toEqual(["Saved", false]);
    allIsWell(session);
  });

  it("the same doubt in a version set aside, and words are taken out once more: brought back, it is asked about still", async () => {
    const { session, tab } = await open(documentOf(piece(1), piece(2)));
    session.answers = false;
    await tab.change(worded(1, { notes: "Mary Smith, wheelchair" }));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) session.arrive(sending);
    for (const act of [{ type: "purge-save-records", planId: PLAN } as const, colleague]) session.act(act);
    session.answers = true;
    await tab.reopen();
    expect(tab.offers).toEqual(["mine", "theirs"]);
    await tab.press("theirs");
    await session.pass(5000);
    for (let round = 0; round < 2; round += 1) {
      session.act(pass);
      await tab.reopen();
      await session.pass(5000);
    }
    expect(tab.offers).toEqual(["restore"]);
    await tab.press("restore");
    await session.pass(5000);
    expect([tab.offers, JSON.stringify(session.server).includes("Mary Smith")]).toEqual([["words-stay", "words-go"], false]);
    await tab.press("words-go");
    await session.pass(5000);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, JSON.stringify(session.server).includes("Mary Smith")]).toEqual(["Saved", false]);
    allIsWell(session);
  });

  it.each(["nothing is changed", "a table is moved"] as const)("a name goes from a save that landed and was never answered: sent again it is answered as it was sent, and the name still goes, when %s meanwhile", async (meanwhile) => {
    const { session, tab } = await open(documentOf(piece(1), piece(2)));
    session.answers = false;
    await tab.change(worded(1, { label: "Mary Smith" }));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) session.arrive(sending);
    const [landed] = session.wire;
    if (landed !== undefined) session.lose(landed);
    await session.settle();
    session.act(erasure("Mary Smith"));
    session.answers = true;
    await session.pass(5000);
    expect([tab.shown.words, session.sent("save").length]).toEqual(["Saved", 2]);
    if (meanwhile === "a table is moved") await tab.change(moved(3));
    await session.pass(65_000);
    expect(JSON.stringify(session.server)).not.toContain("Mary Smith");
    expect(tab.shown.detail).toContain("Words were removed from this plan for privacy.");
    await reloads(session, tab);
    expect([tab.shown.words, wordsHere(tab)]).toEqual(["Saved", [{ label: "Erased" }, {}]]);
    allIsWell(session);
  });

  it("a save is answered with another version than was sent: nothing is taken for saved, and the plan is read", async () => {
    const { session, tab } = await open(documentOf(piece(1), piece(2)));
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(1500);
    const [sending] = session.wire;
    if (sending !== undefined) session.arrive(sending);
    const [stored] = session.wire;
    const data = { revision: 2, currentRevision: 2, digest: planDocumentDigest(documentOf(piece(9))), savedAt: session.now(), replayed: false };
    if (stored !== undefined) session.answer(stored, { kind: "response", status: 200, isJson: true, json: { data } });
    await session.settle();
    expect([tab.shown.words, session.wire.map((one) => one.asked.what)]).toEqual(["Saving", ["load"]]);
    session.answers = true;
    await session.settle();
    expect([tab.shown.words, place(session)]).toEqual(["Saved", 3]);
    allIsWell(session);
  });

  it("Keep mine, over a colleague's version that never had the note, and the notes went after they were asked: the note this copy still has does not go up with it", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2)));
    session.act({ type: "colleague-saves", planId: PLAN, document: documentOf(piece(1), piece(2), piece(9)) });
    await tab.change(moved(3));
    await session.pass(5000);
    expect(tab.offers).toEqual(["mine", "theirs"]);
    // Opened again with no connection, so that the press is what reads the version it is about. That one is word for word what it was.
    tab.online = false;
    await tab.reopen();
    session.act(pass);
    session.deviceOf(tab).refusesAside = true;
    tab.online = true;
    await tab.press("theirs");
    session.deviceOf(tab).refusesAside = false;
    expect([tab.shown.words, tab.offers.includes("mine")]).toEqual(["Changed elsewhere", true]);
    await tab.press("mine");
    await session.pass(10_000);
    expect([revision(session), wordsOf(standing(session)), tab.shown.detail]).toEqual([2, [{}, {}, {}], expect.stringContaining("Words were removed from this plan for privacy.")]);
    await reloads(session, tab);
    await tab.press("mine");
    await session.pass(10_000);
    expect([tab.shown.words, place(session), wordsOf(standing(session))]).toEqual(["Saved", 3, [{}, {}]]);
    allIsWell(session);
  });

  it("Keep mine, over a version that was read after the words went: it does not bring them back", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2)));
    session.act(colleague);
    await tab.change(moved(3));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(61_000);
    // Opened for changes again, with its notes taken out, before this page has asked.
    session.act({ type: "review", planId: PLAN, status: "withdrawn" });
    session.act(pass);
    session.deviceOf(tab).refusesAside = true;
    await tab.press("show-sent-plan");
    await session.pass(5000);
    session.deviceOf(tab).refusesAside = false;
    expect([tab.offers.includes("mine"), tab.shown.words]).toEqual([true, "Changed elsewhere"]);
    await tab.press("mine");
    await session.pass(10_000);
    expect([tab.shown.words, tab.shown.detail, tab.offers]).toEqual([
      "Changed elsewhere", expect.stringMatching(/^This plan was changed today at \d{2}:00\. Your changes are kept on this device\. Words were removed from this plan for privacy\. Reload to remove them here, and then choose\.$/u), ["theirs", "reload"],
    ]);
    expect([revision(session), wordsOf(standing(session))]).toEqual([2, [{}, {}, {}]]);
    await reloads(session, tab);
    await tab.press("mine");
    await session.pass(10_000);
    expect([tab.shown.words, place(session), wordsOf(standing(session))]).toEqual(["Saved", 3, [{}, {}]]);
    allIsWell(session);
  });

  it.each([
    ["it was not sent", "draft", "Not saved: kept in this tab | "],
    ["the plan was sent to the venue", "submitted", "Changed elsewhere | This plan was sent to the venue, so it cannot be changed now. Your changes since then are kept in this tab. "],
  ] as const)("words removed, and this work is in this tab only, %s: the page does not say that a reload sends it", async (_which, status, before) => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2)));
    session.deviceOf(tab).full = true;
    session.act(pass);
    if (status === "submitted") session.act({ type: "review", planId: PLAN, status });
    await tab.change(moved(3));
    await session.pass(65_000);
    expect(reads(tab)).toBe(`${before}Words were removed from this plan for privacy, and this tab still has them. Nothing more is saved from here, and a reload loses your changes.`);
    expect([revision(session), tab.offers.includes("reload"), tab.reloads]).toEqual([1, true, 0]);
    allIsWell(session);
  });

  it("the plan is with the venue and a name was erased from it: a new plan is made only once the name has left this copy", async () => {
    const { session, tab } = await open(documentOf(piece(1, { label: "Mary Smith" }), piece(2)));
    session.answers = false;
    await tab.change(moved(3));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    session.act(erasure("Mary Smith"));
    session.answers = true;
    await session.pass(65_000);
    expect([reads(tab), tab.offers]).toEqual([
      "Changed elsewhere | This plan was sent to the venue, so it cannot be changed now. Your changes since then are kept on this device. Words were removed from this plan for privacy. Reload to open it without them.",
      ["withdraw-and-keep", "show-sent-plan", "reload"],
    ]);
    await reloads(session, tab);
    expect([wordsHere(tab), tab.offers]).toEqual([[{ label: "Erased" }, {}], ["withdraw-and-keep", "show-sent-plan", "keep-as-new-plan"]]);
    await tab.press("keep-as-new-plan");
    const [target] = tab.went;
    const next = await session.open(target?.kind === "plan" ? target.ref : "");
    await session.pass(5000);
    expect([next.shown.words, wordsHere(next)]).toEqual(["Saved", [{ label: "Erased" }, {}]]);
    allIsWell(session);
  });

  it.each(["words-stay", "words-go"] as const)("the plan is with the venue and words are in doubt: they are asked about before a new plan is made, and the answer is %s", async (answer) => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2)));
    session.answers = false;
    await tab.change(worded(1, { notes: "Nut allergy, two guests" }));
    await tab.change(moved(3));
    session.act(pass);
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    session.answers = true;
    await session.pass(65_000);
    await reloads(session, tab);
    expect([reads(tab), tab.offers]).toEqual([
      "Changed elsewhere | Restored changes on this device. This plan was sent to the venue, so it cannot be changed now. Your changes since then are kept on this device. Words on 1 piece may have been removed from this plan for privacy: “Nut allergy, two guests”. Do they stay?",
      ["withdraw-and-keep", "show-sent-plan", "words-stay", "words-go"],
    ]);
    await tab.press(answer);
    await session.pass(5000);
    expect([tab.shown.words, tab.offers]).toEqual(["Changed elsewhere", ["withdraw-and-keep", "show-sent-plan", "keep-as-new-plan"]]);
    await tab.press("keep-as-new-plan");
    const [target] = tab.went;
    const next = await session.open(target?.kind === "plan" ? target.ref : "");
    await session.pass(5000);
    expect([next.shown.words, wordsHere(next)]).toEqual(["Saved", [answer === "words-stay" ? { notes: "Nut allergy, two guests" } : {}, {}]]);
    expect(wordsOf(standing(session))).toEqual([{}, {}]);
    allIsWell(session);
  });

  it("words were taken out just before a press read the plan, and the press came to nothing: they leave this copy before a new plan is made", async () => {
    const { session, tab } = await open(documentOf(piece(1, { label: "The table of Mary Smith" }), piece(2)));
    session.answers = false;
    await tab.change(moved(3));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    session.answers = true;
    await session.pass(61_000);
    expect(tab.offers).toEqual(["withdraw-and-keep", "show-sent-plan", "keep-as-new-plan"]);
    session.act(erasure("Mary Smith"));
    session.deviceOf(tab).refusesAside = true;
    await tab.press("show-sent-plan");
    await session.pass(5000);
    expect([reads(tab), tab.offers]).toEqual([
      "Changed elsewhere | Your version could not be kept on this device, so nothing was replaced. This plan was sent to the venue, so it cannot be changed now. Your changes since then are kept on this device. Words were removed from this plan for privacy. Reload to open it without them.",
      ["withdraw-and-keep", "show-sent-plan", "reload"],
    ]);
    await reloads(session, tab);
    expect([tab.offers, wordsHere(tab)]).toEqual([["withdraw-and-keep", "show-sent-plan", "keep-as-new-plan"], [{ label: "The table of Erased" }, {}]]);
    allIsWell(session);
  });

  it("the plan is no longer theirs and words are in doubt: the answer is about the words alone, and saves nothing over the other version", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2)));
    session.act(colleague);
    await tab.change(worded(1, { notes: "Nut allergy, two guests" }));
    session.act(pass);
    await session.pass(5000);
    await reloads(session, tab);
    expect(tab.offers).toEqual(["words-stay", "words-go"]);
    session.act({ type: "claim", planId: PLAN, by: "ben" });
    await tab.reopen();
    await session.pass(5000);
    expect([reads(tab), tab.offers]).toEqual([
      "Not saved: kept on this device | You can no longer change this plan. Words on 1 piece may have been removed from this plan for privacy: “Nut allergy, two guests”. Do they stay?", ["words-stay", "words-go"],
    ]);
    const sent = session.sent("save").length;
    await tab.press("words-stay");
    await session.pass(5000);
    expect([reads(tab), tab.offers, session.sent("save").length]).toEqual(["Not saved: kept on this device | You can no longer change this plan.", ["keep-as-new-plan"], sent]);
    allIsWell(session);
  });

  it("a choice stands, words are in doubt, and the plan is sent to the venue: the answer about the words is not taken for Keep mine", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2)));
    session.act(colleague);
    await tab.change(worded(1, { notes: "Nut allergy, two guests" }));
    session.act(pass);
    await session.pass(5000);
    await reloads(session, tab);
    expect(tab.offers).toEqual(["words-stay", "words-go"]);
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(61_000);
    expect(tab.offers).toEqual(["withdraw-and-keep", "show-sent-plan", "words-stay", "words-go"]);
    session.deviceOf(tab).refusesAside = true;
    await tab.press("words-stay");
    await session.pass(5000);
    expect([reads(tab), tab.offers]).toEqual([
      "Changed elsewhere | Restored changes on this device. This plan was sent to the venue, so it cannot be changed now. Your changes since then are kept on this device.", ["withdraw-and-keep", "show-sent-plan", "keep-as-new-plan"],
    ]);
    allIsWell(session);
  });

  it("a copy that cannot be sent as it is: an erased name goes from it all the same, and does not come back with the piece that was missing", async () => {
    const plan = documentOf(piece(1, { label: "Mary Smith" }), piece(2));
    const session = new Session(serverWith([planOf(plan, { owner: null })]));
    const tab = await session.open(PLAN, { person: null });
    await tab.change(worded(2, { notes: "By the door" }));
    await session.pass(5000);
    await tab.change((document) => ({ ...document, room: { ...document.room, pieces: document.room.pieces.slice(0, 1) } }));
    await session.pass(5000);
    expect(reads(tab)).toBe("Not saved | A piece with a note that cannot be shown here was removed. Put it back to save.");
    session.act(erasure("Mary Smith"));
    await session.pass(61_000);
    await reloads(session, tab);
    expect([tab.shown.detail, wordsHere(tab)]).toEqual([expect.stringContaining("A piece with a note that cannot be shown here was removed."), [{ label: "Erased" }]]);
    await tab.change((document) => ({ ...document, room: { ...document.room, pieces: [...document.room.pieces, piece(2)] } }));
    await session.pass(5000);
    expect([tab.shown.words, JSON.stringify(currentOf(planAt(session)).document).includes("Mary Smith")]).toEqual(["Saved", false]);
    allIsWell(session);
  });

  it.each(["with nothing between", "a change saved since", "the page opened again since", "a name erased since"] as const)("a note written by somebody who opened the plan by its link, %s: it goes from this device with the others, and is not stored again", async (since) => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
    const tab = await session.open(PLAN, { person: null });
    await tab.change(worded(2, { notes: "Nut allergy at this table" }));
    await session.pass(5000);
    if (since === "a change saved since") await tab.change(moved(3));
    if (since === "the page opened again since") await tab.reopen();
    if (since === "a name erased since") {
      session.act(erasure("Mary Smith"));
      await session.pass(61_000);
      await reloads(session, tab);
    }
    await session.pass(10_000);
    expect([tab.shown.words, wordsHere(tab)[1], standing(session).room.pieces[1]?.notes]).toEqual(["Saved", { notes: "Nut allergy at this table" }, "Nut allergy at this table"]);
    session.act(pass);
    await session.pass(61_000);
    await reloads(session, tab);
    expect([reads(tab), wordsHere(tab)]).toEqual(["Saved | Words were removed from 1 piece for privacy. Not in an account: kept until Sunday 12:00.", [{}, {}]]);
    await tab.change(moved(7));
    await session.pass(5000);
    expect([tab.shown.words, place(session), wordsOf(standing(session))]).toEqual(["Saved", 7, [{}, {}]]);
    allIsWell(session);
  });

  // Known, and not mended here: the contract settles in S8 how this person goes on changing a note they have sent (4.6).
  it("the same person changes that note afterwards, or takes it back: the platform keeps the first, and the page still says Saved", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
    const tab = await session.open(PLAN, { person: null });
    await tab.change(worded(2, { notes: "Nut allergy at this table" }));
    await session.pass(5000);
    for (const notes of ["Nut and egg allergy at this table", ""]) {
      await tab.change(worded(2, { notes }));
      await session.pass(5000);
      expect([reads(tab), standing(session).room.pieces[1]?.notes]).toEqual(["Saved | Not in an account: kept until Sunday 12:00.", "Nut allergy at this table"]);
    }
    await tab.change(moved(3));
    await session.pass(5000);
    expect([reads(tab), place(session), standing(session).room.pieces[1]?.notes]).toEqual(["Saved | Not in an account: kept until Sunday 12:00.", 3, "Nut allergy at this table"]);
  });

  it("the same note, sent with no answer before a name was erased: the page that opens next learns that it is stored, and knows it when the notes go", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
    const tab = await session.open(PLAN, { person: null });
    session.answers = false;
    await tab.change(worded(2, { notes: "Nut allergy at this table" }));
    await session.pass(1500);
    for (const sent of session.wire) session.arrive(sent);
    for (const sent of session.wire) session.lose(sent);
    session.act(erasure("Mary Smith"));
    session.answers = true;
    await tab.reopen();
    await session.pass(10_000);
    expect([reads(tab), wordsHere(tab)]).toEqual(["Saved | Not in an account: kept until Sunday 12:00.", [{}, { notes: "Nut allergy at this table" }]]);
    session.act(pass);
    await session.pass(61_000);
    await reloads(session, tab);
    expect([reads(tab), wordsHere(tab)]).toEqual(["Saved | Words were removed from 1 piece for privacy. Not in an account: kept until Sunday 12:00.", [{}, {}]]);
    allIsWell(session);
  });

  it("the same note, sent with no answer before a colleague saved: it goes from their last saved version too, which was set aside", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null })]));
    const tab = await session.open(PLAN, { person: null });
    session.answers = false;
    await tab.change(worded(2, { notes: "Nut allergy at this table" }));
    await session.pass(5000);
    for (const sent of session.wire) session.arrive(sent);
    for (const sent of session.wire) session.lose(sent);
    session.act(colleague);
    session.answers = true;
    await session.pass(65_000);
    expect(reads(tab)).toBe("Saved | Not in an account: kept until Sunday 12:00. A newer version is ready. Reload to open it.");
    session.act(pass);
    await session.pass(61_000);
    await reloads(session, tab);
    expect([tab.offers, wordsHere(tab)]).toEqual([["restore"], [{}, {}, {}]]);
    await tab.press("restore");
    await session.pass(10_000);
    expect([tab.shown.words, wordsHere(tab)]).toEqual(["Changed elsewhere", [{}, {}]]);
    await tab.press("mine");
    await session.pass(10_000);
    await tab.change(moved(7));
    await session.pass(5000);
    expect([tab.shown.words, place(session), wordsOf(standing(session))]).toEqual(["Saved", 7, [{}, {}]]);
    allIsWell(session);
  });

  it("row 98: a colleague changed one of ten centrepieces and the pass ran: nothing but the notes goes, and nothing is asked", async () => {
    const ten = documentOf(...Array.from({ length: 10 }, (_, count) => piece(count + 1, { centerpiece: "Low flowers", ...(count === 0 ? { notes: "By the door" } : {}) })));
    const { session, tab } = await open(ten);
    await tab.change(moved(3));
    session.act({ type: "colleague-saves", planId: PLAN, document: worded(4, { centerpiece: "Candles" })(ten) });
    session.act(pass);
    await session.pass(5000);
    await reloads(session, tab);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, wordsOf(standing(session))]).toEqual(["Saved", Array.from({ length: 10 }, () => ({ centerpiece: "Low flowers" }))]);
    allIsWell(session);
  });

  it("row 98, with every one of the ten changed and a name erased: asked once whether the words stay, and not sent before that", async () => {
    const ten = documentOf(...Array.from({ length: 10 }, (_, count) => piece(count + 1, { centerpiece: "Low flowers", ...(count === 0 ? { label: "Mary Smith" } : {}) })));
    const { session, tab } = await open(ten);
    await tab.change(moved(3));
    session.act({ type: "colleague-saves", planId: PLAN, document: { ...ten, room: { ...ten.room, pieces: ten.room.pieces.map((one) => ({ ...one, centerpiece: "Candles" })) } } });
    session.act(erasure("Mary Smith"));
    await session.pass(5000);
    await reloads(session, tab);
    expect(reads(tab)).toBe("Not saved: kept on this device | Words were removed from 1 piece for privacy. Words on 10 pieces may have been removed from this plan for privacy: “Low flowers”. Do they stay? The plan can be changed again once you have answered.");
    expect(tab.offers).toEqual(["words-stay", "words-go"]);
    // Nothing was sent, so what was set aside for it is not kept either.
    expect(session.deviceOf(tab).large.size).toBe(0);
    await tab.press("words-stay");
    await session.pass(5000);
    // The words first, and then the choice between the two versions.
    expect([tab.shown.words, tab.offers]).toEqual(["Changed elsewhere", ["mine", "theirs"]]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, tab.offers, session.deviceOf(tab).large.size]).toEqual(["Saved", ["restore"], 1]);
    expect(wordsOf(standing(session))).toEqual([{ centerpiece: "Low flowers", label: "Erased" }, ...Array.from({ length: 9 }, () => ({ centerpiece: "Low flowers" }))]);
    allIsWell(session);
  });

  it("the words are taken out: the platform's stand in their place, and the rest of the work is sent", async () => {
    const { session, tab } = await open(documentOf(piece(1, { label: "The Smith table" }), piece(2)));
    await tab.change(moved(3));
    session.act({ type: "colleague-saves", planId: PLAN, document: documentOf(piece(1, { label: "Family" }), piece(2)) });
    session.act(erasure("Mary Smith"));
    await session.pass(5000);
    await reloads(session, tab);
    expect(tab.offers).toEqual(["words-stay", "words-go"]);
    await tab.press("words-go");
    await session.pass(10_000);
    if (tab.offers.includes("mine")) await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, place(session), wordsOf(standing(session))]).toEqual(["Saved", 3, [{ label: "Family" }, {}]]);
    allIsWell(session);
  });

  it("an erased name goes from every place the device has it, a copied piece and what was written since included, and the rest of each text stays", async () => {
    const { session, tab } = await open(documentOf(piece(1, { label: "Mary Smith's table" }), piece(2, { centerpiece: "Low flowers" })));
    await tab.change(added(3, { label: "Mary Smith's table" }));
    await tab.change(added(4, { notes: "Next to Mary Smith, by the door" }));
    session.act(erasure("Mary Smith"));
    await session.pass(5000);
    await reloads(session, tab);
    expect(wordsOf(standing(session))).toEqual([{ label: "Erased's table" }, { centerpiece: "Low flowers" }, { label: "Erased's table" }, { notes: "Next to Erased, by the door" }]);
    allIsWell(session);
  });

  it.each([["alone, written without a space", "01414960000", "Erased"], ["within a text", "Ring 01414960000 on the day", "Ring Erased on the day"]] as const)("a phone number somebody is filed under in place of a name, %s: it goes, and is not stored again", async (_which, label, left) => {
    const { session, tab } = await open(documentOf(piece(1, { label }), piece(2)));
    await tab.change(moved(3));
    session.act(erasure("01414960000"));
    await session.pass(5000);
    await reloads(session, tab);
    await session.pass(5000);
    expect([tab.shown.words, place(session), wordsOf(standing(session)), wordsHere(tab)[0]]).toEqual(["Saved", 3, [{ label: left }, {}], { label: left }]);
    allIsWell(session);
  });

  it("an address goes from every place the device has it, and is not taken out of the end of somebody else's", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Ask smith@example.com" }), piece(2)));
    await tab.change(added(3, { notes: "Ask Smith@example.com, or anna.smith@example.com" }));
    session.act(erasure("smith@example.com"));
    await session.pass(5000);
    await reloads(session, tab);
    expect(wordsHere(tab)).toEqual([{ notes: "Ask Erased" }, {}, { notes: "Ask Erased, or anna.smith@example.com" }]);
  });

  it("it reaches the versions set aside: one brought back later has not kept a removed note", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Mary Smith, wheelchair" }), piece(2)));
    session.act(colleague);
    await tab.change(moved(3));
    await session.pass(5000);
    await tab.press("theirs");
    session.act(pass);
    await session.pass(60_000);
    await reloads(session, tab);
    expect(JSON.stringify([...session.deviceOf(tab).large.values()])).not.toContain("Mary Smith");
    await tab.press("restore");
    expect(wordsHere(tab)).toEqual([{}, {}]);
    expect(JSON.stringify([...session.deviceOf(tab).large.values()])).not.toContain("Mary Smith");
  });

  it("a version set aside that was made from what is saved now: a name goes from it, and brought back it is this person's own change, and nobody else's", async () => {
    const { session, tab } = await open(documentOf(piece(1, { label: "The table of Mary Smith" }), piece(2)));
    await tab.change(moved(3));
    await session.pass(200);
    await tab.reopen();
    await tab.press("open-saved-version");
    await session.pass(5000);
    session.act(erasure("Mary Smith"));
    await session.pass(61_000);
    await reloads(session, tab);
    await tab.press("restore");
    await session.pass(5000);
    expect([reads(tab), place(session), wordsOf(standing(session))]).toEqual([expect.stringMatching(/^Saved/u), 3, [{ label: "The table of Erased" }, {}]]);
    allIsWell(session);
  });

  it("a save has no answer, words were taken out since, and the copy cannot be read any more: the plan is loaded again, and nothing says that its records are missing", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Old" }), piece(2)));
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(2000);
    expect(session.wire.map(({ asked }) => asked.what)).toEqual(["save"]);
    session.wire = [];
    session.act(pass);
    session.act(colleague);
    tab.close();
    const { kept } = session.deviceOf(tab);
    for (const key of [...kept.keys()]) if (key.endsWith("/studio/room")) kept.set(key, "not a room");
    session.answers = true;
    tab.start();
    await session.settle();
    await session.pass(5000);
    expect([tab.shown.words, tab.shown.cause, tab.offers]).toEqual(["Saved", null, []]);
    expect(tab.shown.detail).toMatch(/^This plan was loaded again\. A copy that could not be read, set aside at /u);
  });

  // The older planner can write to a plan and leave its revision as it was. The device's record then says "version 1" of something else.
  const IN_PLACE = [
    { did: "moved every piece", label: undefined, left: { labels: ["Top"], places: [2, 3] } },
    { did: "wrote on a piece", label: "Window", left: { labels: ["Window"], places: [1, 2] } },
    { did: "cleared a label", label: "", left: { labels: [], places: [1, 2] } },
  ] as const;
  const removals = { notes: pass, name: erasure("Mary Smith") } as const;

  it.each(IN_PLACE.flatMap((write) => (["notes", "name"] as const).flatMap((went) => (["nothing unsent", "a change of their own"] as const).flatMap((here) => ([false, true] as const).map((twice) => ({ ...write, went, here, twice }))))))(
    "the older planner $did in place, then the $went went (once more: $twice), with $here here: that work is not saved over",
    async ({ label, left, went, here, twice }) => {
      const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table", label: "Top" }), piece(2, { centerpiece: "Mary Smith" })), 1);
      session.answers = false;
      if (here === "a change of their own") await tab.change(moved(3));
      session.act({ type: "older-route-writes", planId: PLAN, movesRevision: false, ...(label === undefined ? {} : { label }) });
      session.act(removals[went]);
      tab.close();
      session.wire = [];
      session.answers = true;
      tab.start();
      await session.settle();
      if (twice) session.act(removals[went === "notes" ? "name" : "notes"]);
      await session.pass(65_000);
      if (twice) await tab.press("reload");
      await session.pass(65_000);
      const { pieces } = standing(session).room;
      expect([session.sent("save"), revision(session), pieces.map((one) => one.positionZ), pieces.flatMap((one) => one.label ?? [])]).toEqual([[], 1, left.places, left.labels]);
      expect([tab.shown.words, tab.offers]).toEqual(here === "nothing unsent" ? ["Saved", []] : ["Changed elsewhere", ["mine", "theirs"]]);
      allIsWell(session);
    },
  );

  it("the older planner wrote over a name in place, and words went twice before the person had answered: what it wrote is not saved over", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table", label: "Ann Lee" }), piece(2, { centerpiece: "Mary Smith" })), 1);
    session.answers = false;
    await tab.change(moved(3));
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: false, label: "Window" });
    session.act(removals.name);
    tab.close();
    session.wire = [];
    session.answers = true;
    tab.start();
    await session.settle();
    expect(tab.offers).toEqual(["words-stay", "words-go"]);
    session.act(removals.notes);
    await session.pass(65_000);
    await tab.press("reload");
    await session.pass(5000);
    await tab.press("words-stay");
    await session.pass(65_000);
    expect([tab.shown.words, tab.offers, session.sent("save"), standing(session).room.pieces.map((one) => one.label)]).toEqual(["Changed elsewhere", ["mine", "theirs"], [], ["Window", undefined]]);
    allIsWell(session);
  });

  it.each(["notes", "name"] as const)("nobody wrote in place, and the %s went: work of their own goes without a question", async (went) => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table", label: "Top" }), piece(2, { centerpiece: "Mary Smith" })), 1);
    session.answers = false;
    await tab.change(moved(3));
    session.act(removals[went]);
    tab.close();
    session.wire = [];
    session.answers = true;
    tab.start();
    await session.settle();
    await session.pass(65_000);
    expect([tab.shown.words, tab.offers, revision(session), place(session)]).toEqual(["Saved", [], 2, 3]);
    allIsWell(session);
  });

  it("the same for somebody who opened the plan by its link: the note they wrote, which they are not given back, is no sign that somebody else wrote", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: "Mary Smith" }), piece(2)), { owner: null })]));
    const tab = await session.open(PLAN, { person: null });
    await tab.change(worded(2, { notes: "Nut allergy at this table" }));
    await session.pass(5000);
    session.answers = false;
    await tab.change(moved(3));
    session.act(erasure("Mary Smith"));
    tab.close();
    session.wire = [];
    session.answers = true;
    tab.start();
    await session.settle();
    await session.pass(65_000);
    expect([tab.shown.words, tab.offers, revision(session), place(session), wordsHere(tab)]).toEqual(["Saved", [], 3, 3, [{ label: "Erased" }, { notes: "Nut allergy at this table" }]]);
    allIsWell(session);
  });

  it("a base read before removals were counted is never taken for a current one", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: "Old" }), piece(2)), { removals: 0 })]));
    const tab = await session.open(PLAN);
    await tab.change(moved(3));
    session.act(pass);
    await session.pass(5000);
    await reloads(session, tab);
    expect([tab.shown.words, wordsOf(standing(session)), place(session)]).toEqual(["Saved", [{}, {}], 3]);
  });

  it("when it is not known which words went, the copy opens and nothing of it is sent", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Old" }), piece(2)));
    await tab.change(moved(3));
    session.act(pass);
    tab.close();
    session.answers = false;
    tab.start();
    await session.settle();
    const [load] = session.wire;
    if (load !== undefined) session.arrive(load);
    session.answer(session.wire[0] ?? load ?? ({} as never));
    await session.settle();
    const [state] = session.wire;
    expect(state?.asked.what).toBe("state");
    if (state !== undefined) session.lose(state);
    await session.settle();
    expect(reads(tab)).toContain("Not saved: kept on this device | Words were removed from this plan for privacy. Reload to remove them here.");
    await session.pass(10_000);
    expect(session.sent("save")).toEqual([]);
  });
});

describe("words taken out leave a version that a press sets aside", () => {
  const named = "Mary Smith, wheelchair";
  const setAside = (session: Session, tab: Tab): string => JSON.stringify([...session.deviceOf(tab).large.values()]);
  const start = (): ReturnType<typeof open> => open(documentOf(piece(1), piece(2, { notes: named, label: "The table of Mary Smith" })));

  it.each([["the notes are taken out", [pass]], ["the name is erased", [erasure("Mary Smith")]], ["both, one after the other", [erasure("Mary Smith"), pass]]] as const)("Show the sent plan, after %s: they are in nothing that this device keeps", async (_which, acts) => {
    const { session, tab } = await start();
    await tab.change(moved(3));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(5000);
    for (const act of acts) session.act(act);
    await session.pass(61_000);
    expect(setAside(session, tab)).toBe("[]");
    await tab.press("show-sent-plan");
    await session.pass(10_000);
    expect(session.deviceOf(tab).large.size).toBe(1);
    expect(setAside(session, tab)).not.toContain(acts.length === 1 && acts[0].type === "retention-pass" ? named : "Mary Smith");
    expect([tab.shown.words, tab.offers.includes("reload"), JSON.stringify([...session.deviceOf(tab).kept.values()]).includes(named)]).toEqual(["With The venue · view only", false, false]);
    allIsWell(session);
  });

  it("Open the saved version, when that press is what learns of it", async () => {
    const { session, tab } = await start();
    await tab.change(moved(3));
    await tab.reopen();
    expect(tab.offers).toEqual(["open-saved-version"]);
    session.act(pass);
    await tab.press("open-saved-version");
    await session.pass(10_000);
    expect([session.deviceOf(tab).large.size, setAside(session, tab).includes(named), tab.shown.words]).toEqual([1, false, "Saved"]);
    allIsWell(session);
  });

  it("Show the other version, after a Keep mine that was stopped because words had gone", async () => {
    const { session, tab } = await start();
    session.act(colleague);
    await tab.change(moved(3));
    await session.pass(5000);
    session.act(another);
    session.act(pass);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, tab.offers]).toEqual(["Changed elsewhere", ["theirs", "reload"]]);
    await tab.press("theirs");
    await session.pass(10_000);
    expect([setAside(session, tab).includes(named), tab.shown.words, tab.offers]).toEqual([false, "Saved", ["restore"]]);
    allIsWell(session);
  });

  it("the room's record is gone when the page opens: the versions set aside are gone through all the same", async () => {
    const { session, tab } = await start();
    session.act(colleague);
    await tab.change(moved(3));
    await session.pass(5000);
    await tab.press("theirs");
    expect(setAside(session, tab)).toContain(named);
    tab.close();
    session.act(pass);
    const { kept } = session.deviceOf(tab);
    for (const key of [...kept.keys()]) if (key.endsWith("/studio/room")) kept.delete(key);
    tab.start();
    await session.settle();
    expect([setAside(session, tab).includes(named), tab.shown.words, tab.offers]).toEqual([false, "Saved", ["restore"]]);
    allIsWell(session);
  });

  it("a note written since the words went is not taken out with them, and is not counted among them", async () => {
    const { session, tab } = await start();
    await tab.change(moved(3));
    session.act({ type: "review", planId: PLAN, status: "submitted" });
    await session.pass(5000);
    session.act(pass);
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(7, { notes: "By the door" }) });
    await session.pass(61_000);
    await tab.press("show-sent-plan");
    await session.pass(10_000);
    expect([wordsHere(tab).at(-1), tab.shown.detail?.includes("Words were removed from") === true, setAside(session, tab).includes(named)]).toEqual([{ notes: "By the door" }, false, false]);
    allIsWell(session);
  });
});

describe("a version set aside by a tab that has gone, on a device that was full", () => {
  // The version stands in the browser's larger store, and the only record of it was the tab's.
  it("loses the words that were taken out of the plan since, when a page opens", async () => {
    const session = new Session(annasPlan());
    // Full before the page opens: its record is the tab's from the start.
    session.deviceAt(0).full = true;
    const tab = await session.open(PLAN);
    await tab.change(moved(3));
    session.act({ type: "colleague-saves", planId: PLAN, document: documentOf(piece(1, { notes: "Allergy number 0" }), piece(2)) });
    await session.pass(5000);
    expect(tab.offers).toContain("mine");
    await tab.press("mine");
    await session.pass(5000);
    session.deviceAt(0).full = false;
    const aside = (): string => [...session.deviceAt(0).large.values()].join();
    expect(aside()).toContain("Allergy number 0");
    tab.close();
    session.act(pass);
    await session.open(PLAN);
    await session.pass(180_000);
    expect(aside()).not.toContain("Allergy number 0");
    allIsWell(session);
  });

  // The page that opens has been told how often words went, and not whether it was the notes or a name that went last.
  it("loses a name that was erased since, just as it loses the notes", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: "The table of Mary Smith" }), piece(2)))]));
    session.deviceAt(0).full = true;
    const tab = await session.open(PLAN);
    await tab.change(moved(3));
    session.act(colleague);
    await session.pass(5000);
    await tab.press("mine");
    await session.pass(5000);
    session.deviceAt(0).full = false;
    const aside = (): string => [...session.deviceAt(0).large.values()].join();
    expect(aside()).toContain("Mary Smith");
    tab.close();
    session.act(erasure("Mary Smith"));
    await session.open(PLAN);
    await session.pass(180_000);
    expect([aside().includes("Mary Smith"), aside().includes("The table of Erased")]).toEqual([false, true]);
    allIsWell(session);
  });
});

describe("a name that two people have written, each by themselves", () => {
  it("a colleague's own is erased before this work is sent: nothing here says whose name went, so what the person wrote stays theirs, unasked, and goes up with their work", async () => {
    const { session, tab } = await open(documentOf(piece(1), piece(2)));
    tab.online = false;
    await tab.page("offline");
    await tab.change(worded(2, { label: "The cake of Mary Smith" }));
    session.act({ type: "colleague-saves", planId: PLAN, document: worded(1, { label: "The table of Mary Smith" })(documentOf(piece(1), piece(2))) });
    session.act(erasure("Mary Smith"));
    tab.online = true;
    await tab.page("online");
    await session.pass(5000);
    expect(reads(tab)).toBe("Not saved: kept on this device | Words were removed from this plan for privacy. Reload to remove them here. Your changes stay.");
    await reloads(session, tab);
    expect(tab.offers).toEqual(["mine", "theirs"]);
    await tab.press("mine");
    await session.pass(5000);
    expect([tab.shown.words, wordsOf(standing(session))]).toEqual(["Saved", [{}, { label: "The cake of Mary Smith" }]]);
    allIsWell(session);
  });
});

describe("what an erasure can have taken", () => {
  it("a full name, an address or a phone number, and nothing with none of them", () => {
    expect([canHoldAName("chiavari"), canHoldAName("Low flowers"), canHoldAName("mary@example.com"), canHoldAName("J.K. Rowling"), canHoldAName("Table 5"), canHoldAName("A & B")]).toEqual([false, true, true, true, false, false]);
    expect([canHoldAName("01414960000"), canHoldAName("+441414960000"), canHoldAName("496000"), canHoldAName("12345")]).toEqual([true, true, true, false]);
  });

  it("is read off the platform's own text, and a colleague's rewording is not taken for one", () => {
    expect(erasedFrom("Next to Mary Smith", "Next to Erased")).toEqual({ names: ["Mary Smith"], perhaps: [] });
    expect(erasedFrom("Next to Mary Smith", "Next to the door")).toBeNull();
    expect(erasedFrom("Next to the door", "Erased")).toEqual({ names: ["Next to the door"], perhaps: ["Next to the door"] });
    expect(erasedFrom("Mary", "Erased")).toBeNull();
  });

  it("what \"Erased\" stands for there is not asked where only the notes have gone since, nor of a text that the plan still has elsewhere", () => {
    const label = (text: string) => ({ id: piece(1).id, field: "label", text }) as const;
    const server: PlanBase = { revision: 2, digest: "", layout: "", removals: 2, withheld: [], texts: [label("The table of Erased")], heldIds: [], heldToken: "", savedAt: "", checkedAt: "", ownLastSave: false };
    const typed: ComposeResult = { kind: "refused", why: "invalid", paths: [], pieces: 1, texts: [label("The table of Ann Brown")], keptTexts: [], event: "none" };
    const from: BridgeRecordV1 = newRecord(ABOUT, { ...baseOfNewPlan({ digest: "", removals: 1, savedAt: "" }), texts: [] });
    const asked = (now: PlanBase, notesRemovedAt: number) => { const { edits, record } = removalFromCopy(from, typed, { kind: "none" }, { server: now, notesRemovedAt }); return { edits, doubts: record(typed).inDoubt }; };
    expect(asked(server, 2)).toEqual({ edits: [], doubts: [] });
    expect(asked(server, 1)).toEqual({ edits: [], doubts: [{ id: piece(1).id, field: "label", text: "The table of Ann Brown", instead: null, own: true }] });
    const elsewhere = { ...server, texts: [...server.texts, { ...label("The table of Ann Brown"), id: piece(2).id }] };
    expect(asked(elsewhere, 1)).toEqual({ edits: [], doubts: [] });
  });

  it("is not asked about once it has gone from a text, where the plan has that very text elsewhere", () => {
    const label = (count: number, text: string) => ({ id: piece(count).id, field: "label", text }) as const;
    const [was, is] = ["The table of Mary Smith", "The table of Erased"];
    const base: PlanBase = { ...baseOfNewPlan({ digest: "", removals: 1, savedAt: "" }), texts: [label(1, was), label(2, was)] };
    const copy: ComposeResult = { kind: "refused", why: "invalid", paths: [], pieces: 2, texts: base.texts, keptTexts: [], event: "none" };
    // A colleague has written on the first table since.
    const server: PlanBase = { ...base, revision: 2, removals: 2, texts: [label(1, "The table of Tom Reid"), label(2, is)] };
    const { edits, record } = removalFromCopy(newRecord(ABOUT, base), copy, { kind: "none" }, { server, notesRemovedAt: 1 });
    expect([edits, record(copy).inDoubt]).toEqual([[label(1, is), label(2, is)], []]);
  });

  it("goes from every text that a version set aside has written down for itself: its base, its saves, and what those took off the plan", () => {
    const label = (count: number, text: string) => ({ id: piece(count).id, field: "label", text }) as const;
    const base: PlanBase = { ...baseOfNewPlan({ digest: "", removals: 1, savedAt: "" }), texts: [label(1, "Mary Smith")] };
    const unanswered = [{ saveId: "one", expectedRevision: 1, digest: "", texts: [label(2, "Mary Smith by the door")], chosen: false }];
    const aside = { id: "aside", texts: [label(1, "Mary Smith")], record: { ...newRecord(ABOUT, base), unanswered, dropped: { any: false, texts: [label(3, "Bride: Mary Smith")] } } };
    const gone = removalFromAside(aside, { server: { ...base, removals: 2, texts: [label(1, "Erased")] }, notesRemovedAt: 1 });
    expect([gone?.edits, gone?.record.unanswered.length, JSON.stringify(gone).includes("Mary")]).toEqual([[label(1, "Erased")], 1, false]);
  });

  it("a version set aside remembers whom the plan named when somebody else went from it, and asks when they go too", () => {
    const label = (count: number, text: string) => ({ id: piece(count).id, field: "label", text }) as const;
    const base: PlanBase = { ...baseOfNewPlan({ digest: "", removals: 1, savedAt: "" }), texts: [label(1, "Mary Smith")] };
    const own = label(7, "Tom Reid: nut allergy");
    const plan = (removals: number, ...texts: readonly ReturnType<typeof label>[]) => ({ server: { ...base, revision: 2, removals, texts }, notesRemovedAt: 1 });
    // A colleague has seated him since this version was put aside. She goes, and then he does.
    const first = removalFromAside({ id: "aside", texts: [label(1, "Mary Smith"), own], record: newRecord(ABOUT, base) }, plan(2, label(1, "Erased"), label(2, "Tom Reid")));
    if (first === null) throw new Error("Nothing was gone through");
    expect([first.edits, first.record.inDoubt]).toEqual([[label(1, "Erased")], []]);
    const second = removalFromAside({ id: "aside", texts: [label(1, "Erased"), own], record: first.record }, plan(3, label(1, "Erased"), label(2, "Erased")));
    expect(second?.record.inDoubt).toEqual([{ ...own, instead: "Erased: nut allergy", own: false }]);
    expect(JSON.stringify(second?.record.dropped)).not.toContain("Tom");
  });

  it("what a record knew before is not let go for a plan that names a thousand people", () => {
    const label = (count: number, text: string) => ({ id: `piece-${String(count)}`, field: "label", text }) as const;
    const record = { ...newRecord(ABOUT, null), dropped: { any: true, texts: [label(1, "Tom Reid")] } };
    const plan = Array.from({ length: 1000 }, (_, count) => label(count, `Guest Reid${String(count)}`));
    const { any, texts } = knowingWhoIsThere(record, plan).dropped;
    expect([any, texts.length, texts.at(-1)?.text]).toEqual([true, 1000, "Tom Reid"]);
    // Read again, it is the same record: nothing is written for it.
    expect(knowingWhoIsThere({ ...record, dropped: { any, texts } }, plan).dropped).toEqual({ any, texts });
  });

  it("a version set aside is asked about somebody whom only the working copy's record knows from the plan", () => {
    const label = (count: number, text: string) => ({ id: piece(count).id, field: "label", text }) as const;
    const base: PlanBase = { ...baseOfNewPlan({ digest: "", removals: 1, savedAt: "" }), texts: [label(1, "Top table")] };
    const own = label(7, "Tom Reid: nut allergy");
    const aside = { id: "aside", texts: [label(1, "Top table"), own], record: newRecord(ABOUT, base) };
    const removal = { server: { ...base, revision: 3, removals: 2, texts: [label(1, "Top table"), label(2, "Erased")] }, notesRemovedAt: 1 };
    const working = { ...newRecord(ABOUT, base), dropped: { any: false, texts: [label(2, "Tom Reid")] } };
    expect(removalFromAside(aside, removal, [working])?.record.inDoubt).toEqual([{ ...own, instead: "Erased: nut allergy", own: false }]);
    expect(removalFromAside(aside, removal, [newRecord(ABOUT, base)])?.record.inDoubt).toEqual([]);
  });
});
