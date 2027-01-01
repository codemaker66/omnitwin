import { describe, expect, it } from "vitest";
import { halfTypedTexts, halvesThatStood, withoutHalfTyped, type HalfTypedText, type TypedChange } from "../services/people-erasure-half-typed.js";

// ---------------------------------------------------------------------------
// A name that somebody stopped in the middle of, told by nothing but its being
// typed on into the whole name (T-934). Every person here is made up.
// ---------------------------------------------------------------------------

const NAMES = ["isla.erasable@example.test", "Isla van Erasable", "Isla Erasable"];

/** What a text of a piece came to say, so many seconds into the day; a note of one chair, typed by one person, where nothing else is said. */
type Step = readonly [after: string | null, at: number, but?: Partial<TypedChange>];
/** The changes of these steps in a history, each a save of its own, beginning where the last one of that text ended. */
function typed(...steps: readonly Step[]): readonly TypedChange[] {
  const said = new Map<string, string | null>();
  return steps.map(([after, at, but = {}], index) => {
    const change = { configurationId: "plan", piece: "chair-1", field: "notes" as const, typedBy: "planner", ordinal: index + 1, revision: index + 1, ...but };
    const text = `${change.configurationId} ${change.piece} ${change.field}`;
    const before = said.get(text) ?? "";
    said.set(text, after);
    return { before, after, at: at * 1000, ...change };
  });
}
/** What an erasure leaves of each text that held a half, by the number of the step that brought it. */
const left = (steps: readonly Step[], names: readonly string[] = NAMES): Record<number, string> =>
  Object.fromEntries(halfTypedTexts(typed(...steps), names).map(({ changes, without }) => [changes.first, without]));

