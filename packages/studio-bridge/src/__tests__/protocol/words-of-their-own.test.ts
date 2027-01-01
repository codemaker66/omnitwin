import { describe, expect, it } from "vitest";
import { findIn, readsAsAName, soughtIn } from "../../core/protocol/people.js";
import { added, annasPlan, documentOf, moved, piece, PLAN, planOf, worded, type Change } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import type { ActionId } from "../../ports/studio-surface.js";
import { allIsWell, place, reads, standing } from "./at-the-page.js";

// What a person has written stays theirs when somebody is erased from the plan, or when its notes are taken out: only the
// name goes, or only the notes, and nobody is asked where the plan tells it by itself (contract 4.6, steps 1 to 3).

const NAME = "Mary Smith";
const FAMILIES = ["Adams", "Brown", "Clark", "Davis", "Evans", "Fraser", "Grant", "Hughes", "Innes", "Jones", "Kerr", "Lamont"];
type Piece = ReturnType<typeof piece>;
type Act = Parameters<Session["act"]>[0];

const erased = { type: "erasure", planId: PLAN, name: NAME } as const;
const notesDay = { type: "retention-pass", planId: PLAN } as const;
const colleague = (...pieces: readonly Piece[]): Act => ({ type: "colleague-saves", planId: PLAN, document: documentOf(...pieces) });
const labelled = (count: number, label: string): Piece => piece(count, { label });
const planWith = (...pieces: readonly Piece[]): Session => new Session(serverWith([planOf(documentOf(...pieces))]));

const at = (session: Session, count: number): Piece | undefined => standing(session).room.pieces.find(({ id }) => id === piece(count).id);
const label = (session: Session, count: number): string | null => at(session, count)?.label ?? null;
const stored = (session: Session): boolean => JSON.stringify(standing(session)).includes(NAME);

async function offline(tab: Tab): Promise<void> {
  tab.online = false;
  await tab.page("offline");
}
/** What the page asks of them, one after the other: a reload, what becomes of the words, and whose version stays. Whether it asked about words, and what it said then. */
async function answers(session: Session, tab: Tab): Promise<{ readonly asked: boolean; readonly said: string }> {
  await session.pass(5000);
  if (tab.offers.includes("reload")) await tab.press("reload");
  await session.pass(5000);
  const [asked, said] = [tab.offers.includes("words-go"), reads(tab)];
  if (asked) await tab.press("words-go");
  await session.pass(5000);
  if (tab.offers.includes("mine")) await tab.press("mine");
  await session.pass(5000);
  return { asked, said };
}
/** Anna makes these changes with no connection, and this happens to the plan meanwhile. She is back, answers with "Take them out" where she is asked, and keeps her own work. */
async function meanwhile(session: Session, changes: readonly Change[], acts: readonly Act[]): Promise<{ readonly tab: Tab; readonly asked: boolean; readonly said: string }> {
  const tab = await session.open(PLAN);
  await offline(tab);
  for (const change of changes) await tab.change(change);
  for (const act of acts) session.act(act);
  tab.online = true;
  await tab.page("online");
  const answered = await answers(session, tab);
  expect(tab.shown.words).toBe("Saved");
  allIsWell(session);
  return { tab, ...answered };
}

