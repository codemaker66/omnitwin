import { describe, expect, it } from "vitest";
import type { PlanSentDocumentV1 } from "@omnitwin/types/plan-save";
import { canHoldAName, erasedFrom } from "../../core/protocol/removals.js";
import { added, documentOf, moved, piece, PLAN, planOf, worded } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, place, reads, standing } from "./at-the-page.js";

// Words taken out of a plan for privacy stay out (contract 4.6; T8), and no other word goes with them. The generated
// sequences over the same rule are in sessions.test.ts.

const pass = { type: "retention-pass", planId: PLAN } as const;
const erasure = (name: string) => ({ type: "erasure", planId: PLAN, name }) as const;
const colleague = { type: "colleague-adds", planId: PLAN, piece: piece(9) } as const;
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

  it("row 68: with unsent work the words go first, and then the work is sent", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Nut allergy at this table" }), piece(2)));
    session.act(pass);
    await tab.change(moved(3));
    await session.pass(5000);
    expect(reads(tab)).toBe("Not saved: kept on this device | Words were removed from this plan for privacy. Reload to remove them here. Your changes are sent after that.");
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
    expect(tab.shown.words).toBe("Changed elsewhere");
    await tab.press("mine");
    await session.pass(5000);
    expect(reads(tab)).toBe("Not saved: kept on this device | Words on 10 pieces may have been removed from this plan for privacy. Do they stay?");
    expect(tab.offers).toEqual(["words-stay", "words-go"]);
    // Nothing was sent, so what was set aside for it is not kept either.
    expect(session.deviceOf(tab).large.size).toBe(0);
    await tab.press("words-stay");
    await session.pass(5000);
    // They had pressed "Keep mine" already, and are not asked for it again.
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
    await tab.press("mine");
    await session.pass(5000);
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

  it("it reaches the versions set aside: one brought back later has not kept a removed note", async () => {
    const { session, tab } = await open(documentOf(piece(1, { notes: "Mary Smith, wheelchair" }), piece(2)));
    session.act(colleague);
    await tab.change(moved(3));
    await session.pass(5000);
    await tab.press("theirs");
    session.act(pass);
    await session.pass(60_000);
    await reloads(session, tab);
    await tab.press("restore");
    expect(wordsHere(tab)).toEqual([{}, {}]);
    expect(JSON.stringify([...session.deviceOf(tab).large.values()])).not.toContain("Mary Smith");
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

describe("what an erasure can have taken", () => {
  it("a full name or an address, and nothing with neither", () => {
    expect([canHoldAName("chiavari"), canHoldAName("Low flowers"), canHoldAName("mary@example.com")]).toEqual([false, true, true]);
  });

  it("is read off the platform's own text, and a colleague's rewording is not taken for one", () => {
    expect(erasedFrom("Next to Mary Smith", "Next to Erased")).toEqual(["Mary Smith"]);
    expect(erasedFrom("Next to Mary Smith", "Next to the door")).toBeNull();
    expect(erasedFrom("Next to the door", "Erased")).toEqual(["Next to the door"]);
    expect(erasedFrom("Mary", "Erased")).toBeNull();
  });
});
