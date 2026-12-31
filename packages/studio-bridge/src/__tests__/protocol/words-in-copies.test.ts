import { describe, expect, it } from "vitest";
import { erasedFrom, removalFromCopy } from "../../core/protocol/removals.js";
import type { BridgeRecordV1, ComposeResult, PlanBase } from "../../core/records/types.js";
import { baseOfNewPlan, newRecord } from "../../core/protocol/loaded.js";
import { added, annasPlan, documentOf, moved, piece, PLAN, planOf, worded, type Change } from "../../model/protocol/made-up.js";
import { erased, mapped, serverWith } from "../../model/protocol/server.js";
import { Session, type Tab } from "../../model/protocol/session.js";
import { ABOUT } from "../records/a-page.js";
import { allIsWell, reads, standing } from "./at-the-page.js";

// Which words are a copy of those that a removal leaves in doubt, and which are the person's own (contract 4.6): a name
// stays out however long ago it was copied and whatever stood beside it, and nothing else that somebody wrote goes with it.

const NAME = "Mary Smith";
const NUMBER = "07700900123";
const erasure = { type: "erasure", planId: PLAN, name: NAME } as const;
const pass = { type: "retention-pass", planId: PLAN } as const;
const topTable = { type: "older-route-writes", planId: PLAN, movesRevision: true, label: "Top table" } as const;

const labelAt = (session: Session, count: number): string | null => standing(session).room.pieces.find(({ id }) => id === piece(count).id)?.label ?? null;
const stored = (session: Session, words = NAME): boolean => JSON.stringify(standing(session)).includes(words);
/** Whether any record of the device holds these words. */
const kept = (session: Session, words = NAME): boolean => [...session.deviceAt(0).kept, ...session.deviceAt(0).large].some(([, text]) => text.includes(words));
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
async function keepsMine(session: Session, tab: Tab): Promise<void> {
  if (tab.offers.includes("mine")) await tab.press("mine");
  await session.pass(5000);
}
async function takesThemOut(session: Session, tab: Tab): Promise<void> {
  await tab.press("words-go");
  await session.pass(5000);
  await keepsMine(session, tab);
}
const milliseconds = async (act: () => Promise<unknown>): Promise<number> => {
  const from = performance.now();
  await act();
  return performance.now() - from;
};

/** Table 1 is labelled "Mary Smith". With no connection Anna moves table 2 and does what else is given; the name is erased, and a colleague writes "Top table" there. She is back. */
async function backAfter(...changes: readonly Change[]): Promise<{ readonly session: Session; readonly tab: Tab }> {
  const session = new Session(serverWith([planOf(documentOf(piece(1, { label: NAME }), piece(2)))]));
  const tab = await session.open(PLAN);
  await offline(tab);
  for (const change of [moved(3, 2), ...changes]) await tab.change(change);
  session.act(erasure);
  session.act(topTable);
  await online(session, tab);
  return { session, tab };
}
const asksOf = (tab: Tab, count: number): void => { expect([tab.offers, reads(tab).includes(`Words on ${String(count)} piece${count === 1 ? "" : "s"} may have`)]).toEqual([["words-stay", "words-go"], true]); };

