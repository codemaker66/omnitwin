import { describe, expect, it } from "vitest";
import { halfTypedTexts, withoutHalfTyped, type TypedText } from "../services/people-erasure-half-typed.js";

// ---------------------------------------------------------------------------
// A name that somebody stopped in the middle of, told by what the same piece
// said before and after (T-934). Every person here is made up.
// ---------------------------------------------------------------------------

const NAMES = ["isla.erasable@example.test", "Isla van Erasable", "Isla Erasable"];

/** What one piece said, one after the other. */
const onePiece = (texts: readonly string[], piece = "chair-1"): readonly TypedText[] => texts.map((words) => ({ piece, words }));
/** What an erasure leaves of each text it takes a half out of. */
function left(typed: readonly TypedText[], names: readonly string[] = NAMES): Record<string, string> {
  return Object.fromEntries(halfTypedTexts(typed, names).map(({ words, without }) => [words, without]));
}

describe("a name left half typed on a piece that went on to say all of it", () => {
  it.each([
    ["with a rest inside the family name", ["Next to Isla Erasa", "Next to Isla Erasable by the door"], { "Next to Isla Erasa": "Next to Erased" }],
    ["taken away again letter by letter", ["Isla Erasable", "Isla Eras", "Isla E", "Isla"], { "Isla Eras": "Erased", "Isla E": "Erased" }],
    ["of three words", ["For Isla van ", "For Isla van Er", "For Isla van Erasable"], { "For Isla van ": "For Erased ", "For Isla van Er": "For Erased" }],
    ["in the middle of a sentence", ["Next to Isla Er by the door", "Next to Isla Erasable by the door"], { "Next to Isla Er by the door": "Next to Erased by the door" }],
    ["with words put in front meanwhile", ["Isla Erasa", "VIP: Isla Erasa", "VIP: Isla Erasable"], { "Isla Erasa": "Erased", "VIP: Isla Erasa": "VIP: Erased" }],
    ["and typed again in other words", ["Table for Isla Erasa", "Next to Isla Erasable"], { "Table for Isla Erasa": "Table for Erased" }],
    ["with other words behind it", ["Isla Erasa, at the bar", "Next to Isla Erasable"], { "Isla Erasa, at the bar": "Erased, at the bar" }],
    ["with two spaces, and in small letters", ["Next to Isla  Erasa", "next to isla erasa", "Next to Isla Erasable"],
      { "Next to Isla  Erasa": "Next to Erased", "next to isla erasa": "next to Erased" }],
    ["whole, but in small letters", ["isla erasable by the bar", "Isla Erasable by the bar"], { "isla erasable by the bar": "Erased by the bar" }],
    ["with a slip, put right", ["Next to Isla Erasb", "Next to Isla Erable", "Next to Ilsa Erasable by", "Next to Isla Erasable by the door"],
      { "Next to Isla Erasb": "Next to Erased", "Next to Isla Erable": "Next to Erased" }],
    ["with two letters of a short word the wrong way round", ["Next to Ilsa Erasable", "Next to Isla Erasable"], { "Next to Ilsa Erasable": "Next to Erased" }],
    ["the family name first", ["Next to Erasable", "Next to Isla Erasable"], { "Next to Erasable": "Next to Erased" }],
    ["as an address, before and after its @", ["Ask isla.erasable", "Ask ISLA.erasable@", "Ask isla.erasable@exam", "Ask isla.erasable@example.", "Ask isla.erasable@example.test first"],
      { "Ask isla.erasable": "Ask Erased", "Ask ISLA.erasable@": "Ask Erased", "Ask isla.erasable@exam": "Ask Erased", "Ask isla.erasable@example.": "Ask Erased" }],
  ])("%s", (_how, texts, expected) => {
    expect(left(onePiece(texts))).toEqual(expected);
  });

  it("on a piece that went on under another id from its first save, back to its first rest", () => {
    expect(left([...onePiece(["", "By Isla E", "By Isla Era"], "local-1"), ...onePiece(["By Isla Era", "By Isla Erasable"], "chair-1"), ...onePiece(["By Isla E", "By Isla Edwards"], "chair-2"),
      ...onePiece(["Ask Isla Er"], "chair-3")])).toEqual({ "By Isla E": "By Erased", "By Isla Era": "By Erased" });
  });

  it("without the accents that were put in later", () => {
    // In other words than the whole name came to stand in, where nothing but the beginning itself can tell it.
    const [name, typed] = ["Jos\u00e9 Garc\u00eda", "Table for Jose Garci"];
    expect(left(onePiece([typed, `By ${name}`]), [name])).toEqual({ [typed]: "Table for Erased" });
  });

  it("of somebody filed under a number, or under two first names", () => {
    expect(left(onePiece(["Ring 0141 496", "Ring 0141 496 01", "Ring 0141 496 0123"]), ["0141 496 0123"])).toEqual({ "Ring 0141 496": "Ring Erased", "Ring 0141 496 01": "Ring Erased" });
    expect(left(onePiece(["For Sarah and", "For Sarah and Tom"]), ["Sarah and Tom"])).toEqual({ "For Sarah and": "For Erased" });
  });

  it("gives the half itself too, so that another client's full name can be told", () => {
    expect(halfTypedTexts(onePiece(["By Isla Eras", "By Isla Erasable"]), NAMES)).toEqual([{ words: "By Isla Eras", half: "Isla Eras", without: "By Erased" }]);
  });

  it("leaves a text no longer than it was, but for the word itself", () => {
    const label = "Table at the very back, kept for Al Bo";
    expect(left(onePiece([label, `${label}wers`]), ["Al Bowers"])).toEqual({ [label]: "Table at the very back, kept for Erased".slice(0, label.length) });
    expect(left(onePiece(["Al B", "Al Bowers"]), ["Al Bowers"])).toEqual({ "Al B": "Erased" });
  });
});