describe("the guest whose table she is working on is erased", () => {
  it.each([
    ["she has written behind the name", NAME, `${NAME}: severe nut allergy, EpiPen`, "Erased: severe nut allergy, EpiPen"],
    ["the guest has cancelled, and the table is somebody else's now", NAME, "Tom Reid", "Tom Reid"],
    ["a word before the name", NAME, `Granny ${NAME}`, "Granny Erased"],
    ["behind other words", `${NAME}: nut allergy`, `${NAME}: nut allergy, ramp`, "Erased: nut allergy, ramp"],
  ])("%s: only the name goes, and nobody is asked", async (_what, before, mine, right) => {
    const session = planWith(labelled(1, before), piece(2));
    const { asked } = await meanwhile(session, [worded(1, { label: mine })], [erased]);
    expect([asked, label(session, 1)]).toEqual([false, right]);
  });

  it.each([[`${NAME}: nut allergy`, "Erased: nut allergy"], ["Tom Reid: nut allergy", "Tom Reid: nut allergy"]])("nor where a colleague has added a table since: “%s”", async (mine, right) => {
    const session = planWith(labelled(1, NAME), piece(2));
    const { asked } = await meanwhile(session, [worded(1, { label: mine })], [erased, { type: "colleague-adds", planId: PLAN, piece: piece(9) }]);
    expect([asked, label(session, 1)]).toEqual([false, right]);
  });

  it("nor about a label that the plan has on another table still, though a colleague has renamed hers", async () => {
    const session = planWith(labelled(1, "Kerr Family"), labelled(2, "Kerr Family"), labelled(3, NAME), piece(4));
    const { asked } = await meanwhile(session, [moved(3, 4)], [erased, colleague(labelled(1, "Top table"), labelled(2, "Kerr Family"), labelled(3, "Erased"), piece(4))]);
    expect([asked, label(session, 1)]).toEqual([false, "Kerr Family"]);
  });

  it.each(["by the window", "Dundee"])("nor about words that her label and the colleague's both have from the old one: “%s”", async (words) => {
    const session = planWith(labelled(1, `${NAME}, ${words}`), piece(2));
    const { asked } = await meanwhile(session, [worded(1, { label: `Anna Kerr, ${words}` })], [colleague(labelled(1, `Tom Reid, ${words}`), piece(2)), erased]);
    expect([asked, label(session, 1)]).toEqual([false, `Anna Kerr, ${words}`]);
  });

  it("nor about a name that she has written where somebody had been erased before", async () => {
    const session = planWith(labelled(1, "Erased"), labelled(2, NAME));
    const { asked } = await meanwhile(session, [worded(1, { label: "Ann Brown" })], [erased, { type: "colleague-adds", planId: PLAN, piece: piece(9) }]);
    expect([asked, label(session, 1)]).toEqual([false, "Ann Brown"]);
  });

  it("nor about another table's label that she has put on this one: it reads there as the plan does, without the guest", async () => {
    const both = `${NAME}, Tom Reid, Anna`;
    const session = planWith(labelled(1, "Anna Kerr"), labelled(2, both), piece(3));
    const { asked } = await meanwhile(session, [worded(1, { label: both })], [erased, colleague(labelled(1, "Top table"), labelled(2, "Erased, Tom Reid, Anna"), piece(3))]);
    expect([asked, label(session, 1)]).toEqual([false, "Erased, Tom Reid, Anna"]);
  });

  it("nor with the connection there, a moment before her words are saved", async () => {
    const session = planWith(labelled(1, NAME), piece(2));
    const tab = await session.open(PLAN);
    await tab.change(moved(3, 2));
    await session.pass(10_000);
    session.act(erased);
    await tab.change(worded(1, { label: `${NAME}, wheelchair` }));
    expect([(await answers(session, tab)).asked, label(session, 1)]).toEqual([false, "Erased, wheelchair"]);
    allIsWell(session);
  });

  it.each([
    ["her label was saved once before", `${NAME}: nut allergy`, `${NAME}: nut allergy, ramp`, `${NAME}: nut allergy, ramp, high chair`, "Erased: nut allergy, ramp, high chair"],
    ["nobody is named in it, and the guest sat elsewhere", "Dundee group", "Dundee group, 8 seats", "Dundee group, 8 seats, ramp", "Dundee group, 8 seats, ramp"],
  ])("%s: the rest of it stays", async (_what, first, second, third, right) => {
    const session = planWith(labelled(1, first), labelled(2, NAME));
    const tab = await session.open(PLAN);
    await tab.change(worded(1, { label: second }));
    await session.pass(10_000);
    await offline(tab);
    await tab.change(worded(1, { label: third }));
    session.act(erased);
    tab.online = true;
    await tab.page("online");
    expect([(await answers(session, tab)).asked, label(session, 1)]).toEqual([false, right]);
    allIsWell(session);
  });
});

describe("her own words, where she is asked", () => {
  it("are named among twelve texts that are in doubt", async () => {
    const tables = Array.from(FAMILIES, (family, index) => labelled(index + 1, index === 0 ? NAME : `Family ${family}`));
    const session = planWith(...tables);
    const { said } = await meanwhile(session, [worded(12, { label: "Family Lamont: Tom has a nut allergy" })], [erased, colleague(...Array.from(FAMILIES, (_family, index) => labelled(index + 1, `Red ${String(index + 1)}`)))]);
    expect([said.includes("“Family Lamont”"), label(session, 12)]).toEqual([true, "Erased: Tom has a nut allergy"]);
  });

  it("are named, each of them, when the notes of the plan are taken out", async () => {
    const session = planWith(...Array.from(FAMILIES, (_family, index) => piece(index + 1, { notes: `Allergy of guest ${String(index + 1)}` })));
    const { said } = await meanwhile(session, Array.from(FAMILIES, (family, index) => worded(index + 1, { notes: `Allergy of guest ${String(index + 1)}, told Chef ${family}` })), [notesDay]);
    expect(FAMILIES.filter((family) => !said.includes(`told Chef ${family}”`))).toEqual([]);
  });

  it("lose the one who may have gone, and not the first name of somebody whom the plan still has", async () => {
    const session = planWith(labelled(1, `${NAME}, Tom Reid`), labelled(2, "Tom Reid"), piece(3));
    await meanwhile(session, [added(7, { label: `${NAME}, Tom Reid: nut allergy` })], [erased, colleague(labelled(1, "Top table"), labelled(2, "Tom Reid"), piece(3))]);
    expect(label(session, 7)).toBe("Erased, Tom Reid: nut allergy");
  });
});

describe("the notes of the plan are taken out", () => {
  it.each([
    ["the name of a guest whom a note spoke of", `${NAME}: nut allergy`, NAME],
    ["that name with more beside it", `${NAME}: nut allergy`, `${NAME} and family`],
    ["the words of a note", "By the window", "By the window"],
    ["an address that a note had", "Write to mary@example.test", "Mary, mary@example.test"],
  ])("a label with %s is no note: it stays, and nobody is asked", async (_what, note, mine) => {
    const session = planWith(piece(1, { notes: note }), piece(2));
    const { asked } = await meanwhile(session, [added(7, { label: mine })], [notesDay]);
    expect([asked, label(session, 7), at(session, 1)?.notes]).toEqual([false, mine, undefined]);
  });

  it("a note of hers names somebody whom she has seated where a colleague's table reads “Erased”: only notes went, so it stays", async () => {
    const session = planWith(piece(1), piece(2, { notes: "By the window" }), labelled(3, NAME));
    session.act(erased);
    const { asked } = await meanwhile(session, [worded(1, { label: "Ann Brown" }), added(7, { notes: "Ann Brown: nut allergy" })], [colleague(labelled(1, "Erased"), piece(2, { notes: "By the window" }), labelled(3, "Erased")), notesDay]);
    expect([asked, label(session, 1), at(session, 7)?.notes]).toEqual([false, "Ann Brown", "Ann Brown: nut allergy"]);
  });

  it("and a guest is erased as well: then nobody can tell, and she is asked", async () => {
    const { asked } = await meanwhile(planWith(piece(1, { notes: `${NAME}: nut allergy` }), piece(2)), [added(7, { label: `${NAME} and family` })], [erased, notesDay]);
    expect(asked).toBe(true);
  });
});