describe("a table copied before anybody knew that its name had gone", () => {
  it.each([
    ["the very name", NAME, null],
    ["written on", `${NAME} 2`, "Erased 2"],
    ["with more beside the name", `${NAME} and the band, by the window`, "Erased and the band, by the window"],
  ] as const)("is asked about with the first, and the name goes from both: %s", async (_what, label, left) => {
    const { session, tab } = await backAfter(added(7, { label }));
    asksOf(tab, 2);
    await takesThemOut(session, tab);
    expect([labelAt(session, 1), labelAt(session, 7), stored(session), kept(session), tab.shown.words]).toEqual(["Top table", left, false, false, "Saved"]);
    allIsWell(session);
  });

  it("is asked about alone where she has given the first one another name", async () => {
    const { session, tab } = await backAfter(added(7, { label: NAME }), worded(1, { label: "Bride and groom" }));
    asksOf(tab, 1);
    await takesThemOut(session, tab);
    expect([labelAt(session, 1), labelAt(session, 7), stored(session), kept(session)]).toEqual(["Bride and groom", null, false, false]);
    allIsWell(session);
  });

  it("is asked about no more once a later removal has shown which name it was, and what it stood beside still is", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: `${NAME}: nut allergy` }), piece(2, { label: `The cake of ${NAME}` })))]));
    const tab = await session.open(PLAN);
    // The plan says her name on the cake, so a label with it is no copy of the note, until the name goes from there too.
    await tab.change((now) => added(7, { label: `${NAME}, by the window` })(worded(1, { notes: `${NAME}: nut allergy, vegan` })(now)));
    session.act(pass);
    await online(session, tab);
    asksOf(tab, 1);
    session.act(erasure);
    await session.pass(61_000);
    await tab.reopen();
    await session.pass(5000);
    asksOf(tab, 1);
    expect([labelAt(session, 2), kept(session)]).toEqual(["The cake of Erased", false]);
    await takesThemOut(session, tab);
    expect([tab.offers, stored(session), kept(session), labelAt(session, 7)]).toEqual([[], false, false, "Erased, by the window"]);
    allIsWell(session);
  });

  it("is asked about still after a removal that took the name out of a piece this device had not read into its own version", async () => {
    const { session, tab } = await backAfter(added(7, { label: `${NAME}, by the window` }));
    asksOf(tab, 2);
    // A colleague's own mention of her comes to the plan, is read here, and is erased.
    session.act({ type: "colleague-adds", planId: PLAN, piece: piece(20, { label: `The cake of ${NAME}` }) });
    await tab.reopen();
    await session.pass(5000);
    session.act(erasure);
    await tab.reopen();
    await session.pass(5000);
    asksOf(tab, 2);
    await takesThemOut(session, tab);
    expect([stored(session), kept(session), labelAt(session, 7)]).toEqual([false, false, "Erased, by the window"]);
    allIsWell(session);
  });

  it("is asked about where the same name stood on two tables and a colleague wrote over both", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: NAME }), piece(2, { label: `The cake of ${NAME}` })))]));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(added(7, { label: `${NAME}, by the window` }));
    session.act(erasure);
    session.act({ type: "colleague-saves", planId: PLAN, document: worded(1, { label: "Top table" })(worded(2, { label: "The cake" })(standing(session))) });
    await online(session, tab);
    asksOf(tab, 3);
    await takesThemOut(session, tab);
    expect([stored(session), kept(session), labelAt(session, 7)]).toEqual([false, false, "Erased, by the window"]);
    allIsWell(session);
  });
});

describe("a new note about somebody else", () => {
  it.each([
    ["that says \"nut allergy\" too", `${NAME}: nut allergy`, "Tom Reid: nut allergy"],
    ["a longer one that says it once", `${NAME}: nut allergy`, "Tom Reid and Ann Lee sit here. Ann has a nut allergy and needs a ramp"],
    ["with none of its words", `${NAME}: nut allergy`, "Tom Reid: allergic to nuts"],
    ["about the same place in the room", `${NAME}: close to the old window`, "Tom Reid: close to the old window"],
    ["with what the plan calls another piece", `${NAME}: beside the Grand Piano`, "Tom Reid: beside the Grand Piano"],
    ["with another number of the same", "2 vegetarians", "3 vegetarians, vegan"],
    ["with two words that begin with a capital, as a diet does", `${NAME}: Gluten Free`, "Tom Reid: Gluten Free"],
    ["at the same time of day", `${NAME}: arrives 18:30`, "Tom Reid: arrives 18:30"],
  ] as const)("is not asked about, and stays when the words in doubt are taken out: %s", async (_what, theirs, note) => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { notes: theirs }), piece(2, { label: "Grand Piano" })))]));
    const tab = await session.open(PLAN);
    await tab.change((now) => worded(2, { notes: note })(worded(1, { notes: `${theirs}, vegan` })(now)));
    session.act(pass);
    await online(session, tab);
    asksOf(tab, 1);
    await takesThemOut(session, tab);
    expect([stored(session, note), kept(session, note), stored(session, theirs), tab.shown.words]).toEqual([true, true, false, "Saved"]);
    allIsWell(session);
  });

  it("nor is a label that has a word in common with the name, or what the plan says of another table too", async () => {
    const { session, tab } = await backAfter(added(7, { label: "The Smith family" }), added(8, { label: "The top table's friends" }));
    asksOf(tab, 1);
    await takesThemOut(session, tab);
    expect([labelAt(session, 7), labelAt(session, 8), stored(session)]).toEqual(["The Smith family", "The top table's friends", false]);
    allIsWell(session);
  });
});

