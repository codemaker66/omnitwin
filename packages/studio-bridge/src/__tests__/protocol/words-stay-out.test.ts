import { describe, expect, it } from "vitest";
import { erasedFrom } from "../../core/protocol/removals.js";
import { NOBODY } from "../../core/records/scope.js";
import { added, documentOf, moved, piece, PLAN, planOf, without, worded } from "../../model/protocol/made-up.js";
import { erased, serverWith } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { allIsWell, reads, standing } from "./at-the-page.js";

// Words taken out of a plan for privacy come back in no roundabout way (contract 4.6): not in a copy that was written on,
// nor beside another name, nor through what was saved for somebody else, nor in what the device writes down for itself.

const [BEN, OUT] = [{ kind: "signed-in", personId: "ben" }, { kind: "signed-out" }] as const;
const SECRET = "the secret of this plan";
const NAME = "Mary Smith";
const ADDRESS = "mary@example.test";
const pass = { type: "retention-pass", planId: PLAN } as const;
const erasure = { type: "erasure", planId: PLAN, name: NAME } as const;
const topTable = { type: "older-route-writes", planId: PLAN, movesRevision: true, label: "Top table" } as const;

const stored = (session: Session): boolean => JSON.stringify(standing(session)).includes(NAME);
const labelAt = (session: Session, count: number): string | null => standing(session).room.pieces.find(({ id }) => id === piece(count).id)?.label ?? null;
/** Every record of the device that holds these words. */
const holding = (session: Session, words = NAME): readonly string[] => {
  const { kept, large } = session.deviceAt(0);
  return [...kept, ...large].filter(([, text]) => text.includes(words)).map(([key]) => key);
};
async function offline(tab: Tab): Promise<void> {
  tab.online = false;
  await tab.page("offline");
}
/** Back on the line, with the plan loaded again where the page asks for that. */
async function online(session: Session, tab: Tab): Promise<void> {
  tab.online = true;
  await tab.page("online");
  await session.pass(5000);
  if (tab.offers.includes("reload")) await tab.press("reload");
  await session.pass(5000);
}
/** Their work is chosen over a colleague's wherever that is asked, and the save has its answer. */
async function keepsMine(session: Session, tab: Tab): Promise<void> {
  if (tab.offers.includes("mine")) await tab.press("mine");
  await session.pass(5000);
}

/** A table has a name on it, and the other is moved with no connection. The name is erased, and a colleague writes over it: nobody can tell whether the words on the first table are the ones that went. */
async function askedAboutTheName(): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(serverWith([planOf(documentOf(piece(1, { label: NAME }), piece(2)))]));
  const tab = await session.open(PLAN);
  await offline(tab);
  await tab.change(moved(3, 2));
  session.act(erasure);
  session.act(topTable);
  await online(session, tab);
  expect([tab.offers, reads(tab).includes("Words on 1 piece")]).toEqual([["words-stay", "words-go"], true]);
  return { session, tab };
}

describe("a copy of words that are in doubt", () => {
  it("is asked about with the first, written on or not, and goes with it: a note", async () => {
    const note = `${NAME}: nut allergy, vegan`;
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: `${NAME}: nut allergy` }), piece(2)))]));
    const tab = await session.open(PLAN);
    await tab.change((now) => added(8, { notes: `${note}, by the window` })(added(7, { notes: note })(worded(1, { notes: note })(now))));
    session.act(pass);
    await online(session, tab);
    await session.pass(5000);
    expect(reads(tab)).toContain("Words on 3 pieces");
    await tab.press("words-go");
    await session.pass(5000);
    expect([reads(tab).startsWith("Saved"), stored(session), holding(session)]).toEqual([true, false, []]);
    allIsWell(session);
  });
});

describe("what a person does after they have said that the words stay", () => {
  it("is with their own words: they can write over them, take that back, and are asked nothing", async () => {
    const { session, tab } = await askedAboutTheName();
    await tab.press("words-stay");
    await keepsMine(session, tab);
    await tab.change(worded(1, { label: "Bride and groom" }));
    await session.pass(5000);
    expect([tab.shown.words, labelAt(session, 1)]).toEqual(["Saved", "Bride and groom"]);
    await tab.undo();
    await session.pass(5000);
    await tab.reopen();
    await session.pass(5000);
    expect([tab.shown.words, tab.offers.includes("words-go"), labelAt(session, 1)]).toEqual(["Saved", false, NAME]);
    allIsWell(session);
  });

  it("can go to a new plan with the rest of it, where the plan was deleted: they are asked about the words first", async () => {
    const { session, tab } = await askedAboutTheName();
    session.act({ type: "delete", planId: PLAN });
    await session.pass(66_000);
    expect([tab.offers.includes("keep-as-new-plan"), tab.offers.includes("words-go")]).toEqual([false, true]);
    await tab.press("words-go");
    await session.pass(66_000);
    expect([tab.offers.includes("keep-as-new-plan"), tab.offers.includes("words-go"), holding(session)]).toEqual([true, false, []]);
  });
});

