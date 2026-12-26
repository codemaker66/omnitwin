import { describe, expect, it } from "vitest";
import { readCount, readGroups, readRoom } from "../../core/records/studio-texts.js";
import { link, studioGroups, studioReads, studioTakesGroups } from "./studio.js";

const WHEN = "2026-12-24T12:00:00.000Z";
const A = "c0000000-0000-4000-8000-000000000001";
const B = "c0000000-0000-4000-8000-000000000002";
const C = "c0000000-0000-4000-8000-000000000003";
const D = "c0000000-0000-4000-8000-000000000004";
const placed = (id: string, more: object = {}): object => ({ id, assetDefinitionId: link.catalogue["lectern"]?.id, positionX: 0, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, ...more });
const roomOf = (more: object = {}): string => JSON.stringify({ objects: [placed(A), placed(B)], rev: 2, when: WHEN, selected: null, ...more });
const without = (key: string): string => JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(roomOf()) as object).filter(([name]) => name !== key)));

describe("Studio's room, as Studio reads it", () => {
  it("a room it can read is the record, every key of it as it stands", () => {
    const text = roomOf({ groups: [{ groupId: "one", ids: [A] }], selected: A });
    expect(studioReads(text)).not.toBeNull();
    expect(readRoom(text)).toEqual(JSON.parse(text));
    expect(readRoom(roomOf({ objects: [] }))).toMatchObject({ objects: [] });
  });

  it("a room that is not there is a fault of its own, and never an empty room", () => {
    expect(readRoom(null)).toBe("room-missing");
  });

  it.each([
    ["", "nothing written under the key"], ["{", "a text cut short"], ["null", "null"], ["[]", "a list"], ["7", "a number"], ['"room"', "a text"], ["{}", "an empty record"],
    [without("objects"), "no pieces"], [roomOf({ objects: null }), "pieces that are null"], [roomOf({ objects: {} }), "pieces that are no list"],
    [without("rev"), "no counter"], [roomOf({ rev: 0 }), "a counter of 0"], [roomOf({ rev: 1.5 }), "half a counter"], [roomOf({ rev: "2" }), "a counter in words"],
    [roomOf({ rev: Number.MAX_SAFE_INTEGER }), "a counter at its end"], [roomOf({ rev: -2 }), "a counter below nothing"],
    [without("when"), "no time"], [roomOf({ when: "yesterday" }), "a time nobody can read"], [roomOf({ when: 5 }), "a time that is a number"],
  ])("what Studio cannot read is unreadable here too: %s (%s)", (text) => {
    expect(studioReads(text)).toBeNull();
    expect(readRoom(text)).toBe("room-unreadable");
  });

  it("Studio's sample room, which counts its first write, was not made from the plan: Studio reads it and the bridge does not", () => {
    const sample = JSON.stringify(link.seedHall());
    expect(studioReads(sample)).not.toBeNull();
    expect(readRoom(sample)).toBe("room-not-placed");
    expect(readRoom(roomOf({ rev: 1 }))).toBe("room-not-placed");
    expect(readRoom(roomOf({ rev: Number.MAX_SAFE_INTEGER - 1 }))).toMatchObject({ rev: Number.MAX_SAFE_INTEGER - 1 });
  });
});

describe("the groups that move as one, as Studio reads them", () => {
  const room = roomOf({ objects: [placed(A), placed(B), placed(C), placed(D)] });
  const groups = (more: object = {}): string => JSON.stringify({ version: 1, current: [[A, B]], prior: [], ...more });

  it("no record is no groups, and the record Studio writes itself is read whole", () => {
    expect(readGroups(null)).toBeNull();
    const written = studioGroups(room, null, [0, 1], true);
    expect(written).not.toBeNull();
    expect(readGroups(written)).toEqual({ version: 1, current: [[A, B]], prior: [] });
    const emptied = studioGroups(room, written, [0, 1], false);
    expect(readGroups(emptied)).toEqual({ version: 1, current: [], prior: [] });
  });

  it.each([
    [groups(), true], [groups({ prior: [[C, D]] }), true], [groups({ current: [] }), true], [groups({ current: [["one", "x".repeat(120)]] }), true], [groups({ later: 1 }), true],
    ["", false], ["{", false], ["null", false], ["[]", false], ["{}", false], [groups({ version: 2 }), false], [groups({ version: "1" }), false],
    [groups({ current: null }), false], [groups({ prior: undefined }), false], [groups({ current: [A, B] }), false], [groups({ current: [[A]] }), false],
    [groups({ current: [[A, A]] }), false], [groups({ prior: [[B, C]] }), false], [groups({ current: [[A, 5]] }), false], [groups({ current: [["", A]] }), false],
    [groups({ current: [["x".repeat(121), A]] }), false],
  ])("Studio's reader and this one agree on %s: %s", (text, reads) => {
    expect(studioTakesGroups(room, text)).toBe(reads);
    if (reads) expect(readGroups(text)).toEqual(JSON.parse(text));
    else expect(readGroups(text)).toBe("groups-unreadable");
  });
});

describe("the planned guests", () => {
  it("no record is no number, and one that says none is one", () => {
    expect(readCount(null)).toBeNull();
    for (const record of [{ n: 120 }, { n: null }, {}]) expect(readCount(JSON.stringify(record))).toEqual(record);
  });

  it.each(["", "{", "null", "[]", "120", '"120"'])("a text that is no record is a fault, and never no number: %s", (text) => {
    expect(readCount(text)).toBe("count-unreadable");
  });
});