describe("a name that stood beside its person's number", () => {
  /** A label stands on the first table; a table with another is added with no connection. Somebody known by all of `known` is erased, and she is back. */
  it.each([
    ["the name", `${NAME}, ${NUMBER}`, `${NAME}, by the door`, [NAME, NUMBER], NAME],
    ["the number", `${NAME}, ${NUMBER}`, `Ring ${NUMBER}`, [NAME, NUMBER], NUMBER],
    ["with no comma between them", `${NAME} ${NUMBER}`, `${NAME}, by the door`, [NAME, NUMBER], NAME],
    ["one of two numbers", `0141 496 0000, ${NUMBER}`, `Ring ${NUMBER}`, ["0141 496 0000", NUMBER], NUMBER],
    ["one of two numbers that a space divides", `0141 496 0000 ${NUMBER}`, `Ring ${NUMBER}`, ["0141 496 0000", NUMBER], NUMBER],
    ["a number written in three", `${NAME}, 0141 496 0000`, `${NAME}, by the door`, [NAME, "0141 496 0000"], NAME],
    ["beside an address", `${NAME}, mary@example.test`, `${NAME}, by the door`, [NAME, "mary@example.test"], NAME],
  ] as const)("does not go back to the plan unasked: %s", async (_what, onThePlan, unsent, known, word) => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: onThePlan }), piece(2)))]));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(added(7, { label: unsent }));
    session.act({ type: "erasure", planId: PLAN, name: known });
    expect(labelAt(session, 1)).toBe("Erased");
    await online(session, tab);
    expect(stored(session, word)).toBe(false);
    if (tab.offers.includes("words-go")) await takesThemOut(session, tab);
    expect([stored(session, word), kept(session, word), tab.shown.words]).toEqual([false, false, "Saved"]);
    allIsWell(session);
  });
});