describe("an undo of a change that was saved, once words have gone from the plan", () => {
  const CHANGES = [["she took the table away", without(1)], ["she wrote something else there", worded(1, { label: "Bride and groom", notes: "By the door" })]] as const;
  const GONE = [["the name was erased", erasure], ["the notes' day came", pass]] as const;
  const WHEN = [["", 3000], [", which this page has been told", 61_000]] as const;
  it.each(CHANGES.flatMap(([what, change]) => GONE.flatMap(([how, act]) => WHEN.map(([when, wait]) => [what, how, when, change, act, wait] as const))))(
    "%s, %s%s, and what she undoes is asked about: it goes up by no other way than her answer", async (_what, _how, _when, change, act, wait) => {
      const session = new Session(serverWith([planOf(documentOf(piece(1, { label: NAME, notes: `${NAME}: nut allergy` }), piece(2)))]));
      const tab = await session.open(PLAN);
      await tab.change(change);
      await session.pass(10_000);
      expect(tab.shown.words).toBe("Saved");
      session.act(act);
      await session.pass(wait);
      expect(await tab.undo()).toBe(true);
      await session.pass(10_000);
      if (tab.offers.includes("reload")) await tab.press("reload");
      await session.pass(10_000);
      const back = act.type === "erasure" ? NAME : `${NAME}: nut allergy`;
      expect([tab.offers, reads(tab).includes(`“${back}”`), JSON.stringify(standing(session)).includes(back)]).toEqual([["words-stay", "words-go"], true, false]);
      await tab.press("words-go");
      await session.pass(5000);
      expect([tab.shown.words, JSON.stringify(standing(session)).includes(back), holding(session, back)]).toEqual(["Saved", false, []]);
      allIsWell(session);
    });

  it("what was there is written down beside the plan's texts for that, also once the page has been opened again: a tab may have its undo still", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: NAME, centerpiece: "Roses" }), piece(2)))]));
    const tab = await session.open(PLAN);
    await tab.change(without(1));
    await session.pass(10_000);
    await tab.reopen();
    await session.pass(5000);
    const kept = [...session.deviceAt(0).kept].flatMap(([key, text]) => (key.endsWith("bridge/base") ? [(JSON.parse(text) as { readonly dropped: unknown }).dropped] : []));
    expect([tab.shown.words, kept]).toEqual(["Saved", [{ any: false, texts: [{ id: piece(1).id, field: "label", text: NAME }] }]]);
  });

  it("a table that nobody's words went from comes back with an undo as ever, whoever else was erased", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: "Table 5", centerpiece: "Roses" }), piece(2, { label: NAME })))]));
    const tab = await session.open(PLAN);
    await tab.change(without(1));
    await session.pass(10_000);
    session.act(erasure);
    await session.pass(3000);
    await tab.undo();
    await session.pass(10_000);
    if (tab.offers.includes("reload")) await tab.press("reload");
    await session.pass(10_000);
    expect([tab.shown.words, tab.offers, labelAt(session, 1), stored(session)]).toEqual(["Saved", [], "Table 5", false]);
    allIsWell(session);
  });
});

