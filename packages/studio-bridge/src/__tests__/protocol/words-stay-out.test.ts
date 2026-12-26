import { describe, expect, it } from "vitest";
import { erasedFrom } from "../../core/protocol/removals.js";
import { NOBODY } from "../../core/records/scope.js";
import { added, documentOf, moved, piece, PLAN, planOf, worded } from "../../model/protocol/made-up.js";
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

/** A table has a name on it, and the other is moved with no connection. The name is erased, a colleague writes over it, and "Keep mine" is pressed: nobody can tell whether the words on the first table are the ones that went. */
async function askedAboutTheName(): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(serverWith([planOf(documentOf(piece(1, { label: NAME }), piece(2)))]));
  const tab = await session.open(PLAN);
  await offline(tab);
  await tab.change(moved(3, 2));
  session.act(erasure);
  session.act(topTable);
  await online(session, tab);
  await keepsMine(session, tab);
  expect([tab.offers, reads(tab).includes("Words on 1 piece")]).toEqual([["words-stay", "words-go"], true]);
  return { session, tab };
}

describe("a copy of words that are in doubt", () => {
  it("is asked about with the first once it has been written on, and goes with it: a note", async () => {
    const note = `${NAME}: nut allergy, vegan`;
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: `${NAME}: nut allergy` }), piece(2)))]));
    const tab = await session.open(PLAN);
    await tab.change(worded(1, { notes: note }));
    session.act(pass);
    await online(session, tab);
    await session.pass(5000);
    await tab.change(added(7, { notes: note }));
    await tab.change(worded(7, { notes: `${note}, by the window` }));
    await session.pass(5000);
    expect(reads(tab)).toContain("Words on 2 pieces");
    await tab.press("words-go");
    await session.pass(5000);
    expect([reads(tab).startsWith("Saved"), stored(session), holding(session)]).toEqual([true, false, []]);
    allIsWell(session);
  });

  it("the same of a name", async () => {
    const { session, tab } = await askedAboutTheName();
    await tab.change(added(7, { label: NAME }));
    await tab.change(worded(7, { label: `${NAME} 2` }));
    await keepsMine(session, tab);
    expect(reads(tab)).toContain("Words on 2 pieces");
    await tab.press("words-go");
    await keepsMine(session, tab);
    expect([stored(session), holding(session)]).toEqual([false, []]);
    allIsWell(session);
  });

  it("other words on another piece are not asked about, though the plan has a word in common with them", async () => {
    const { session, tab } = await askedAboutTheName();
    await tab.change(added(7, { label: "The Smith family" }));
    await keepsMine(session, tab);
    expect(reads(tab)).toContain("Words on 1 piece");
    await tab.press("words-go");
    await keepsMine(session, tab);
    expect(labelAt(session, 7)).toBe("The Smith family");
    allIsWell(session);
  });

  it("nor are words that the plan says of another table too", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: `${NAME}, head table` }), piece(2, { label: "Second head table" })))]));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(moved(3, 2));
    session.act(erasure);
    session.act(topTable);
    await online(session, tab);
    await keepsMine(session, tab);
    await tab.change(added(7, { label: "The third head table" }));
    await keepsMine(session, tab);
    expect(reads(tab)).toContain("Words on 1 piece");
    await tab.press("words-go");
    await keepsMine(session, tab);
    expect([labelAt(session, 7), stored(session)]).toEqual(["The third head table", false]);
    allIsWell(session);
  });
});

describe("what a person has written in place of words that are in doubt", () => {
  it("is their own: nothing is asked about any more, and \"Bride and groom\" is saved", async () => {
    const { session, tab } = await askedAboutTheName();
    await tab.change(worded(1, { label: "Bride and groom" }));
    await keepsMine(session, tab);
    expect([tab.offers.includes("words-go"), labelAt(session, 1)]).toEqual([false, "Bride and groom"]);
    allIsWell(session);
  });

  it("is in doubt again when an undo brings the old words back", async () => {
    const { session, tab } = await askedAboutTheName();
    tab.online = false;
    await tab.change(worded(1, { label: "Bride and groom" }));
    await tab.undo();
    await online(session, tab);
    await keepsMine(session, tab);
    expect([tab.offers.includes("words-go"), stored(session)]).toEqual([true, false]);
    allIsWell(session);
  });

  it.each([
    ["their own words are saved by then", worded(1, { label: "Bride and groom" })],
    ["they wrote what the colleague did, and the plan is as it was", (now: Parameters<ReturnType<typeof moved>>[0]) => moved(0, 2)(worded(1, { label: "Top table" })(now))],
  ] as const)("the same where %s", async (_what, change) => {
    const { session, tab } = await askedAboutTheName();
    await tab.change(change);
    await keepsMine(session, tab);
    await session.pass(61_000);
    expect(tab.shown.words).toBe("Saved");
    await tab.undo();
    await keepsMine(session, tab);
    expect([tab.offers.includes("words-go"), stored(session)]).toEqual([true, false]);
    allIsWell(session);
  });

  it("the same where a colleague has written the very same meanwhile", async () => {
    const { session, tab } = await askedAboutTheName();
    await offline(tab);
    const same = (now: Parameters<ReturnType<typeof moved>>[0]) => moved(5, 2)(worded(1, { label: "Bride and groom" })(now));
    session.act({ type: "colleague-saves", planId: PLAN, document: same(standing(session)) });
    await tab.change(same);
    await online(session, tab);
    await session.pass(61_000);
    expect([tab.shown.words, labelAt(session, 1)]).toEqual(["Saved", "Bride and groom"]);
    await tab.undo();
    await keepsMine(session, tab);
    expect([tab.offers.includes("words-go"), stored(session)]).toEqual([true, false]);
    allIsWell(session);
  });

  it("can go to a new plan with the rest of it, where the plan was deleted, and nothing is asked about words that are there no more", async () => {
    const { session, tab } = await askedAboutTheName();
    await offline(tab);
    await tab.change(worded(1, { label: "Bride and groom" }));
    session.act({ type: "delete", planId: PLAN });
    tab.online = true;
    await tab.page("online");
    await session.pass(66_000);
    expect([tab.offers.includes("keep-as-new-plan"), tab.offers.includes("words-go")]).toEqual([true, false]);
  });

  it("stays when a copy of the old words is taken out, and is not counted with it", async () => {
    const { session, tab } = await askedAboutTheName();
    await tab.change(added(7, { label: NAME }));
    await tab.change(worded(1, { label: "Bride and groom" }));
    await keepsMine(session, tab);
    expect(reads(tab)).toContain("Words on 1 piece");
    await tab.press("words-go");
    await keepsMine(session, tab);
    expect([labelAt(session, 1), stored(session), holding(session)]).toEqual(["Bride and groom", false, []]);
    allIsWell(session);
  });

  it("is all that the device holds once the page has been loaded again", async () => {
    const { session, tab } = await askedAboutTheName();
    await tab.change(worded(1, { label: "Bride and groom" }));
    await keepsMine(session, tab);
    await tab.reopen();
    await session.pass(5000);
    expect([tab.shown.words, holding(session)]).toEqual(["Saved", []]);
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
