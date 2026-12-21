import { describe, expect, it } from "vitest";
import {
  DEFAULT_SYMMETRY, IMAGES, byPerson, byTable, canonicalKey, canonicalText, imageOf, keyHash, localId, markOf, personOf,
  rankRevisions, revisionOf, rowId, tableOf, workValue, type KeyNode,
} from "./canonical-key.js";

// ---------------------------------------------------------------------------
// The key the search gives a state: names renamed by first appearance, each
// role in a space of its own, revisions by rank with gaps capped, and the
// least of four images taken. Each case below fails when its rule is taken out.
// ---------------------------------------------------------------------------

describe("the names of rows and identities", () => {
  it("are renamed by first appearance, so two states that differ only in what their rows are called are one", () => {
    const first: KeyNode = { rows: [rowId("x"), rowId("y"), rowId("x")] };
    const second: KeyNode = { rows: [rowId("p"), rowId("q"), rowId("p")] };
    expect(canonicalText(first)).toBe(canonicalText(second));
    expect(canonicalText(first)).toBe('{"rows":[<i0>,<i1>,<i0>]}');
  });

  it("keep their equalities: a row named twice is not two rows", () => {
    const twice: KeyNode = { rows: [rowId("p"), rowId("q"), rowId("p")] };
    const apart: KeyNode = { rows: [rowId("p"), rowId("q"), rowId("q")] };
    expect(canonicalText(twice)).not.toBe(canonicalText(apart));
  });

  it("are numbered in the order of a fixed walk, whatever order the fields were written in", () => {
    const written: KeyNode = { b: rowId("x"), a: rowId("y") };
    const other: KeyNode = { a: rowId("y"), b: rowId("x") };
    expect(canonicalText(written)).toBe(canonicalText(other));
    expect(canonicalText(written)).toBe('{"a":<i0>,"b":<i1>}');
  });
});

describe("the other names", () => {
  it("local ids have a space of their own: a row and a local id of one text are not one name", () => {
    const apart: KeyNode = [rowId("a"), localId("b")];
    const same: KeyNode = [rowId("a"), localId("a")];
    expect(canonicalText(apart)).toBe("[<i0>,<l0>]");
    expect(canonicalText(same)).toBe("[<i0>,<l0>]");
  });

  it("marks and work values each have a space of their own", () => {
    const tree: KeyNode = [markOf("m-1"), workValue("spot-1"), markOf("m-2"), workValue("spot-1")];
    expect(canonicalText(tree)).toBe("[<m0>,<w0>,<m1>,<w0>]");
  });

  it("work values stay equal when equal and apart when apart", () => {
    const equal: KeyNode = [workValue("x"), workValue("x")];
    const apart: KeyNode = [workValue("x"), workValue("y")];
    expect(canonicalText(equal)).not.toBe(canonicalText(apart));
  });
});

describe("revisions", () => {
  it("are ranked: a state at revisions 5 and 6 is the state at 10 and 11", () => {
    expect(canonicalText([revisionOf(5), revisionOf(6)])).toBe(canonicalText([revisionOf(10), revisionOf(11)]));
    expect(canonicalText([revisionOf(5), revisionOf(6)])).toBe("[<r0>,<r1>]");
  });

  it("keep a gap of one or two", () => {
    expect(canonicalText([revisionOf(5), revisionOf(6)])).not.toBe(canonicalText([revisionOf(5), revisionOf(7)]));
    expect(canonicalText([revisionOf(5), revisionOf(7)])).toBe("[<r0>,<r2>]");
  });

  it("cap a gap at three, so a far revision and a nearer one are the same state", () => {
    expect(canonicalText([revisionOf(5), revisionOf(20)])).toBe(canonicalText([revisionOf(5), revisionOf(8)]));
    expect(canonicalText([revisionOf(5), revisionOf(20)])).toBe("[<r0>,<r3>]");
  });

  it("keep their order and their equality", () => {
    expect(canonicalText([revisionOf(9), revisionOf(4)])).toBe("[<r3>,<r0>]");
    expect(canonicalText([revisionOf(4), revisionOf(4)])).toBe("[<r0>,<r0>]");
  });

  it("are ranked within a scope, so one world's revisions do not shift another's", () => {
    const head = revisionOf(5, "head");
    const master = revisionOf(40, "master");
    expect(canonicalText([head, master])).toBe("[<r0>,<r0>]");
    expect(canonicalText([revisionOf(5), revisionOf(40)])).toBe("[<r0>,<r3>]");
  });

  it("rank a set of numbers by the gap above the one before, never by more than the cap", () => {
    expect([...rankRevisions([3, 4, 9, 10]).entries()]).toEqual([[3, 0], [4, 1], [9, 4], [10, 5]]);
  });
});