describe("while the question is open", () => {
  it("the plan takes no change, says why, and sends nothing; it can be changed again after either answer", async () => {
    for (const answer of ["words-stay", "words-go"] as const) {
      const { session, tab } = await backAfter();
      asksOf(tab, 1);
      expect(reads(tab)).toContain(`for privacy: “${NAME}”. Do they stay? The plan can be changed again once you have answered.`);
      expect(tab.plan?.status.get().readOnly).toEqual({ reason: "words-in-doubt", words: "View only until you have answered" });
      const sent = session.sent("save").length;
      expect([await tab.change(moved(8, 2)), await tab.undo()]).toEqual([false, false]);
      await session.pass(130_000);
      asksOf(tab, 1);
      expect(session.sent("save").length).toBe(sent);
      await tab.press(answer);
      await session.pass(5000);
      // The words first, and the choice between the two versions after them.
      expect([tab.offers, tab.plan?.status.get().readOnly]).toEqual([["mine", "theirs"], null]);
      expect(await tab.change(moved(8, 2))).toBe(true);
      await keepsMine(session, tab);
      expect([tab.shown.words, labelAt(session, 1), stored(session)]).toEqual(["Saved", answer === "words-stay" ? NAME : "Top table", answer === "words-stay"]);
      allIsWell(session);
    }
  });

  it("is asked with no connection too, once the page has read that the words went", async () => {
    const { session, tab } = await backAfter();
    await offline(tab);
    asksOf(tab, 1);
    await tab.press("words-stay");
    await session.pass(5000);
    expect([tab.offers.includes("words-stay"), stored(session)]).toEqual([false, false]);
    expect(await tab.change(moved(8, 2))).toBe(true);
    allIsWell(session);
  });

  it("a window that was open already takes no change either, and one answer is for both", async () => {
    const session = new Session(serverWith([planOf(documentOf(piece(1, { label: NAME }), piece(2)))]));
    const tab = await session.open(PLAN);
    const other = await session.open(PLAN);
    await offline(tab);
    await offline(other);
    await tab.change(moved(3, 2));
    session.act(erasure);
    session.act(topTable);
    await online(session, tab);
    if (!tab.offers.includes("words-go")) await online(session, other);
    await session.pass(5000);
    const asks = [tab, other].filter((one) => one.offers.includes("words-go"));
    expect(asks.length).toBeGreaterThan(0);
    const room = [...session.deviceAt(0).kept].find(([key]) => key.endsWith("room"))?.[1];
    for (const one of [tab, other]) await one.change(moved(9, 2));
    expect([...session.deviceAt(0).kept].find(([key]) => key.endsWith("room"))?.[1]).toBe(room);
    const [first] = asks;
    if (first !== undefined) await takesThemOut(session, first);
    await session.pass(61_000);
    for (const one of [tab, other]) expect(one.offers).not.toContain("words-go");
    expect([stored(session), kept(session)]).toEqual([false, false]);
    allIsWell(session);
  });

  it("leaves nothing for an undo to bring back once the words are out, though another window took them out", async () => {
    const { session, tab } = await backAfter();
    const other = await session.open(PLAN);
    await session.pass(5000);
    await takesThemOut(session, other);
    expect([stored(session), kept(session)]).toEqual([false, false]);
    await tab.page("visible");
    await session.pass(5000);
    await tab.undo();
    await session.pass(10_000);
    await keepsMine(session, tab);
    expect([stored(session), kept(session)]).toEqual([false, false]);
    allIsWell(session);
  });

  it("is about what stands there: an answer for one table is none for a name that comes to another later", async () => {
    const { session, tab } = await backAfter();
    await tab.press("words-stay");
    await session.pass(5000);
    await keepsMine(session, tab);
    expect([tab.shown.words, stored(session)]).toEqual(["Saved", true]);
    // They are the person's own from here on, and an erasure takes them out for certain.
    session.act(erasure);
    await tab.change(added(7, { label: `${NAME}, by the window` }));
    await online(session, tab);
    await session.pass(5000);
    expect([tab.offers.includes("words-go"), stored(session), kept(session), labelAt(session, 7)]).toEqual([false, false, false, "Erased, by the window"]);
    allIsWell(session);
  });
});

describe("a name that is erased twice", () => {
  it("is not asked about where the plan and the copy say the same by then", async () => {
    const { session, tab } = await backAfter();
    asksOf(tab, 1);
    // A colleague writes the name there again, and it is erased again: this time for certain.
    session.act({ type: "colleague-saves", planId: PLAN, document: worded(1, { label: NAME })(standing(session)) });
    await tab.reopen();
    await session.pass(5000);
    session.act(erasure);
    await tab.reopen();
    await session.pass(5000);
    if (tab.offers.includes("words-go")) await takesThemOut(session, tab);
    await keepsMine(session, tab);
    expect([tab.shown.words, stored(session), kept(session)]).toEqual(["Saved", false, false]);
    allIsWell(session);
  });
});