describe("a colleague had written the guest's name over another text", () => {
  it.each(["with the next version", "in the older planner"])("%s: tables of the same name elsewhere keep theirs", async (how) => {
    const session = planWith(labelled(1, "Family table"), labelled(2, "Family table"), labelled(3, "Family table"), piece(4));
    const over: Act = how === "in the older planner" ? { type: "older-route-writes", planId: PLAN, movesRevision: false, label: NAME } : colleague(labelled(1, NAME), labelled(2, "Family table"), labelled(3, "Family table"), piece(4));
    await meanwhile(session, [moved(3, 4)], [over, erased]);
    expect([label(session, 2), label(session, 3)]).toEqual(["Family table", "Family table"]);
  });

  it.each([`Granny ${NAME}`, `VIP: ${NAME}`, `${NAME} (bride)`, `${NAME} - the bride`, `${NAME}; Tom`, `${NAME}: mary@example.test`, `Table of ${NAME}`])("over “%s”, which had it already: it is known for the name, and stays out of what she has added", async (before) => {
    const session = planWith(labelled(1, before), piece(2));
    await meanwhile(session, [added(7, { label: `${NAME}: nut allergy` })], [colleague(labelled(1, NAME), piece(2)), erased]);
    expect([stored(session), label(session, 7)]).toEqual([false, "Erased: nut allergy"]);
  });

  it.each([
    ["she has only moved a table", NAME, moved(3, 3), false],
    ["she has written it with more on another", NAME, added(7, { label: `${NAME}: nut allergy` }), true],
    ["she has written it with more, as the colleague has", `${NAME}: ramp`, added(7, { label: `${NAME}: nut allergy` }), true],
  ] as const)("on another table after the erasure, and %s: her older copy puts nobody back unasked", async (_what, again, change, asks) => {
    const session = planWith(labelled(1, NAME), piece(2), piece(3));
    const { asked } = await meanwhile(session, [change], [erased, colleague(labelled(1, "Erased"), labelled(2, again), piece(3))]);
    expect([asked, String(label(session, 1)).includes(NAME), String(label(session, 7)).includes(NAME)]).toEqual([asks, false, false]);
  });
});

describe("the site's data is cleared while a save is on its way", () => {
  it.each([false, true])("the save is taken in, or sent again when its answer is lost (%s)", async (lost) => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(2000);
    session.deviceAt(0).kept.clear();
    session.deviceAt(0).large.clear();
    if (lost) for (const save of session.wire) session.lose(save, "failed");
    await session.settle();
    session.answers = true;
    await session.pass(100_000);
    expect(place(session)).toBe(3);
  });
});

describe("\"They stay\", on a plan that is gone or somebody else's by now", () => {
  it.each(["deleted", "claimed"] as const)("%s: the page goes on saying so, and does not say in between that the plan was changed", async (what) => {
    const session = planWith(labelled(1, NAME), piece(2));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(moved(3, 2));
    session.act(erased);
    session.act({ type: "older-route-writes", planId: PLAN, movesRevision: true, label: "Top table" });
    tab.online = true;
    await tab.page("online");
    await session.pass(5000);
    if (tab.offers.includes("reload")) await tab.press("reload");
    await session.pass(5000);
    session.act(what === "deleted" ? { type: "delete", planId: PLAN } : { type: "claim", planId: PLAN, by: "ben" });
    await session.pass(65_000);
    const before = tab.shown.words;
    await tab.press("words-stay");
    const after: string[] = [];
    for (const wait of [1000, 10_000, 30_000, 25_000]) {
      await session.pass(wait);
      after.push(reads(tab));
    }
    expect([tab.shown.words, after.filter((line) => line.includes("This plan was changed"))]).toEqual([before, []]);
    allIsWell(session);
  });
});

const TOM = "Tom Reid";
const tomToo = { type: "erasure", planId: PLAN, name: TOM } as const;
const isIn = (session: Session, name: string): boolean => JSON.stringify(standing(session)).includes(name);
const back = async (session: Session, tab: Tab): Promise<void> => {
  tab.online = true;
  await tab.page("online");
  await session.pass(5000);
};
/** The page is loaded again where it offers that. */
const again = async (session: Session, tab: Tab): Promise<void> => {
  if (tab.offers.includes("reload")) await tab.press("reload");
  await session.pass(5000);
};
const presses = async (session: Session, tab: Tab, ...actions: readonly ActionId[]): Promise<void> => {
  for (const action of actions) if (tab.offers.includes(action)) {
    await tab.press(action);
    await session.pass(5000);
  }
};
/** The second one goes too, and the page hears of it and is loaded again. */
const goes = async (session: Session, tab: Tab): Promise<void> => {
  session.act(tomToo);
  await session.pass(70_000);
  await again(session, tab);
};