describe("what is not hers, or cannot be told", () => {
  it.each([
    ["a first name alone", ["Next to Isla", "Next to I", "Next to ", "", "Next to Isla Erasable"]],
    ["another guest who sat there before", ["Next to Isla Edwards", "Next to Isla Evans", "Isla Mackay", "Next to Isla Erasable"]],
    ["the beginning of an address of one word", ["Ask isla", "Ask isla@example.test"]],
    ["the end of somebody else's address", ["Ask anna.isla.erasable", "Ask isla.erasable@example.test"]],
    ["her family name in other words", ["Mr Erasable senior", "Next to Isla Erasable"]],
  ])("%s", (_what, texts) => {
    expect(left(onePiece(texts), [...NAMES, "isla@example.test"])).toEqual({});
  });

  it("is on a piece that never says her name, or without a name to look for", () => {
    expect(left([...onePiece(["Next to Isla Erasa"], "chair-1"), ...onePiece(["Next to Isla Erasable"], "chair-2")])).toEqual({});
    expect(left(onePiece(["Next to Isla Erasa", "Next to Isla Erasable"]), [])).toEqual({});
  });

  it.each([
    ["0141 496 0123", ["Ring 0141 496", "Florist 0141 496 0777, side door", "Ring 0141 496 0123"], ["Ring 0141 496"]],
    ["07700 900111", ["Ring 07700 9001", "Florist 07700 9001, side door", "Ring 07700 900111"], ["Ring 07700 9001"]],
    ["Maria de Souza", ["Beside Maria de", "Maria de Luca, step-free chair", "Beside Maria de Souza"], ["Beside Maria de"]],
    ["Sarah and Tom", ["For Sarah and", "Sarah and James, step-free table", "For Sarah and Tom"], ["For Sarah and"]],
    ["Mary Annabel", ["By Mary Ann", "Mary Ann Jones' table", "Mary Anna-Lee's table", "Mary Anna Jones", "By Mary Annabel"], ["By Mary Ann"]],
  ])("is another person's words that begin like hers (%s), also on the same piece", (name, texts, hers) => {
    expect(Object.keys(left(onePiece(texts), [name]))).toEqual(hers);
  });
});

describe("taking the half out of what was saved", () => {
  it("rewords those texts alone, wherever they stand, and gives back what holds none as it was", () => {
    const texts = new Map([["Beside Maria de", "Beside Erased"]]);
    const saved = { updated: [{ id: "a", before: { notes: "" }, after: { notes: "Beside Maria de" } }], added: [{ object: { notes: "Maria de Luca" } }] };
    expect(withoutHalfTyped(saved, texts)).toEqual({ updated: [{ id: "a", before: { notes: "" }, after: { notes: "Beside Erased" } }], added: [{ object: { notes: "Maria de Luca" } }] });
    const others = { added: [{ object: { notes: "Beside Maria de Luca" } }], count: 3, none: null };
    expect(withoutHalfTyped(others, texts)).toBe(others);
    expect(withoutHalfTyped(saved, new Map())).toBe(saved);
  });

  it("goes through thousands of different notes on one piece in the time of a few", () => {
    const many = Array.from({ length: 5_000 }, (_, at) => `Seat ${String(at)}: Isla Erasable`);
    const started = performance.now();
    expect(left(onePiece(["Seat 7: Isla Erasa", ...many]))).toEqual({ "Seat 7: Isla Erasa": "Seat 7: Erased" });
    expect(performance.now() - started).toBeLessThan(3_000);
  });
});