describe("a name left half typed", () => {
  it("is told by its being typed on into the whole name, over as many rests as there were", () => {
    expect(left([["Next to", 0], ["Next to Isla", 1], ["Next to Isla Er", 2], ["Next to Isla Eras", 3], ["Next to Isla Erasable by the door", 4]])).toEqual({ 3: "Next to Erased", 4: "Next to Erased" });
    // Any of the names, and one that is another's beginning.
    expect(left([["Isla v", 0], ["Isla van Er", 1], ["Isla van Erasable", 2]])).toEqual({ 1: "Erased", 2: "Erased" });
    // The whole name is no half, whatever is typed behind it: it goes as every whole name does.
    expect(left([["Isla Er", 0], ["Isla Erasable", 1], ["Isla Erasable, vegan", 2]])).toEqual({ 1: "Erased" });
    // Typed on to nothing of theirs, or never typed on.
    expect(left([["Next to Isla Er", 0], ["Next to Isla Eriksen", 1]])).toEqual({});
    expect(left([["Next to Isla Er", 0]])).toEqual({});
    expect(left([["Next to Isla Er", 0], ["Next to Isla Erasable", 1]], [])).toEqual({});
  });

  it("goes past the first word of a name, and through the first two of an address or all of it", () => {
    for (const begun of ["Isla", "I", "Isla "]) expect(left([[begun, 0], ["Isla Erasable", 1]]), begun).toEqual({});
    for (const begun of ["Write to isla", "Write to isla."]) expect(left([[begun, 0], ["Write to isla.erasable@example.test", 1]]), begun).toEqual({});
    for (const begun of ["Write to isla.e", "Write to isla.erasable@", "Write to isla.erasable@example.t"]) expect(left([[begun, 0], ["Write to isla.erasable@example.test", 1]]), begun).toEqual({ 1: "Write to Erased" });
    // An address is theirs in capitals too, as it was typed.
    expect(left([["ISLA.ER", 0], ["ISLA.ERASABLE@example.test", 1]])).toEqual({ 1: "Erased" });
    // A number that is somebody's name is begun as a name is; one written without a space has no half.
    expect(left([["Ring 0141", 0], ["Ring 0141 4", 1], ["Ring 0141 496 0588", 2]], ["0141 496 0588"])).toEqual({ 2: "Ring Erased" });
    expect(left([["Ring 0141496", 0], ["Ring 01414960588", 1]], ["01414960588"])).toEqual({});
  });

  it("is a beginning letter for letter of what was typed on, and never a guess", () => {
    // Nobody is called "the rose hall".
    expect(left([["By the rose h", 0], ["By the rose hall", 1]], ["Rose Hall"])).toEqual({});
    for (const other of ["Isla Eraz", "Ilsa Er", "isla er", "Isla  Er", "Erasable", "Isla Er."]) expect(left([[other, 0], ["Isla Erasable", 1]]), other).toEqual({});
    // Taken back a letter at a time it is not typed on.
    expect(left([["Isla Erasable", 0], ["Isla Er", 1], ["", 2]])).toEqual({});
  });

  it("stands after the same words, with nothing behind it or the very words that stand behind the name", () => {
    expect(left([["Isla Er by the door", 0], ["Isla Erasable by the door", 1]])).toEqual({ 1: "Erased by the door" });
    expect(left([["Isla Er 🎂", 0], ["Isla Erasable 🎂", 1]])).toEqual({ 1: "Erased 🎂" });
    expect(left([["Isla Er by the bar", 0], ["Isla Erasable by the door", 1]])).toEqual({});
    expect(left([["Beside Isla Er", 0], ["Next to Isla Erasable", 1]])).toEqual({});
    // Where her name stands twice, the one that was typed on.
    expect(left([["Isla Erasable, then Isla Er", 0], ["Isla Erasable, then Isla Erasable", 1]])).toEqual({ 1: "Isla Erasable, then Erased" });
  });

  it("is typed on in the very next change of that field of that piece", () => {
    const whole: Step = ["Isla Erasable", 9];
    for (const [what, but] of Object.entries({ field: { field: "label" }, piece: { piece: "chair-2" }, layout: { configurationId: "another" } } satisfies Record<string, Partial<TypedChange>>)) {
      expect(left([["Isla Er", 0, but], ["Isla Er", 5], whole]), what).toEqual({ 2: "Erased" });
      expect(left([["Isla Er", 0], ["Isla Er", 5, but], whole]), what).toEqual({ 1: "Erased" });
    }
    expect(left([["Isla Er", 0], ["By the door", 1], whole])).toEqual({});
    // An undo leaves no words of its own: the next change does not begin where the last one ended.
    expect(left([["Isla Er", 0], ["Isla Erasable", 9, { before: "" }]])).toEqual({});
    expect(left([["Isla Er", 0], ["By the door", 1], ["Isla Erasable", 9, { before: "Isla Er" }]])).toEqual({});
    // What had no text, or one too long for its field, is told by nothing.
    expect(left([[null, 0], ["Isla Erasable", 1, { before: null }]])).toEqual({});
  });

  it("is typed on within one stretch of typing, each rest by itself", () => {
    expect(left([["Isla E", 0], ["Isla Er", 120], ["Isla Erasable", 240]])).toEqual({ 1: "Erased", 2: "Erased" });
    expect(left([["Isla Er", 0], ["Isla Erasable", 120.001]])).toEqual({});
    // Another computer, whose clock is behind.
    expect(left([["Isla Er", 5], ["Isla Erasable", 4]])).toEqual({});
  });

  it("is typed on by the one who began it", () => {
    expect(left([["Isla Er", 0], ["Isla Erasable", 1, { typedBy: "colleague" }]])).toEqual({});
    // A layout put back as it was is nobody's typing, on either side.
    expect(left([["Isla Er", 0, { typedBy: null }], ["Isla Erasable", 1, { typedBy: null }]])).toEqual({});
    expect(left([["Isla Er", 0, { typedBy: null }], ["Isla Erasable", 1]])).toEqual({});
  });

  it("leaves a text its field can hold, with every picture in it whole", () => {
    // 79 characters and then 80, of which 74 are written as two each: one longer than the name, the word leaves room for 73.
    const cakes = "🎂".repeat(74);
    expect(left([[`Jo L ${cakes}`, 0, { field: "label" }], [`Jo Li ${cakes}`, 1, { field: "label" }]], ["Jo Li"])).toEqual({ 1: `Erased ${"🎂".repeat(73)}` });
    expect(left([[`Jo L ${cakes}`, 0], [`Jo Li ${cakes}`, 1]], ["Jo Li"])).toEqual({ 1: `Erased ${cakes}` });
  });

  it("says where it stood, from which change to which, and whose name it could be", () => {
    expect(halfTypedTexts(typed(["Isla  v", 0, { revision: 7 }], ["Isla  van Erasable", 1, { revision: 9 }]), NAMES)).toMatchObject([
      { configurationId: "plan", piece: "chair-1", field: "notes", words: "Isla  v", half: "Isla v", without: "Erased", changes: { first: 1, last: 2 }, revisions: { first: 7, last: 9 } }]);
  });

  it("stood in the revision of the save that took it away only where the words were not back by then", () => {
    const lastSaved = (...steps: readonly Step[]): number | undefined => halfTypedTexts(typed(["Isla Er", 0, { revision: 5 }], ["Isla Erasable", 1, { revision: 6 }], ...steps), NAMES)[0]?.revisions.last;
    expect(lastSaved()).toBe(6);
    expect(lastSaved(["Isla Er", 2, { revision: 7 }])).toBe(6);
    expect(lastSaved(["Isla Er", 2, { revision: 6 }], ["", 3, { revision: 8 }])).toBe(5);
  });

  it("is left where an undo put it back, which the next change alone tells", () => {
    const whole: Step = ["Isla Erasable", 1];
    expect(left([["Isla Er", 0], whole, ["Isla Eriksen", 9, { before: "Isla Er" }]])).toEqual({});
    expect(left([["Isla Er", 0], whole, ["", 2], ["Isla Eriksen", 9, { before: "Isla Er" }]])).toEqual({});
    // Only that one: the rest before it was not put back.
    expect(left([["Isla E", 0], ["Isla Er", 1], ["Isla Erasable", 2], ["Isla Eriksen", 9, { before: "Isla Er" }]])).toEqual({ 1: "Erased" });
    // Typed there again it is a text of its own, and an undo after that is not of this change.
    expect(left([["Isla Er", 0], whole, ["Isla Er", 2], ["", 3], ["Isla Eriksen", 9, { before: "Isla Er" }]])).toEqual({ 1: "Erased" });
  });

  it("is looked for in no more time than it takes to read the texts", () => {
    const words = "Isle at the long table by the door, ";
    const notes = Array.from({ length: 4000 }, (_, at): Step => [`${words.repeat(13)}${String(at >> 1)}, Isla Er${at % 2 === 0 ? "" : "asable"}`, at]);
    const [began, long] = [performance.now(), words.repeat(1000)];
    expect(Object.keys(left(notes))).toHaveLength(2000);
    expect(left([[`${long}Isla Er`, 0], [`${long}Isla Erasable`, 1]])).toEqual({ 1: expect.stringMatching(/, Isle at/u) as string });
    expect(performance.now() - began).toBeLessThan(5_000);
  });
});