describe("two guests are erased, one after the other, before her work is saved", () => {
  it.each<[readonly ActionId[]]>([[[]], [["words-go"]], [["words-stay"]]])("a colleague had seated him somewhere else by then, and she had answered %j: she is asked about him", async (answered) => {
    const session = planWith(labelled(1, `${NAME}, ${TOM}`), piece(2), piece(3));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(added(7, { label: `${TOM}: nut allergy` }));
    session.act(colleague(labelled(1, "Top table"), labelled(2, TOM), piece(3)));
    session.act(erased);
    await back(session, tab);
    await again(session, tab);
    await presses(session, tab, ...answered);
    await goes(session, tab);
    expect([tab.offers.includes("words-go"), reads(tab).includes(`“${TOM}”`)]).toEqual([true, true]);
    await presses(session, tab, "words-go", "mine");
    expect([tab.shown.words, label(session, 7), isIn(session, TOM)]).toEqual(["Saved", "Erased: nut allergy", false]);
    allIsWell(session);
  });

  it("with nothing that she could be asked about the first time", async () => {
    const session = planWith(labelled(1, NAME), piece(2), piece(3));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(added(7, { label: `${TOM}: nut allergy` }));
    session.act(colleague(labelled(1, NAME), labelled(2, TOM), piece(3)));
    session.act(erased);
    await back(session, tab);
    await again(session, tab);
    expect(tab.offers.includes("words-go")).toBe(false);
    await goes(session, tab);
    expect(tab.offers.includes("words-go")).toBe(true);
    await presses(session, tab, "words-go", "mine");
    expect([tab.shown.words, label(session, 7), isIn(session, TOM)]).toEqual(["Saved", "Erased: nut allergy", false]);
    allIsWell(session);
  });

  it("she had said rightly that he stays: he goes only now, and she is asked once more", async () => {
    const session = planWith(labelled(1, TOM), labelled(2, NAME), piece(3));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(moved(3, 3));
    session.act(colleague(labelled(1, "Top table"), labelled(2, NAME), piece(3)));
    session.act(erased);
    await back(session, tab);
    await again(session, tab);
    await presses(session, tab, "words-stay");
    expect(tab.offers.includes("words-go")).toBe(false);
    await goes(session, tab);
    expect(tab.offers.includes("words-go")).toBe(true);
    await presses(session, tab, "words-go", "mine");
    expect([tab.shown.words, isIn(session, TOM)]).toEqual(["Saved", false]);
    allIsWell(session);
  });

  it("they stood with a dash between them: both go, and nothing of either is left", async () => {
    const session = planWith(labelled(1, `${NAME} - ${TOM}`), labelled(2, NAME), piece(3));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(added(7, { label: `${NAME} - ${TOM}: 8 seats` }));
    session.act(colleague(labelled(1, "Top table"), labelled(2, NAME), piece(3)));
    session.act(tomToo);
    await back(session, tab);
    await again(session, tab);
    session.act(erased);
    await session.pass(70_000);
    await again(session, tab);
    await presses(session, tab, "words-go", "mine");
    expect([tab.shown.words, label(session, 7)]).toEqual(["Saved", "Erased - Erased: 8 seats"]);
    allIsWell(session);
  });
});

describe("a colleague has written a guest's name in the plan since she opened it, and the guest is erased before her work is saved", () => {
  /** She puts in a table for him with no connection, a colleague seats him elsewhere, and she is back and has the choice. */
  const beforeTheChoice = async (): Promise<{ readonly session: Session; readonly tab: Tab }> => {
    const session = planWith(piece(1), piece(2), piece(3));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(added(7, { label: `${TOM}: nut allergy` }));
    session.act(colleague(piece(1), labelled(2, TOM), piece(3)));
    await back(session, tab);
    expect(tab.offers).toEqual(["mine", "theirs"]);
    return { session, tab };
  };
  const goesWithHim = async (session: Session, tab: Tab): Promise<void> => {
    await presses(session, tab, "words-go", "mine");
    expect([tab.shown.words, label(session, 7), isIn(session, TOM)]).toEqual(["Saved", "Erased: nut allergy", false]);
    allIsWell(session);
  };

  it("while the page asks whose version stays: she is asked about him first", async () => {
    const { session, tab } = await beforeTheChoice();
    await goes(session, tab);
    expect([tab.offers.includes("words-go"), reads(tab).includes(`“${TOM}”`)]).toEqual([true, true]);
    await goesWithHim(session, tab);
  });

  it.each([[0, "at once"], [70_000, "once the page has heard of it"]])("after she took the plan's version, and she brings hers back %i ms later, %s", async (wait) => {
    const { session, tab } = await beforeTheChoice();
    await presses(session, tab, "theirs");
    session.act(tomToo);
    await session.pass(wait);
    await presses(session, tab, "restore");
    await again(session, tab);
    expect(tab.offers.includes("words-go")).toBe(true);
    await goesWithHim(session, tab);
  });
});