describe("what the question shows", () => {
  /** Table 1 says so much; the person writes these on other tables with no connection; Mary Smith is erased, and a colleague writes over table 1. */
  async function asked(label: string, copies: readonly string[]): Promise<{ readonly session: Session; readonly tab: Tab }> {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label }), piece(2)))]));
    const tab = await session.open(PLAN);
    await offline(tab);
    for (const [index, copy] of copies.entries()) await tab.change(added(11 + index, { label: copy }));
    session.act(erasure);
    session.act(topTable);
    await online(session, tab);
    return { session, tab };
  }

  it("is everything that would go, and just that: somebody else's dinner is named with the rest", async () => {
    const { session, tab } = await asked(`${NAME}: Beef Wellington`, [`${NAME}, by the window`, `${NAME}, by the door`, "Tom Reid: Beef Wellington"]);
    expect(reads(tab)).toContain("Words on 4 pieces may have been removed from this plan for privacy: “Mary Smith”, “Beef Wellington”, “Mary Smith: Beef Wellington”. Do they stay? The plan can be changed again once you have answered.");
    allIsWell(session);
  });

  it("names each of the person's own, and of the plan's old texts ten: the rest is counted", async () => {
    const people = Array.from("ABCDEFGHIJKL", (letter) => `${letter}nna Reid`);
    const session = new Session(serverWith([planOf(documentOf(...people.map((label, index) => piece(index + 1, { label }))))]));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(added(31, { label: "Anna Reid, by the door" }));
    session.act({ type: "colleague-saves", planId: PLAN, document: documentOf(...people.map((_, index) => piece(index + 1, { label: `Table ${String(index)}` }))) });
    session.act({ ...erasure, name: "Tom Reid" });
    await online(session, tab);
    expect(reads(tab)).toContain("Words on 13 pieces may have been removed from this plan for privacy: “Anna Reid”, “Bnna Reid”, “Cnna Reid”, “Dnna Reid”, “Enna Reid”, “Fnna Reid”, “Gnna Reid”, “Hnna Reid”, “Inna Reid”, “Jnna Reid” and 2 more. Do they stay?");
    allIsWell(session);
  });

  it("says nothing of changing the plan where saving is closed: the answer does not open it", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: NAME }), piece(2)))]));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(moved(3, 2));
    session.act(erasure);
    session.act(topTable);
    session.act({ type: "switches", switches: { ...session.server.switches, saveRoute: "closed" } });
    await online(session, tab);
    expect([reads(tab).includes("Do they stay?"), reads(tab).includes("can be changed again")]).toEqual([true, false]);
    allIsWell(session);
  });

  it("is none of the plain words that they have taken off the plan themselves", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: "Bride and Groom" }), piece(2)))]));
    const tab = await session.open(PLAN);
    await tab.change(worded(1, { label: "Top table by the stage" }));
    await session.pass(10_000);
    await offline(tab);
    await tab.change(added(7, { label: "Bride and Groom" }));
    session.act({ ...erasure, name: "Tom Reid" });
    await online(session, tab);
    expect([tab.offers, tab.shown.words, labelAt(session, 7)]).toEqual([[], "Saved", "Bride and Groom"]);
    allIsWell(session);
  });
});

describe("what a colleague writes there while they are asked", () => {
  it("stands when they take their own words out, and not what the plan said when they were first asked", async () => {
    const { session, tab } = await askedAboutTheName();
    session.act({ type: "colleague-saves", planId: PLAN, document: documentOf(piece(1, { label: "Kids" }), piece(2)) });
    await session.pass(61_000);
    await tab.press("words-go");
    await session.pass(5000);
    await keepsMine(session, tab);
    expect([tab.shown.words, labelAt(session, 1)]).toEqual(["Saved", "Kids"]);
    allIsWell(session);
  });

  it("is known as the plan's, once it stands in the place of their words: when a name goes from it too, that is not asked about", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: NAME }), piece(2)))]));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(moved(3, 2));
    session.act(erasure);
    session.act({ ...topTable, label: "Kids of Ann Lee" });
    await online(session, tab);
    await tab.press("words-go");
    await session.pass(5000);
    expect([tab.shown.words, tab.offers]).toEqual(["Changed elsewhere", ["mine", "theirs"]]);
    session.act({ ...erasure, name: "Ann Lee" });
    await session.pass(61_000);
    await tab.press("reload");
    await session.pass(5000);
    expect(tab.offers).toEqual(["mine", "theirs"]);
    await keepsMine(session, tab);
    expect([tab.shown.words, labelAt(session, 1), holding(session, "Ann Lee")]).toEqual(["Saved", "Kids of Erased", []]);
    allIsWell(session);
  });
});