describe("what is not a name", () => {
  it("a field's plain value still tells states apart", () => {
    expect(canonicalText({ dirty: true })).not.toBe(canonicalText({ dirty: false }));
    expect(canonicalText({ held: 3 })).not.toBe(canonicalText({ held: revisionOf(3) }));
  });

  it("a text is not mistaken for a name", () => {
    expect(canonicalText(["<i0>"])).not.toBe(canonicalText([rowId("a")]));
  });
});

describe("the key", () => {
  const pages = (one: boolean, other: boolean, last: string): KeyNode => ({
    pages: byPerson({ A: { dirty: one }, B: { dirty: other } }),
    last: personOf(last),
  });

  it("is 128 bits written as 32 hex digits, the same for the same text and apart for another", () => {
    const hash = keyHash("a state");
    expect(hash).toMatch(/^[0-9a-f]{32}$/u);
    expect(keyHash("a state")).toBe(hash);
    expect(keyHash("another state")).not.toBe(hash);
  });

  it("is one for the two pages swapped, with the last writer swapped too", () => {
    expect(canonicalKey(pages(true, false, "A")).hash).toBe(canonicalKey(pages(false, true, "B")).hash);
  });

  it("is two when the pages are swapped and the last writer is not: that is a real difference", () => {
    expect(canonicalKey(pages(true, false, "A")).hash).not.toBe(canonicalKey(pages(false, true, "A")).hash);
  });

  it("is two for the two pages swapped when symmetry is taken out of the search", () => {
    expect(canonicalKey(pages(true, false, "A"), null).hash).not.toBe(canonicalKey(pages(false, true, "B"), null).hash);
  });

  it("is one for the two tables swapped, the places in a list staying where they are", () => {
    const objects = (first: string, second: string): KeyNode => ({
      objects: [{ table: tableOf(first), spot: workValue("s1") }, { table: tableOf(second), spot: workValue("s2") }],
    });
    expect(canonicalKey(objects("T", "U")).hash).toBe(canonicalKey(objects("U", "T")).hash);
    expect(canonicalKey(objects("T", "U"), null).hash).not.toBe(canonicalKey(objects("U", "T"), null).hash);
  });

  it("swaps the entries of a record kept by table", () => {
    const stored = (first: string, second: string): KeyNode => ({ stored: byTable({ T: [workValue(first)], U: [workValue(second), workValue(second)] }) });
    const swappedImage = imageOf(stored("a", "b"), DEFAULT_SYMMETRY, "tables-swapped");
    expect(canonicalText(swappedImage)).toBe(canonicalText({ stored: byTable({ U: [workValue("a")], T: [workValue("b"), workValue("b")] }) }));
  });

  it("is the same from every image of a state, which is what makes it the key of the state", () => {
    const state: KeyNode = {
      pages: byPerson({ A: { dirty: true, held: revisionOf(3) }, B: { dirty: false, held: revisionOf(4) } }),
      last: personOf("A"),
      objects: [{ table: tableOf("T"), id: rowId("r1") }, { table: tableOf("U"), id: rowId("r2") }],
    };
    const expected = canonicalKey(state).hash;
    for (const image of IMAGES) expect(canonicalKey(imageOf(state, DEFAULT_SYMMETRY, image)).hash).toBe(expected);
  });

  it("tells a state that is not a swap of another apart", () => {
    const state = (held: number): KeyNode => ({
      pages: byPerson({ A: { held: revisionOf(held) }, B: { held: revisionOf(4) } }),
    });
    expect(canonicalKey(state(3)).hash).not.toBe(canonicalKey(state(4)).hash);
  });
});