describe("somebody of a longer name is in the plan, with the name of the guest who was erased in it", () => {
  const LEE = "Ann Lee";
  it.each([
    ["on the table that she had herself", labelled(1, "Top table"), piece(3)],
    ["and another table still reads “Erased” for her", labelled(1, "Top table"), labelled(3, "Erased")],
  ] as const)("a colleague has written it since, %s: she is asked about the guest all the same", async (_how, first, third) => {
    const session = planWith(labelled(1, LEE), piece(2), piece(3));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(added(7, { label: `${LEE}: nut allergy` }));
    session.act({ type: "erasure", planId: PLAN, name: LEE });
    session.act(colleague(first, labelled(2, `Mary ${LEE}`), third));
    await back(session, tab);
    await again(session, tab);
    expect([tab.offers.includes("words-go"), reads(tab).includes(`“${LEE}”`)]).toEqual([true, true]);
    await presses(session, tab, "words-go", "mine");
    // "Keep mine" is her whole version: the colleague's table of the longer name is not in it.
    expect([tab.shown.words, label(session, 1), label(session, 7), isIn(session, LEE)]).toEqual(["Saved", "Top table", "Erased: nut allergy", false]);
    allIsWell(session);
  });

  it("she has written of the longer one too: only the guest goes", () => {
    const sought = soughtIn([LEE], [], [`Mary ${LEE}`]);
    expect(findIn(`Mary ${LEE}: vegan`, sought)).toBeNull();
    expect(findIn(`${LEE}: nut allergy`, sought)?.rest).toBe("Erased: nut allergy");
    expect(findIn(`${LEE}: nut allergy`, soughtIn([LEE], [], [`${LEE}, Tom Reid`]))).toBeNull();
    expect(findIn(`${LEE}: nut allergy`, soughtIn([LEE], [], [`Bride ${LEE}`]))).toBeNull();
  });
});

const [SAVED, HERS] = ["Saved", "Erased: nut allergy"];
/** She puts in table 7 with no connection, all this happens to the plan meanwhile, and she is back with the page loaded again. */
const sheAdds = async (session: Session, mine: string, acts: readonly Act[]): Promise<Tab> => {
  const tab = await session.open(PLAN);
  await offline(tab);
  await tab.change(added(7, { label: mine }));
  for (const act of acts) session.act(act);
  await back(session, tab);
  await again(session, tab);
  return tab;
};

describe("somebody is erased, and the plan names another guest still, in its own way", () => {
  it.each([
    ["with a word before the name", [labelled(1, NAME)], NAME, [labelled(1, TOM), labelled(2, `Cousin ${NAME}`)], tomToo],
    ["with another name behind it", [labelled(1, NAME)], NAME, [labelled(1, TOM), labelled(2, `${NAME} Jones`)], tomToo],
    ["by the door", [labelled(1, NAME)], NAME, [labelled(1, TOM), labelled(2, `${NAME}, by the door`)], tomToo],
    ["beside the one who was erased", [labelled(1, TOM), labelled(2, `${NAME}, ${TOM}`)], TOM, [labelled(1, NAME), labelled(2, `${NAME}, ${TOM}`)], erased],
    ["with a number", [labelled(1, "Ann Lee 07700 900123")], "Ann Lee 07700 900123", [labelled(1, TOM), labelled(2, "Ann Lee 07700 900123, ramp")], tomToo],
  ] as const)("%s: her words about that guest do not go unasked", async (_how, before, guest, then, act) => {
    const session = planWith(...before);
    const tab = await sheAdds(session, `${guest}: nut allergy`, [colleague(...then), act]);
    const asked = tab.offers.includes("words-go");
    await presses(session, tab, asked ? "words-stay" : "mine", "mine");
    expect([tab.shown.words, label(session, 7)]).toEqual([SAVED, `${guest}: nut allergy`]);
    allIsWell(session);
  });

  it.each([
    ["with a title", [labelled(1, TOM), labelled(2, NAME)], `${TOM}: nut allergy`, [labelled(1, `Dr ${TOM}`), labelled(2, NAME)]],
    ["beside the one who was erased", [labelled(1, TOM), labelled(2, `${NAME}, ${TOM}`)], "by the window", [labelled(1, "Top table"), labelled(2, `${NAME}, ${TOM}`)]],
    ["after a comma", [labelled(1, TOM), labelled(2, NAME)], `${TOM}: nut allergy`, [labelled(1, `${TOM}, by the door`), labelled(2, NAME)]],
    ["by a number behind a name", [labelled(1, TOM), labelled(2, NAME), labelled(3, "07700 900123")], "ring 07700 900123", [labelled(1, `${TOM} 07700 900123`), labelled(2, NAME), labelled(3, "Top table")]],
  ] as const)("%s: she is not asked about that guest", async (_how, before, mine, then) => {
    const session = planWith(...before);
    const tab = await sheAdds(session, mine, [colleague(...then), erased]);
    expect(tab.offers.includes("words-go")).toBe(false);
    await presses(session, tab, "mine");
    expect([tab.shown.words, label(session, 7)]).toEqual([SAVED, mine]);
    allIsWell(session);
  });
});

describe("a plan with a thousand guests, and a colleague has written behind every one of them", () => {
  it("holds nothing up when one is erased, and asks about nobody else", async () => {
    const letters = (count: number): string => String.fromCharCode(97 + Math.floor(count / 26), 97 + (count % 26));
    const guest = (count: number): string => (count === 0 ? NAME : `Guest${letters(count % 100)} Kerr${letters(Math.floor(count / 100))}`);
    const all = (behind: string): readonly Piece[] => Array.from({ length: 999 }, (_, count) => labelled(count + 1, `${guest(count)}${behind}`));
    const session = planWith(...all(""));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(moved(3, 5));
    session.act(colleague(...all(", by the door")));
    session.act(erased);
    const from = performance.now();
    await back(session, tab);
    await again(session, tab);
    // A slow machine is given its time: with the whole plan read again for each name it took far longer than this.
    expect(performance.now() - from).toBeLessThan(4000);
    expect(reads(tab)).toContain(`Words on 1 piece may have been removed from this plan for privacy: “${NAME}”.`);
  });
});

