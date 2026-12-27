import { describe, expect, it } from "vitest";
import { findIn, readsAsAName, soughtIn } from "../../core/protocol/people.js";
import { added, annasPlan, documentOf, moved, piece, PLAN, planOf, worded, type Change } from "../../model/protocol/made-up.js";
import { serverWith } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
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

  it("nor about words that her label and the colleague's both have from the old one", async () => {
    const session = planWith(labelled(1, `${NAME}, by the window`), piece(2));
    const { asked } = await meanwhile(session, [worded(1, { label: "Anna Kerr, by the window" })], [colleague(labelled(1, "Tom Reid, by the window"), piece(2)), erased]);
    expect([asked, label(session, 1)]).toEqual([false, "Anna Kerr, by the window"]);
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
    expect([tab.shown.words, after.filter((line) => line.includes("The plan was changed"))]).toEqual([before, []]);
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
