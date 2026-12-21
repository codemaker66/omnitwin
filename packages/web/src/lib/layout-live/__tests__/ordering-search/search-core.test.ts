import { describe, expect, it } from "vitest";
import {
  FrontierFormatError, ProductSeen, decodeEntry, encodeEntry, expandWithin, mergeFrontiers, ownedBy, ownerShard, productSteps,
  readFrontier, writeFrontier, type Frontier, type FrontierEntry, type FrontierHeader,
} from "./search-core.js";

// ---------------------------------------------------------------------------
// The parts of the search that need no rig. Each case ends the other way when
// its rule is taken out.
// ---------------------------------------------------------------------------

const key = (head: string, tail = "00".repeat(12)): string => `${head}${tail}`;

const HEADER: Omit<FrontierHeader, "count" | "format"> = {
  sweep: "two-pages-coarse", layer: 4, shard: 1, shards: 4, alphabet: "alphabet-one", head: "head-one", master: "master-one", leftover: false,
};

const entry = (hash: string, moves: readonly number[], sleep: readonly number[] = []): FrontierEntry => ({ hash, moves, sleep });

describe("who owns a state", () => {
  it("is the first four bytes of its key, taken as a number, modulo the shards", () => {
    expect(ownerShard(key("00000005"), 4)).toBe(1);
    expect(ownerShard(key("ffffffff"), 7)).toBe(3);
    expect(ownerShard(key("00000010"), 16)).toBe(0);
  });

  it("reads nothing past the first four bytes", () => {
    expect(ownerShard(key("00000005", "ff".repeat(12)), 4)).toBe(ownerShard(key("00000005"), 4));
  });

  it("is always a shard that exists", () => {
    for (const head of ["00000000", "7fffffff", "80000000", "ffffffff", "12345678"]) {
      const shard = ownerShard(key(head), 9);
      expect(shard).toBeGreaterThanOrEqual(0);
      expect(shard).toBeLessThan(9);
    }
  });

  it("refuses what is not a key and a count of shards that is not a count", () => {
    expect(() => ownerShard("abc", 4)).toThrow(RangeError);
    expect(() => ownerShard(key("0000000g"), 4)).toThrow(RangeError);
    expect(() => ownerShard(key("00000005"), 0)).toThrow(RangeError);
    expect(() => ownerShard(key("00000005"), 1.5)).toThrow(RangeError);
  });

  it("keeps only what a shard owns", () => {
    const entries = [entry(key("00000004"), [1]), entry(key("00000005"), [2]), entry(key("00000009"), [3])];
    expect(ownedBy(entries, 1, 4).map((one) => one.moves[0])).toEqual([2, 3]);
  });
});

describe("the file of states a layer is handed on in", () => {
  it("gives back the states it was given, with their strings and their sleep sets", () => {
    const entries = [entry(key("00000001"), [0, 17, 255], [3, 4]), entry(key("00000002"), [], [])];
    const read = readFrontier(writeFrontier(HEADER, entries));
    expect(read.entries).toEqual(entries);
    expect(read.header).toEqual({ ...HEADER, format: 1, count: 2 });
  });

  it("writes one byte a move, two hex digits each", () => {
    expect(encodeEntry(entry(key("0000000a"), [1, 171], [2]))).toBe(`${key("0000000a")}\t01ab\t02`);
    expect(decodeEntry(`${key("0000000a")}\t01ab\t02`)).toEqual(entry(key("0000000a"), [1, 171], [2]));
  });

  it("refuses a move that is not a byte", () => {
    expect(() => encodeEntry(entry(key("00000001"), [256]))).toThrow(FrontierFormatError);
    expect(() => encodeEntry(entry(key("00000001"), [-1]))).toThrow(FrontierFormatError);
    expect(() => encodeEntry(entry(key("00000001"), [1.5]))).toThrow(FrontierFormatError);
  });

  it("refuses a file cut short, which its header says by the count", () => {
    const text = writeFrontier(HEADER, [entry(key("00000001"), [1]), entry(key("00000002"), [2])]);
    const cut = text.slice(0, text.lastIndexOf("\n", text.length - 2) + 1);
    expect(() => readFrontier(cut)).toThrow(/cut short/u);
  });

  it("refuses a file of another format, a header that is not whole, and a line that is not a state", () => {
    const body = `${key("00000001")}\t01\t\n`;
    expect(() => readFrontier("")).toThrow(FrontierFormatError);
    expect(() => readFrontier(`{"format":2}\n`)).toThrow(/format 2/u);
    expect(() => readFrontier(`not json\n`)).toThrow(/not a header/u);
    const whole = { format: 1, ...HEADER, count: 1 };
    expect(readFrontier(`${JSON.stringify(whole)}\n${body}`).entries).toHaveLength(1);
    expect(() => readFrontier(`${JSON.stringify({ ...whole, shard: 4 })}\n${body}`)).toThrow(/incomplete/u);
    expect(() => readFrontier(`${JSON.stringify({ ...whole, count: undefined })}\n${body}`)).toThrow(/incomplete/u);
    expect(() => readFrontier(`${JSON.stringify(whole)}\nnot a state\n`)).toThrow(/not a state/u);
  });

  it("tells a leftover file from a layer's own", () => {
    const read = readFrontier(writeFrontier({ ...HEADER, leftover: true }, []));
    expect(read.header.leftover).toBe(true);
    expect(read.entries).toEqual([]);
  });
});

