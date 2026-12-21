import { describe, expect, it } from "vitest";
import {
  clusterKey, clusters, foldUnderSmaller, isPlainTitle, isSubsequence, minimise, titleFromSteps, type Finding,
} from "./findings.js";

// ---------------------------------------------------------------------------
// What the search does with a losing string. Each case ends the other way when
// its rule is taken out.
// ---------------------------------------------------------------------------

const word = (text: string): string[] => text.split("");

describe("shrinking a losing string", () => {
  it("leaves out every move that does not matter", () => {
    const loses = (candidate: readonly string[]): boolean => isSubsequence(["a", "b"], candidate);
    const result = minimise(word("zazzbzz"), loses);
    expect(result.moves).toEqual(["a", "b"]);
    expect(result.complete).toBe(true);
  });

  it("leaves out a run of moves in one question", () => {
    // Loses while an a stands before a b with an x between them; the moves between that are not an x all go.
    const loses = (candidate: readonly string[]): boolean => {
      const first = candidate.indexOf("a");
      const last = candidate.lastIndexOf("b");
      return first >= 0 && last > first && candidate.slice(first, last).includes("x");
    };
    const result = minimise(word("ayyyxyyyb"), loses);
    expect(result.moves).toEqual(["a", "x", "b"]);
  });

  it("leaves out two moves that are not next to each other when neither can go alone", () => {
    // Loses when it holds an a and a b and an even number of moves: no single move, and no run, can go; the two x moves can.
    const loses = (candidate: readonly string[]): boolean => candidate.includes("a") && candidate.includes("b") && candidate.length % 2 === 0;
    const result = minimise(["a", "x", "b", "y"], loses);
    expect(result.moves).toEqual(["a", "b"]);
  });

  it("keeps the string when nothing can go", () => {
    const loses = (candidate: readonly string[]): boolean => candidate.join("") === "ab";
    expect(minimise(word("ab"), loses).moves).toEqual(["a", "b"]);
  });

  it("never asks about the empty string", () => {
    const asked: number[] = [];
    minimise(word("abc"), (candidate) => { asked.push(candidate.length); return true; });
    expect(asked.every((length) => length > 0)).toBe(true);
  });

  it("only asks about strings shorter than the one it holds", () => {
    const asked: number[] = [];
    minimise(word("abcd"), (candidate) => { asked.push(candidate.length); return candidate.includes("a"); });
    expect(Math.max(...asked)).toBeLessThan(4);
  });

  it("gives back the best string so far when its questions run out, and says so", () => {
    const loses = (candidate: readonly string[]): boolean => isSubsequence(["a", "b"], candidate);
    // Seventeen questions go before the first omission is found (the run of two z moves in the middle): two of six moves, three
    // of five, four of four, five of three, then three of two.
    const result = minimise(word("zazzbzz"), loses, { maxCalls: 17 });
    expect(result.complete).toBe(false);
    expect(result.calls).toBe(17);
    expect(isSubsequence(["a", "b"], result.moves)).toBe(true);
    expect(result.moves).toHaveLength(5);
    expect(minimise(word("zazzbzz"), loses, { maxCalls: 2 })).toMatchObject({ complete: false, calls: 2 });
  });

  it("is a fixed point: shrinking what it gave back changes nothing", () => {
    const loses = (candidate: readonly string[]): boolean => isSubsequence(["a", "c"], candidate);
    const once = minimise(word("abcabc"), loses).moves;
    expect(minimise(once, loses).moves).toEqual(once);
  });
});

describe("what one string holds of another", () => {
  it("is a subsequence when its moves come in the same order with others between", () => {
    expect(isSubsequence(["a", "c"], word("abc"))).toBe(true);
    expect(isSubsequence(["c", "a"], word("abc"))).toBe(false);
    expect(isSubsequence([], word("abc"))).toBe(true);
    expect(isSubsequence(["a", "a"], word("abc"))).toBe(false);
  });
});

