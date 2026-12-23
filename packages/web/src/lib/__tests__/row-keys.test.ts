import { describe, expect, it } from "vitest";
import { firstRows, rowsAfter } from "../row-keys.js";

const [a, b, c, d] = [{ name: "a" }, { name: "b" }, { name: "c" }, { name: "d" }];

describe("the keys of a list's rows", () => {
  const start = firstRows([a, b, c]);

  it("are one each", () => {
    expect(start.keys).toEqual([0, 1, 2]);
    expect(firstRows([]).keys).toEqual([]);
  });

  it("stay with their rows when one is taken out, wherever it stood", () => {
    expect(rowsAfter(start, [b, c]).keys).toEqual([1, 2]);
    expect(rowsAfter(start, [a, c]).keys).toEqual([0, 2]);
    expect(rowsAfter(start, [a, b]).keys).toEqual([0, 1]);
    expect(rowsAfter(start, []).keys).toEqual([]);
  });

  it("stay when what is in a row changes", () => {
    const changed = rowsAfter(start, [a, { name: "b, changed" }, c]);
    expect(changed.keys).toEqual([0, 1, 2]);
    expect(rowsAfter(changed, changed.list.slice(1)).keys).toEqual([1, 2]);
  });

  it("are new for a row put in, at the foot or where one was taken from, and never one used before", () => {
    const added = rowsAfter(start, [a, b, c, d]);
    expect(added.keys).toEqual([0, 1, 2, 3]);
    const without = rowsAfter(added, [a, c, d]);
    expect(without.keys).toEqual([0, 2, 3]);
    expect(rowsAfter(without, [a, b, c, d]).keys).toEqual([0, 4, 2, 3]);
  });

  it("are still one each for rows that are the same object", () => {
    const same = firstRows([a, a, a]);
    const fewer = rowsAfter(same, [a, a]);
    expect(new Set(fewer.keys).size).toBe(2);
    const more = rowsAfter(fewer, [a, a, a, a]);
    expect(new Set(more.keys).size).toBe(4);
  });
});