describe("a name that the platform took out together with what stood beside it", () => {
  it.each([
    ["a name and an address: the name alone", `${NAME}, ${ADDRESS}`, NAME, [NAME, ADDRESS]],
    ["a name and an address: the address alone, in other letters", `${NAME}, ${ADDRESS}`, "Ring Mary@Example.test", [NAME, ADDRESS]],
    ["two people: the second", `${NAME} & Ann Brown`, "Ann Brown, by the door", [NAME, "Ann Brown"]],
    ["the name with two spaces", `Table of ${NAME}`, "Mary  Smith", [NAME]],
    ["the name over two lines", `Table of ${NAME}`, "Mary\nSmith", [NAME]],
    ["the name as it stood", `Table of ${NAME}`, `${NAME}, by the door`, [NAME]],
  ])("goes from the unsent words as well. %s", async (_what, onThePlan, unsent, names) => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: onThePlan }), piece(2)))]));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(added(7, { label: unsent }));
    session.act({ type: "erasure", planId: PLAN, name: names });
    await online(session, tab);
    expect([reads(tab).startsWith("Saved"), labelAt(session, 7)]).toEqual([true, erased(unsent, names)]);
    expect(labelAt(session, 7)).toContain("Erased");
    allIsWell(session);
  });

  it("a longer name that another is part of goes whole", async () => {
    const names = [NAME, `${NAME} Jones`];
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: `Table of ${NAME}` }), piece(2, { label: `Next to ${NAME} Jones` })))]));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(added(7, { label: `${NAME} Jones, by the door` }));
    session.act({ type: "erasure", planId: PLAN, name: names });
    await online(session, tab);
    expect([reads(tab).startsWith("Saved"), labelAt(session, 7)]).toEqual([true, "Erased, by the door"]);
    allIsWell(session);
  });

  it("of two names with nothing but a space or a comma between them, one that stands alone is asked about", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: `Table of ${NAME}, Ann Brown` }), piece(2)))]));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(added(7, { label: "Ann Brown, by the door" }));
    session.act({ type: "erasure", planId: PLAN, name: [NAME, "Ann Brown"] });
    await online(session, tab);
    expect([tab.offers, JSON.stringify(standing(session)).includes("Ann Brown")]).toEqual([["words-stay", "words-go"], false]);
    await tab.press("words-go");
    await session.pass(5000);
    expect([reads(tab).startsWith("Saved"), holding(session, "Ann Brown")]).toEqual([true, []]);
    allIsWell(session);
  });

  it("each of them is read off the text that stood there", () => {
    const names = (old: string, now: string) => erasedFrom(old, now)?.names ?? null;
    expect(names(`Table of ${NAME}, ${ADDRESS}`, "Table of Erased")).toEqual([NAME, ADDRESS]);
    expect(names(`${NAME} & Ann Brown`, "Erased")).toEqual([NAME, "Ann Brown"]);
    expect(names(`Erased, ${NAME}`, "Erased")).toEqual([NAME]);
    expect(names("Next to Smith", "Next to Erased")).toBeNull();
    expect(erasedFrom(`${NAME} Ann Brown`, "Erased")).toEqual({ names: [`${NAME} Ann Brown`], perhaps: [`${NAME} Ann Brown`] });
  });
});

describe("what was saved for somebody else", () => {
  it.each([
    ["the notes' day comes", { notes: `${NAME}: nut allergy` }, [pass]],
    ["the name is erased, and a colleague writes over it", { label: `The table of ${NAME}` }, [erasure, topTable]],
  ] as const)("is known to whoever made it, though an earlier save of theirs had landed unheard. %s: they are asked before the words go back", async (_what, words, acts) => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null, secret: SECRET })], { staff: ["ben"] }));
    session.deviceAt(0).secrets.set(PLAN, SECRET);
    const made = await session.open(PLAN, { person: null });
    session.answers = false;
    await made.change(moved(3));
    await session.pass(2000);
    for (const one of session.wire.filter(({ asked }) => asked.what === "save")) session.arrive(one);
    await made.change(worded(1, words));
    made.close();
    session.wire = [];
    session.answers = true;

    await session.signIn(0, BEN);
    const his = await session.open(PLAN);
    await his.press("bring-along");
    await his.change(moved(4, 2));
    await his.press("mine");
    await session.pass(5000);
    expect([his.shown.words, stored(session)]).toEqual(["Saved", true]);
    his.close();

    // Whoever made it looks at the plan and does not choose yet. Then the words are taken out.
    await session.signIn(0, OUT);
    const back = await session.open(PLAN, { person: null });
    await session.pass(5000);
    expect(back.offers).toEqual(["mine", "theirs"]);
    back.close();
    for (const act of acts) session.act(act);
    const again = await session.open(PLAN, { person: null });
    await session.pass(5000);
    await again.press("mine");
    await session.pass(5000);
    expect([again.offers.includes("words-stay"), stored(session)]).toEqual([true, false]);
  });
});