describe("however many words are in doubt", () => {
  const written = (count: number, who: string, length: number): string => {
    let text = `${who}${String(count)}:`;
    for (let word = 0; text.length < length; word += 1) text += ` word${String((count * 37 + word * 101) % 9973)}`;
    return text.slice(0, length);
  };
  it.each([
    ["120 tables with notes of 500 characters", 120, 500, "notes"],
    ["990 pieces with labels of 40 characters", 990, 40, "label"],
  ] as const)("the plan opens, and they go, at once: %s", async (_what, count, length, field) => {
    const pieces = Array.from({ length: count }, (_, at) => piece(at + 1, { [field]: written(at, "Guest", length) }));
    const session = new Session(serverWith([planOf(documentOf(piece(5001, { label: NAME }), ...pieces))]));
    const tab = await session.open(PLAN);
    await offline(tab);
    await tab.change(moved(3, 2));
    session.act(erasure);
    // A colleague writes every other one anew.
    const at = new Map(pieces.map(({ id }, index) => [id, index]));
    session.act({ type: "colleague-saves", planId: PLAN, document: mapped(standing(session), (one) => { const index = at.get(one.id) ?? 1; return index % 2 === 0 ? { ...one, [field]: written(index + 5000, "Seat", length) } : one; }) });
    // A slow machine is given its time: held word against word it took far longer than this.
    expect(await milliseconds(async () => { await online(session, tab); })).toBeLessThan(4000);
    asksOf(tab, count / 2);
    expect(await milliseconds(async () => { await tab.press("words-go"); await session.pass(5000); })).toBeLessThan(4000);
    expect(tab.offers).toEqual(["mine", "theirs"]);
  });

  it("a note with many an \"Erased\" in it holds nothing up either", () => {
    for (const [name, separator, count] of [[NAME, "; ", 9], ["ab", ";", 5]] as const) {
      const old = Array.from({ length: 200 }, () => name).join(separator).slice(0, 500);
      const from = performance.now();
      expect(erasedFrom(old, `${Array.from({ length: count }, () => "Erased").join(separator)}${separator}!`)).toBeNull();
      expect(performance.now() - from).toBeLessThan(500);
    }
  });
});

describe("records that go while a page is open", () => {
  it("are said to be gone, and not \"Saved\", when nothing told the page and the plan takes no change", async () => {
    const session = new Session(annasPlan());
    const tab = await session.open(PLAN);
    const { kept: records } = session.deviceAt(0);
    for (const key of [...records.keys()]) records.delete(key);
    expect(await tab.change(moved(3))).toBe(false);
    await session.pass(61_000);
    expect([tab.shown.words, tab.offers]).toEqual(["Not saved", ["reload"]]);
    await tab.press("reload");
    await session.pass(5000);
    expect(await tab.change(moved(4))).toBe(true);
    await session.pass(5000);
    expect([tab.shown.words, standing(session).room.pieces[0]?.positionX]).toEqual(["Saved", 4]);
    allIsWell(session);
  });

  it.each([[130_000], [61_000]])("leave the window that is loaded again free to save, beside one that is not (%i ms later)", async (wait) => {
    const session = new Session(annasPlan());
    const [, tab] = [await session.open(PLAN), await session.open(PLAN)];
    await session.pass(61_000);
    await session.clear(0);
    await session.pass(wait);
    await tab.press("reload");
    await session.pass(5000);
    expect(await tab.change(moved(6))).toBe(true);
    await session.pass(10_000);
    expect([reads(tab), standing(session).room.pieces[0]?.positionX]).toEqual(["Saved", 6]);
    allIsWell(session);
  });
});

/** The plan has one label, and this device another. */
const base = (label: string, removals: number): PlanBase => ({ ...baseOfNewPlan({ digest: "", removals, savedAt: "" }), texts: [{ id: "one", field: "label", text: label }] });
const copy = (label: string): ComposeResult => ({ kind: "refused", why: "invalid", paths: [], pieces: 1, texts: [{ id: "another", field: "label", text: label }], keptTexts: [], event: "none" });