describe("a longer name that a colleague has written since keeps nobody who was erased", () => {
  it.each([["Ann Lee", "Ann Lee-Smith"], ["Ann Lee", "Mary-Ann Lee"], ["Ann Lee", "Ann Lee van Dyke"], ["Ann Lee", "Ann Lee J Fraser"], ["Maria Garcia", "Maria Garcia de la Cruz"], ["Ann Lee", "Erased, beside Ann Lee Fraser"]])("%s, and %s: she is asked", async (gone, longer) => {
    const session = planWith(labelled(1, gone), piece(2), piece(3));
    const tab = await sheAdds(session, `${gone}: nut allergy`, [{ type: "erasure", planId: PLAN, name: gone }, colleague(labelled(1, "Top table"), labelled(2, longer), piece(3))]);
    expect(tab.offers.includes("words-go")).toBe(true);
    await presses(session, tab, "words-go", "mine");
    expect([tab.shown.words, label(session, 7), isIn(session, gone)]).toEqual([SAVED, HERS, false]);
    allIsWell(session);
  });

  it("two people with a dash and no room between them are two", () => {
    expect(findIn("Ann Lee: nut allergy", soughtIn(["Ann Lee"], [], [`Ann Lee–${TOM}`]))).toBeNull();
  });
});

describe("the page has read of a guest, and the guest is erased before her work is saved", () => {
  const seated = colleague(labelled(1, NAME), labelled(2, TOM));
  const herTable = added(7, { label: `${TOM}: nut allergy` });
  const goesWithHim = async (session: Session, tab: Tab): Promise<void> => {
    expect([tab.offers.includes("words-go"), reads(tab).includes(`“${TOM}”`)]).toEqual([true, true]);
    await presses(session, tab, "words-go", "mine");
    expect([tab.shown.words, label(session, 7), isIn(session, TOM)]).toEqual([SAVED, HERS, false]);
    allIsWell(session);
  };

  it("it had offered the newer version, and she put in his table without it", async () => {
    const session = planWith(labelled(1, NAME), piece(2));
    const tab = await session.open(PLAN);
    session.act(seated);
    await session.pass(70_000);
    await offline(tab);
    await tab.change(herTable);
    session.act(tomToo);
    await back(session, tab);
    await again(session, tab);
    await goesWithHim(session, tab);
  });

  it("it had said that words were removed, and he goes too before she has loaded it again", async () => {
    const session = planWith(labelled(1, NAME), piece(2));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(herTable);
    session.act(seated);
    session.act(erased);
    await back(session, tab);
    session.act(tomToo);
    await again(session, tab);
    await goesWithHim(session, tab);
  });

  it("he was seated only after her version was set aside, and she brings it back on the open page", async () => {
    const session = planWith(labelled(1, NAME), piece(2));
    const tab = await sheAdds(session, `${TOM}: nut allergy`, [colleague(labelled(1, NAME), labelled(2, "Top table"))]);
    await presses(session, tab, "theirs");
    session.act(seated);
    await session.pass(70_000);
    await again(session, tab);
    session.act(tomToo);
    await presses(session, tab, "restore");
    await again(session, tab);
    await goesWithHim(session, tab);
  });
});

describe("a colleague's text stood where she has written something else", () => {
  it.each([
    ["with everyday words in common", "Flowers by the door", `${TOM} by the door`, false],
    ["with a kind of meal and a number in common", "Vegetarian table for 8", `${TOM}, vegetarian, 8`, false],
    ["with a surname in common", "Reid party", TOM, true],
  ])("%s: whether she is asked about hers once it is gone and somebody is erased", async (_how, hers, theirs, asks) => {
    const session = planWith(labelled(1, NAME), piece(2));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(worded(2, { label: hers }));
    session.act(colleague(labelled(1, NAME), labelled(2, theirs)));
    await back(session, tab);
    session.act(colleague(labelled(1, NAME), labelled(2, "Top table")));
    session.act(erased);
    await session.pass(70_000);
    await again(session, tab);
    expect(tab.offers.includes("words-go")).toBe(asks);
    await presses(session, tab, "words-stay", "mine");
    expect([tab.shown.words, label(session, 2)]).toEqual([SAVED, hers]);
    allIsWell(session);
  });
});

describe("the words that go with one answer", () => {
  it.each(["Ann Lee", TOM])("are no more than a name when they had said that he stays, and %s is erased next", async (next) => {
    const session = planWith(labelled(1, TOM), labelled(2, NAME), labelled(3, "Ann Lee"));
    const tab = await sheAdds(session, `${TOM}: nut allergy`, [colleague(labelled(1, "Top table"), labelled(2, NAME), labelled(3, "Ann Lee")), erased]);
    await presses(session, tab, "words-stay");
    session.act({ type: "erasure", planId: PLAN, name: next });
    await session.pass(70_000);
    await again(session, tab);
    await presses(session, tab, "words-go", "mine");
    expect([tab.shown.words, label(session, 7)]).toEqual([SAVED, HERS]);
    allIsWell(session);
  });

  it("are his name on every table of hers, where both had seated him on the same one", async () => {
    const session = planWith(piece(1), piece(2));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(worded(1, { label: TOM }));
    await tab.change(added(7, { label: `High chair for ${TOM}` }));
    session.act(colleague(labelled(1, TOM), piece(2)));
    session.act(tomToo);
    await back(session, tab);
    await again(session, tab);
    expect(reads(tab)).toContain("on 2 pieces");
    await presses(session, tab, "words-go", "mine");
    expect([tab.shown.words, label(session, 7), isIn(session, TOM)]).toEqual([SAVED, "High chair for Erased", false]);
    allIsWell(session);
  });
});