describe("a version that one window had read before the words went, and another went through the plan", () => {
  it.each([["", false], [", also on a device that has no more room", true]] as const)("does not leave them on the device when it is chosen%s, nor put them back when it is worked on", async (_where, full) => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: `${NAME}: nut allergy` }), piece(2)))]));
    const first = await session.open(PLAN);
    await offline(first);
    await first.change(moved(3, 2));
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(8) });
    first.online = true;
    // The plan as it is loaded again has the note still. Its answer comes after the pass, and after another window has gone through the copy.
    session.answers = false;
    first.close();
    first.start();
    await session.settle();
    const late = session.wire.filter(({ tab }) => tab === first);
    expect(late.map(({ asked }) => asked.what)).toEqual(["load"]);
    late.forEach((one) => { session.arrive(one); });
    session.act(pass);
    await session.open(PLAN);
    const others = (): Session["wire"] => session.wire.filter(({ tab }) => tab !== first);
    for (let round = 0; round < 3; round += 1) {
      others().forEach((one) => { session.arrive(one); });
      if (others().some(({ asked }) => asked.what === "state")) break;
      others().forEach((one) => { session.answer(one); });
      await session.settle();
    }
    session.wire.filter(({ tab }) => tab === first).forEach((one) => { session.answer(one); });
    await session.settle();
    expect(holding(session)).not.toEqual([]);
    others().forEach((one) => { session.answer(one); });
    await session.settle();
    expect(holding(session)).toEqual([]);
    session.answers = true;
    expect(first.offers).toEqual(["mine", "theirs"]);
    session.deviceAt(0).full = full;
    await first.press("theirs");
    await session.pass(5000);
    expect(holding(session)).toEqual([]);
    session.deviceAt(0).full = false;
    await first.change(moved(4, 2));
    await session.pass(5000);
    expect([stored(session), standing(session).room.pieces.length]).toEqual([false, 3]);
    allIsWell(session);
  });
});

describe("somebody who had the plan by its link alone, and is on the venue's team by the time a name went", () => {
  it("goes on with their work unasked, and the notes that they were not shown stay in the plan", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: "Vegan" }), piece(2, { label: NAME }), piece(3)), { owner: null })]));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(moved(3, 3));
    session.act(erasure);
    session.server = { ...session.server, staff: ["anna"] };
    await online(session, tab);
    await session.pass(5000);
    const [first, second, third] = standing(session).room.pieces;
    expect([tab.shown.words, tab.offers.includes("mine"), first?.notes, second?.label, third?.positionX]).toEqual(["Saved", false, "Vegan", "Erased", 3]);
    allIsWell(session);
  });
});

describe("what the device writes down for itself", () => {
  it("holds the words no more once the person has said that they go, nor does the version that is set aside after that", async () => {
    const { session, tab } = await askedAboutTheName();
    await tab.press("words-go");
    await session.pass(5000);
    expect(holding(session)).toEqual([]);
    if (tab.offers.includes("theirs")) await tab.press("theirs");
    await session.pass(61_000);
    await tab.reopen();
    expect(holding(session)).toEqual([]);
    allIsWell(session);
  });

  it("nor does what was written down beside nobody's work, once the device knows which words went", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1), piece(2)), { owner: null, secret: SECRET })], { staff: ["ben"] }));
    session.deviceAt(0).secrets.set(PLAN, SECRET);
    const made = await session.open(PLAN, { person: null });
    await offline(made);
    await made.change(moved(3));
    await session.pass(5000);
    made.close();
    await session.signIn(0, BEN);
    const his = await session.open(PLAN);
    await his.press("bring-along");
    await his.change(worded(1, { label: `Table of ${NAME}` }));
    await his.press("mine");
    await session.pass(5000);
    expect(stored(session)).toBe(true);
    session.act(erasure);
    await session.pass(61_000);
    if (his.offers.includes("reload")) await his.press("reload");
    await session.pass(5000);
    his.close();
    await session.signIn(0, OUT);
    await session.open(PLAN, { person: null });
    await session.pass(61_000);
    expect(holding(session).filter((key) => key.includes(NOBODY))).toEqual([]);
  });
});