describe("a change or a saved revision without the halves that stood there", () => {
  const half = (words: string, but: Partial<HalfTypedText> = {}): HalfTypedText => ({ configurationId: "plan", piece: "a", field: "notes", words, half: words, without: "Erased",
    changes: { first: 3, last: 6 }, revisions: { first: 15, last: 15 }, ...but });

  it("holds each at the changes and in the revisions of that layout at which it stood", () => {
    const texts = [half("Isla Er")];
    expect([2, 3, 6, 7].map((ordinal) => halvesThatStood(texts, "changes", "plan", ordinal).length)).toEqual([0, 1, 1, 0]);
    expect([14, 15, 16].map((revision) => halvesThatStood(texts, "revisions", "plan", revision).length)).toEqual([0, 1, 0]);
    expect(halvesThatStood(texts, "changes", "another", 4)).toEqual([]);
  });

  it("rewords that text on that piece and in that field, in both halves of a change, and no other", () => {
    const change = { label: "Isla Er", added: [{ object: { id: "a", notes: "Isla Er", label: "Isla Er" }, index: 0 }], removed: [{ object: { id: "b", notes: "Isla Er" }, index: 0 }],
      updated: [{ id: "a", before: { notes: "Isla Er" }, after: { notes: "Isla Er, and more" } }, { id: "b", before: { notes: "Isla Er" }, after: {} }], selectionBefore: ["a"] };
    expect(withoutHalfTyped(change, [half("Isla Er")])).toEqual({ ...change, added: [{ object: { id: "a", notes: "Erased", label: "Isla Er" }, index: 0 }],
      updated: [{ id: "a", before: { notes: "Erased" }, after: { notes: "Isla Er, and more" } }, change.updated[1]] });
  });

  it("rewords it on the piece's own row and in the stored document, on a piece, on what is stacked on it, and in what is kept for it", () => {
    const [ours, theirs] = [{ label: "Isla Er" }, { displayLabel: "Isla Er" }];
    const revision = { objects: [{ id: "a", metadata: { ...theirs, notes: "Isla Er" } }, { id: "b", metadata: theirs }, { id: "c", metadata: null }],
      document: { room: { pieces: [{ id: "a", ...ours, carried: { ...theirs, host: { name: "Isla Er" } }, stacked: [{ id: "c", ...ours }, { id: "d", ...ours }] }, { id: "b", ...ours }] } },
      instructions: { dayOfContact: { name: "Isla Er" }, label: "Isla Er" } };
    const texts = [half("Isla Er", { field: "label" }), half("Isla Er", { field: "label", piece: "c", without: "Erased too" })];
    expect(withoutHalfTyped(revision, texts)).toEqual({ ...revision, objects: [{ id: "a", metadata: { displayLabel: "Erased", notes: "Isla Er" } }, ...revision.objects.slice(1)],
      document: { room: { pieces: [{ id: "a", label: "Erased", carried: { displayLabel: "Erased", host: { name: "Isla Er" } }, stacked: [{ id: "c", label: "Erased too" }, { id: "d", ...ours }] }, { id: "b", ...ours }] } } });
  });

  it("gives back the very same value where none stood, of any shape", () => {
    const untouched = { updated: [{ id: "b", before: { notes: "Isla Er" } }], added: [] };
    expect(withoutHalfTyped(untouched, [half("Isla Er")])).toBe(untouched);
    for (const nothing of [null, 7, "Isla Er", [], {}, { id: 4, notes: "Isla Er" }]) expect(withoutHalfTyped(nothing, [half("Isla Er")])).toBe(nothing);
  });
});