describe("a guest whose table a colleague has given away before the guest is erased", () => {
  it.each(["Maria de la Cruz", "Rhys ap Thomas", "Mary van 't Hoff"])("%s: she is asked about the name at another table of hers, and it goes", async (name) => {
    const session = planWith(labelled(1, name), piece(2));
    const { asked } = await meanwhile(session, [worded(2, { label: `High chair for ${name}` })], [colleague(labelled(1, "Top table"), piece(2)), { type: "erasure", planId: PLAN, name }]);
    expect([asked, label(session, 2)]).toEqual([true, "High chair for Erased"]);
  });
});

it("two guests side by side are erased, and one has a name of two words that plans are full of: she is asked about that one at another table of hers, and it goes", async () => {
  const session = planWith(labelled(1, `${NAME}, Sunday White`), piece(2));
  const { asked } = await meanwhile(session, [worded(2, { label: "High chair for Sunday White" })], [erased, { type: "erasure", planId: PLAN, name: "Sunday White" }]);
  expect([asked, label(session, 1), label(session, 2)]).toEqual([true, "Erased", "High chair for Erased"]);
});

describe("what she has written behind the name of a guest who is erased", () => {
  const moved3 = piece(3, { positionX: 3 });

  it.each(["nut allergy", "vegetarian, gluten free", "by the window"])("“%s”, and the same behind another guest's name: nobody took that away, she is not asked, and both keep it", async (need) => {
    const session = planWith(labelled(1, NAME), labelled(2, TOM), piece(3));
    const { asked } = await meanwhile(session, [worded(1, { label: `${NAME}: ${need}` }), worded(2, { label: `${TOM}: ${need}` })], [colleague(labelled(1, NAME), labelled(2, TOM), moved3), erased]);
    expect([asked, label(session, 1), label(session, 2)]).toEqual([false, `Erased: ${need}`, `${TOM}: ${need}`]);
  });

  it.each([
    [`${NAME}, haggis and neeps`, "Buffet: haggis and neeps", "Erased, haggis and neeps"],
    [`Wheelchair space: ${NAME}`, `Wheelchair space: ${TOM}`, "Wheelchair space: Erased"],
  ])("“%s”, and at another table “%s”: she is not asked, and only the name goes", async (first, second, left) => {
    const session = planWith(labelled(1, NAME), labelled(2, TOM), piece(3));
    const { asked } = await meanwhile(session, [worded(1, { label: first }), worded(2, { label: second })], [colleague(labelled(1, NAME), labelled(2, TOM), moved3), erased]);
    expect([asked, label(session, 1), label(session, 2)]).toEqual([false, left, second]);
  });

  it.each(["nut allergy", "gluten free"])("“%s” stood behind the erased guest's name in the plan too, and a colleague has taken it out: behind another guest's name nobody took it away", async (need) => {
    const session = planWith(labelled(1, `${NAME}, ${need}`), labelled(2, TOM), piece(3));
    const { asked } = await meanwhile(session, [worded(2, { label: `${TOM}: ${need}` })], [colleague(labelled(1, NAME), labelled(2, TOM), moved3), erased]);
    expect([asked, label(session, 1), label(session, 2)]).toEqual([false, "Erased", `${TOM}: ${need}`]);
  });

  it("another guest's note says just what stands behind the name: it stays, and she is not asked", async () => {
    const session = planWith(labelled(1, NAME), labelled(2, TOM), piece(3));
    const { asked } = await meanwhile(session, [worded(1, { label: `${NAME}: severe nut allergy, EpiPen` }), worded(2, { notes: "Severe nut allergy, EpiPen" })], [colleague(labelled(1, NAME), labelled(2, TOM), moved3), erased]);
    expect([asked, label(session, 1), standing(session).room.pieces[1]?.notes]).toEqual([false, "Erased: severe nut allergy, EpiPen", "Severe nut allergy, EpiPen"]);
  });

  it.each([`${TOM} & Plus One`, `Top Table & ${TOM}`, `${TOM}, tom@example.test, nut allergy`])("a colleague has seated that guest there as well, by the name alone, and she has “%s”: she is asked, and the guest does not go back, there or at another table", async (hers) => {
    const session = planWith(piece(1), piece(2), piece(3));
    const { asked } = await meanwhile(session, [worded(1, { label: hers }), worded(2, { label: `High chair for ${TOM}` })], [colleague(labelled(1, TOM), piece(2), piece(3)), tomToo]);
    expect([asked, label(session, 2)]).toEqual([true, "High chair for Erased"]);
    expect(JSON.stringify(standing(session))).not.toMatch(/Tom Reid|tom@example/u);
  });

  it("with the connection there: she has only left “Changed elsewhere” for later", async () => {
    const session = planWith(labelled(1, NAME), labelled(2, TOM), piece(3));
    const tab = await session.open(PLAN);
    session.act(colleague(labelled(1, NAME), labelled(2, TOM), moved3));
    await tab.change(worded(1, { label: `${NAME}: nut allergy` }));
    await tab.change(worded(2, { label: `${TOM}: nut allergy` }));
    await session.pass(10_000);
    expect(tab.offers).toEqual(["mine", "theirs"]);
    session.act(erased);
    await session.pass(120_000);
    const { asked } = await answers(session, tab);
    expect([asked, tab.shown.words, label(session, 2)]).toEqual([false, SAVED, `${TOM}: nut allergy`]);
    allIsWell(session);
  });

  it("she has written over the guest's table, in words that can be nobody: she is not asked, there or at another table", async () => {
    const session = planWith(labelled(1, NAME), piece(2), piece(3));
    const { asked } = await meanwhile(session, [worded(1, { label: "Kids table by the door" }), worded(2, { label: "Buffet by the door" })], [colleague(labelled(1, NAME), piece(2), moved3), erased]);
    expect([asked, label(session, 1), label(session, 2)]).toEqual([false, "Kids table by the door", "Buffet by the door"]);
  });
});