it("a copy whose name the next removal has shown for certain is not asked about again for the \"Erased\" that stands there now", () => {
  const record: BridgeRecordV1 = { ...newRecord(ABOUT, base(`The cake of ${NAME}`, 1)), inDoubt: [{ id: "another", field: "label", text: `${NAME}, by the window`, instead: "Erased, by the window", own: true }] };
  const here = copy(`${NAME}, by the window`);
  const { edits, record: after } = removalFromCopy(record, here, { kind: "none" }, { server: base("The cake of Erased", 2), notesRemovedAt: 0 });
  expect([edits, after(here).inDoubt]).toEqual([[{ id: "another", field: "label", text: "Erased, by the window" }], []]);
});

it("of two texts with any names in them, what the platform takes out of one is never left in the other unasked", () => {
  let seed = 7;
  const upTo = (count: number): number => { seed = (seed * 48_271) % 2_147_483_647; return seed % count; };
  const one = (list: readonly string[]): string => list[upTo(list.length)] ?? "";
  // Each line is one person, by all that the venue has them under.
  const people: readonly (readonly string[])[] = [
    [NAME], [NAME, "mary@example.test"], [NAME, NUMBER], [NAME, "0141 496 0000"], ["Zoë Müller", "zoe.muller@example.test"], ["Jean-Luc O'Brien", "j.obrien@example.test"], ["Jean-Luc O’Brien"], ["Rose May"],
    ["Grace Church"], ["Mary Smith Jones", NAME], ["Ann Lee"], ["Smith, John"], ["Dr. Ann Lee"], ["Mrs Brown"], ["王小 明明"], ["+44 7700 900123"], ["Maria del Carmen Garcia", "Maria Garcia"],
  ];
  const others = ["Table of", "by the door", "vegan", "and", "&", ",", ";", "-", "the Smith family", "Rose Garden", "May Day", "Grace", "Anna's cake table", "Erased", "Erased, Erased", "Mary", "Smith", "Ann", "Smith & Co", "Mr & Mrs Brown", "anna.smith@example.test", "Brown", "ERASED"];
  const between = [" ", ", ", " & ", "; ", "\n", " - ", " and ", ",", "&", " / ", " (", ") "];
  const written = (name: string): string => [name.toUpperCase(), name.replace(/ /gu, "  "), name.replace(/ /gu, "\n"), `${name}son`, `${name}'s`, name, name, name][upTo(8)] ?? name;
  const [stays, more] = [[] as string[], [] as string[]];
  let pairs = 0;
  while (pairs < 6000) {
    const names = [...people[upTo(people.length)] ?? [], ...(upTo(3) === 0 ? people[upTo(people.length)] ?? [] : [])];
    const text = (): string => Array.from({ length: 1 + upTo(4) }, (_, at) => (at === 0 ? "" : one(between)) + (upTo(2) === 0 ? written(one(names)) : one(others))).join("");
    const [old, typed] = [text(), text()];
    const now = erased(old, names);
    if (now === old) continue;
    pairs += 1;
    // The names that went from the first, the longest first as an erasure takes them: of any other the device can know nothing.
    let left = old;
    const went = [...names].sort((a, b) => b.length - a.length).filter((name) => { const before = left; left = erased(left, name); return left !== before; });
    const { edits, record } = removalFromCopy(newRecord(ABOUT, base(old, 1)), copy(typed), { kind: "none" }, { server: base(now, 2), notesRemovedAt: 0 });
    const doubts = record(copy(typed)).inDoubt;
    const did = edits[0]?.text ?? typed;
    if (doubts.length > 0 || did === erased(typed, went) || did === erased(typed, names)) continue;
    (erased(did, went) === did ? more : stays).push(`"${old}" is now "${now}", and "${typed}" here "${did}"`);
  }
  expect(stays).toEqual([]);
  // Of a longer name that begins with another that went, the rest can stay behind. It is the only thing that comes out otherwise.
  expect(more.filter((line) => !line.includes("Mary Smith Jones") && !line.includes("Maria del Carmen Garcia"))).toEqual([]);
});