describe("one owner shard's states from every producer's file", () => {
  const file = (entries: readonly FrontierEntry[], header: Partial<FrontierHeader> = {}): Frontier => readFrontier(writeFrontier({ ...HEADER, ...header }, entries));

  it("keeps a state met twice once, whichever file came first", () => {
    const one = file([entry(key("00000001"), [3, 1])]);
    const other = file([entry(key("00000001"), [2, 9])]);
    expect(mergeFrontiers([one, other]).map((kept) => kept.moves)).toEqual([[2, 9]]);
    expect(mergeFrontiers([other, one]).map((kept) => kept.moves)).toEqual([[2, 9]]);
  });

  it("keeps the shorter string of a state met twice", () => {
    const longer = file([entry(key("00000001"), [0, 5])]);
    const shorter = file([entry(key("00000001"), [9])]);
    expect(mergeFrontiers([longer, shorter]).map((kept) => kept.moves)).toEqual([[9]]);
  });

  it("keeps every other state, shortest strings first", () => {
    const merged = mergeFrontiers([
      file([entry(key("00000002"), [4, 4]), entry(key("00000003"), [1])]), file([entry(key("00000004"), [2, 1])]),
    ]);
    expect(merged.map((kept) => kept.hash)).toEqual([key("00000003"), key("00000004"), key("00000002")]);
  });

  it("is nothing for no files", () => {
    expect(mergeFrontiers([])).toEqual([]);
  });

  it("refuses files of another sweep, layer, shard, alphabet, head or master", () => {
    const base = file([]);
    for (const other of [{ sweep: "other" }, { layer: 5 }, { shard: 2 }, { shards: 8 }, { alphabet: "alphabet-two" }, { head: "head-two" }, { master: "master-two" }]) {
      expect(() => mergeFrontiers([base, file([], other)])).toThrow(FrontierFormatError);
    }
  });
});

describe("the guard of a job", () => {
  const parents = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9];

  it("stops taking chunks once the time is up and leaves the rest", () => {
    let clock = 0;
    const taken: number[][] = [];
    const result = expandWithin(parents, 3, 0, 25, () => clock, (chunk) => { taken.push([...chunk]); clock += 10; });
    expect(taken).toEqual([[0, 1, 2], [3, 4, 5], [6, 7, 8]]);
    expect(result).toEqual({ done: 9, leftover: [9] });
  });

  it("takes everything, the last chunk short, when time allows", () => {
    const taken: number[][] = [];
    const result = expandWithin(parents, 4, 0, 1_000, () => 0, (chunk) => { taken.push([...chunk]); });
    expect(taken).toEqual([[0, 1, 2, 3], [4, 5, 6, 7], [8, 9]]);
    expect(result).toEqual({ done: 10, leftover: [] });
  });

  it("takes nothing when the time was up before it began", () => {
    const result = expandWithin(parents, 3, 0, 25, () => 30, () => { throw new Error("no chunk may be taken"); });
    expect(result).toEqual({ done: 0, leftover: parents });
  });

  it("refuses a chunk that is not a count", () => {
    expect(() => expandWithin(parents, 0, 0, 1, () => 0, () => undefined)).toThrow(RangeError);
  });
});

describe("the search around a known order", () => {
  it("drops a state reached again with as many edits or more, and goes on from one reached with fewer", () => {
    const seen = new ProductSeen();
    expect(seen.offer("a", 2, 3)).toBe(true);
    expect(seen.offer("a", 2, 3)).toBe(false);
    expect(seen.offer("a", 2, 4)).toBe(false);
    expect(seen.offer("a", 2, 2)).toBe(true);
    expect(seen.offer("a", 2, 2)).toBe(false);
  });

  it("keeps states apart by how much of the order is consumed, and by key", () => {
    const seen = new ProductSeen();
    expect(seen.offer("a", 2, 3)).toBe(true);
    expect(seen.offer("a", 3, 3)).toBe(true);
    expect(seen.offer("b", 2, 3)).toBe(true);
    expect(seen.size).toBe(3);
  });

  it("matches the order's next move for nothing, and substitutes, inserts and deletes for an edit each", () => {
    const steps = productSteps([7, 8], 0, 0, [7, 9], 2);
    expect(steps).toEqual([
      { kind: "match", move: 7, j: 1, edits: 0 },
      { kind: "insert", move: 7, j: 0, edits: 1 },
      { kind: "substitute", move: 9, j: 1, edits: 1 },
      { kind: "insert", move: 9, j: 0, edits: 1 },
      { kind: "delete", move: null, j: 1, edits: 1 },
    ]);
  });

  it("cannot match a next move that is not enabled, and substitutes the moves that are", () => {
    const steps = productSteps([8], 0, 1, [7], 2);
    expect(steps).toEqual([
      { kind: "substitute", move: 7, j: 1, edits: 2 },
      { kind: "insert", move: 7, j: 0, edits: 2 },
      { kind: "delete", move: null, j: 1, edits: 2 },
    ]);
  });

  it("spends no more edits than the distance allows", () => {
    expect(productSteps([7, 8], 0, 2, [7, 9], 2)).toEqual([{ kind: "match", move: 7, j: 1, edits: 2 }]);
    expect(productSteps([8], 0, 2, [7], 2)).toEqual([]);
  });

  it("can only insert once the whole order is consumed", () => {
    expect(productSteps([7], 1, 0, [7, 9], 1)).toEqual([
      { kind: "insert", move: 7, j: 1, edits: 1 },
      { kind: "insert", move: 9, j: 1, edits: 1 },
    ]);
  });
});