describe("what a removal took, and what the plan says of it by now", () => {
  it("a guest and the number behind the name: the name alone goes from another text, and she is not asked", async () => {
    const session = planWith(labelled(1, `${NAME} 0141 496 0000`), piece(2));
    const { asked } = await meanwhile(session, [worded(2, { label: `Cake for ${NAME}` })], [erased, { type: "erasure", planId: PLAN, name: "0141 496 0000" }]);
    expect([asked, label(session, 1), label(session, 2)]).toEqual([false, "Erased", "Cake for Erased"]);
  });

  it("somebody of an erased name has been seated anew, just where she has them: the plan reads as hers does, and nothing is left to ask", async () => {
    const session = planWith(labelled(1, NAME), labelled(2, TOM), labelled(3, `Cake for ${NAME}`));
    const { asked } = await meanwhile(session, [worded(1, { label: `${NAME}, ${TOM}` }), moved(3)], [erased, tomToo, colleague(labelled(1, `Erased, ${TOM}`), labelled(2, "Erased"), labelled(3, "Cake for Erased"))]);
    expect([asked, label(session, 1)]).toEqual([false, `Erased, ${TOM}`]);
  });

  it("her save had landed unanswered, and the platform cannot say so any more: she is asked about the name that it put in the plan", async () => {
    const session = planWith(piece(1), piece(2));
    const tab = await session.open(PLAN);
    session.answers = false;
    await tab.change(worded(1, { label: `Cake for ${NAME}` }));
    await session.pass(1500);
    const [save] = session.wire;
    if (save === undefined) throw new Error("Nothing was sent.");
    session.arrive(save);
    for (const act of [{ type: "purge-save-records", planId: PLAN } as const, erased, colleague(piece(1), piece(2, { positionX: 3 }))]) session.act(act);
    session.lose(save, "failed");
    session.answers = true;
    await session.pass(20_000);
    const { asked } = await answers(session, tab);
    expect([asked, tab.shown.words, stored(session)]).toEqual([true, SAVED, false]);
    allIsWell(session);
  });
});

describe("one page alone, in a browser without locks", () => {
  it("holds the id of its save for as long as nobody has answered it", async () => {
    const session = new Session(annasPlan(), { locks: false });
    const tab = await session.open(PLAN);
    session.answers = false;
    await tab.change(moved(3));
    await session.pass(2000);
    for (const save of session.wire) session.lose(save, "failed");
    await session.settle();
    session.answers = true;
    await session.pass(65_000);
    expect(reads(tab)).toBe("Saved");
    allIsWell(session);
  });
});

describe("a name in a text that was written on", () => {
  it.each(["Mary J Smith", "Mary Smith", "(0141) 496 0000", "+44 (0)141 496 0000"])("“%s”: all of it goes, and no bracket stays behind", (name) => {
    expect(findIn(`${name}: nut allergy`, soughtIn([name], [], []))?.rest).toBe("Erased: nut allergy");
  });

  it.each(["Hall, John", "Kitchen, Michael", "Child, Lee", "Flowers, Brandon", "Friday, John", "Welcome, Anna", "Ten, Ali"])("“%s”: the surname first, and a plain word", (name) => {
    expect(findIn(`${name}: nut allergy`, soughtIn([name], [], []))?.rest).toBe("Erased: nut allergy");
  });

  it("two people with a dash between them are two, and a double name is one", () => {
    expect(findIn(`${NAME} - Tom Reid: 8 seats`, soughtIn([NAME], [], []))?.rest).toBe("Erased - Tom Reid: 8 seats");
    expect(findIn("Mary Smith-Reid: 8 seats", soughtIn(["Mary Smith-Reid"], [], []))?.rest).toBe("Erased: 8 seats");
  });

  it("a number in brackets leaves both of them, or neither", () => {
    expect(findIn("Call (0141 496 0000): ramp", soughtIn(["0141 496 0000"], [], []))?.rest).toBe("Call (Erased): ramp");
  });

  it.each([[NAME, true], ["Hall, John", true], ["mary@example.test", true], ["0141 496 0000", true], ["Mary Smith2", true], ["Tom Reid: nut allergy", false], ["Table 2 Anna", false], ["Anna and Tom and Ian Reid", false]])("“%s” is written as a name is: %s", (text, right) => {
    expect(readsAsAName(text)).toBe(right);
  });

  it.each([["Flowers, Tom Reid", "Flowers, Erased: nut allergy"], ["Vegan, Tom Reid", "Vegan, Erased: nut allergy"]])("“%s” is a list, and only the person goes", (list, right) => {
    expect(findIn(`${list}: nut allergy`, soughtIn([list], [], []))?.rest).toBe(right);
  });

  it.each(["Flowers, Candles", "Dairy, Nuts, Eggs", "Vegan, Halal"])("“%s” is nobody", (list) => {
    expect(findIn(`${list}, ramp`, soughtIn([list], [], []))).toBeNull();
  });
});