describe("strings that contain a smaller losing one", () => {
  const finding = (moves: string): { readonly moves: readonly string[]; readonly name: string } => ({ moves: word(moves), name: moves });

  it("are folded under the smallest they contain, and the smaller stand alone", () => {
    const small = finding("ab");
    const larger = finding("axb");
    const unrelated = finding("cd");
    const folded = foldUnderSmaller([larger, unrelated, small]);
    expect(folded.roots.map((one) => one.name)).toEqual(["cd", "ab"]);
    expect(folded.under.get(small)?.map((one) => one.name)).toEqual(["axb"]);
    expect(folded.under.get(unrelated)).toEqual([]);
  });

  it("do not fold a string under one of its own length", () => {
    const folded = foldUnderSmaller([finding("ab"), finding("ab")]);
    expect(folded.roots).toHaveLength(2);
  });

  it("fold under the smallest root, not under a root that was itself folded", () => {
    const folded = foldUnderSmaller([finding("abc"), finding("ab"), finding("axbyc")]);
    expect(folded.roots.map((one) => one.name)).toEqual(["ab"]);
    expect(folded.under.get(folded.roots[0] ?? finding(""))?.map((one) => one.name).sort()).toEqual(["abc", "axbyc"]);
  });
});

describe("families of findings", () => {
  const shape = { class: "older-than-master", tableRole: "the table taken away", kinds: ["take", "save", "put back"], firstDivergingKind: "save" };

  it("are told by the class, the table's role, the bag of move kinds and the first move that diverges", () => {
    expect(clusterKey(shape)).toBe("older-than-master | the table taken away | put back + save + take | save");
  });

  it("do not depend on the order of the kinds", () => {
    expect(clusterKey({ ...shape, kinds: ["put back", "take", "save"] })).toBe(clusterKey(shape));
  });

  it("are apart when any of the four differs", () => {
    const base = clusterKey(shape);
    expect(clusterKey({ ...shape, class: "stored-twice" })).not.toBe(base);
    expect(clusterKey({ ...shape, tableRole: "the table put back" })).not.toBe(base);
    expect(clusterKey({ ...shape, kinds: ["take", "save"] })).not.toBe(base);
    expect(clusterKey({ ...shape, firstDivergingKind: "read" })).not.toBe(base);
  });

  it("are counted, each with its smallest string and its earliest losing prefix", () => {
    const make = (moves: readonly number[], losingPrefix: number, kinds = shape.kinds): Finding => ({ ...shape, kinds, moves, losingPrefix });
    const found = clusters([
      make([1, 2, 3, 4], 4), make([1, 2, 3], 3), make([5, 1, 2, 3], 2), make([9], 1, ["edit"]),
    ]);
    expect(found).toHaveLength(2);
    expect(found[0]).toMatchObject({ count: 3, earliestLosingPrefix: 2 });
    expect(found[0]?.smallest.moves).toEqual([1, 2, 3]);
    expect(found[1]).toMatchObject({ count: 1, earliestLosingPrefix: 1 });
  });

  it("are listed the larger first", () => {
    const make = (kind: string, count: number): Finding[] => Array.from({ length: count }, (_one, at) => ({
      ...shape, kinds: [kind], moves: [at], losingPrefix: 1,
    }));
    const found = clusters([...make("one", 1), ...make("two", 3), ...make("three", 2)]);
    expect(found.map((cluster) => cluster.count)).toEqual([3, 2, 1]);
  });
});

describe("the title of a named case", () => {
  it("is plain when it holds no letter beside a digit", () => {
    expect(isPlainTitle("stands once when the colleague puts it back")).toBe(true);
    expect(isPlainTitle("stands once when t2 is put back")).toBe(false);
    expect(isPlainTitle("goes when 2x are taken")).toBe(false);
    expect(isPlainTitle("stands after 2 saves")).toBe(true);
    expect(isPlainTitle("   ")).toBe(false);
  });

  it("is an outcome and the steps of the story", () => {
    expect(titleFromSteps("stands as the colleague left it", ["the person takes it away", "the colleague changes it"]))
      .toBe("stands as the colleague left it when the person takes it away, then the colleague changes it");
  });

  it("refuses a story with a code in it", () => {
    expect(() => titleFromSteps("stands", ["page b2 saves"])).toThrow(RangeError);
  });
});
