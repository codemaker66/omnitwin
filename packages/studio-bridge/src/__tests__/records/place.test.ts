import { PlanDocumentV1Schema, type PlanDocumentV1 } from "@omnitwin/types/plan-document";
import { describe, expect, it } from "vitest";
import { documentOf, piece, pieceId } from "../../model/protocol/made-up.js";
import { placeDocument } from "../../core/records/place.js";
import { emptyLists, exactNumbers, FIXTURES, generated, heldBase, heldIn, heldMember, threeStates, WRITTEN } from "./documents.js";
import { kind, link, studioReads } from "./studio.js";

const SAVED = "2026-12-24T09:30:00.000Z";
type Stored = Readonly<Record<string, unknown>> & { readonly objects: readonly Readonly<Record<string, unknown>>[] };
const placed = (document: PlanDocumentV1, before: string | null = null): Stored => JSON.parse(placeDocument(document, SAVED, before).room) as Stored;
const GENERATED = Array.from({ length: 60 }, (_, seed) => generated(seed));

describe("a document as Studio's room", () => {
  it("an empty plan is placed with no groups key when its table sets are null, and with an empty list when they are an empty list", () => {
    expect(placeDocument(documentOf(), SAVED, null)).toEqual({ room: `{"objects":[],"rev":2,"when":"${SAVED}","selected":null}`, groups: null, count: null, seed: "true" });
    expect(placeDocument(emptyLists.document, SAVED, null)).toEqual({ room: `{"objects":[],"groups":[],"rev":2,"when":"${SAVED}","selected":null}`, groups: '{"version":1,"current":[],"prior":[]}', count: null, seed: "true" });
  });

  it("no placed record has counter 1: the device's goes on by one, and where there is none to go on from it is 2", () => {
    const room = (rev: unknown): string => JSON.stringify({ objects: [], rev, when: SAVED, selected: null });
    const next = [null, "", "{", "null", room(1), room(2), room(41), room("7"), room(-3), room(Number.MAX_SAFE_INTEGER - 2), room(Number.MAX_SAFE_INTEGER - 1), room(undefined)].map((before) => placed(documentOf(), before)["rev"]);
    expect(next).toEqual([2, 2, 2, 2, 2, 3, 42, 2, 2, Number.MAX_SAFE_INTEGER - 1, 2, 2]);
    for (const { document } of [...FIXTURES, ...GENERATED]) expect(placed(document)["rev"]).toBe(2);
  });

  it("no placed object carries a held mark, and a held piece carries no note", () => {
    const given = [heldMember.asLink, heldBase.asLink, ...GENERATED.map(({ document }) => document)];
    expect(given.reduce((sum, document) => sum + heldIn(document).length, 0)).toBeGreaterThan(20);
    for (const document of given) {
      const held = heldIn(document);
      const text = placeDocument(document, SAVED, null).room;
      expect(text).not.toContain("noteHeld");
      const all = placed(document).objects.flatMap((one) => [one, ...((one["stacked"] ?? []) as typeof one[])]);
      for (const one of all.filter(({ id }) => held.includes(String(id)))) expect(Object.hasOwn(one, "notes")).toBe(false);
    }
  });

  it("a note and a mark on one piece is a held piece: its note is not placed", () => {
    expect(placed(documentOf(piece(1, { notes: "for the team", noteHeld: true } as object))).objects[0]).not.toHaveProperty("notes");
  });

  it("numbers are placed as the document has them, never rounded and never turned back into one circle", () => {
    for (const [index, one] of exactNumbers.document.room.pieces.entries()) {
      const { positionX, positionY, positionZ, rotationY, scale } = one;
      expect(placed(exactNumbers.document).objects[index]).toMatchObject({ positionX, positionY, positionZ, rotationY, scale });
    }
  });

  it("a field that is absent stays absent, and one that is null stays null", () => {
    expect(placed(threeStates.document).objects).toEqual(JSON.parse(JSON.stringify(threeStates.document.room.pieces)));
  });

  it("the selected piece is kept when it still stands, and nothing is selected when it does not", () => {
    const before = (selected: unknown): string => JSON.stringify({ objects: [], rev: 5, when: SAVED, selected });
    const document = documentOf(piece(1), piece(2));
    expect([pieceId(2), pieceId(3), null, 7, undefined].map((selected) => placed(document, before(selected))["selected"])).toEqual([pieceId(2), null, null, null, null]);
    expect(placed(document, "{")["selected"]).toBeNull();
    // Studio selects what stands on the floor: a piece that is in a stack by now is not selected.
    const stacked = documentOf(piece(1, { stacked: [piece(2) as object] } as object));
    expect(placed(stacked, before(pieceId(2)))["selected"]).toBeNull();
  });

  it("the time is the server's own of the save, and the count, the groups and the marker are Studio's records of them", () => {
    const document: PlanDocumentV1 = { ...documentOf(piece(1), piece(2)), counts: { plannedGuests: 120 }, rigidGroups: { current: [[pieceId(1), pieceId(2)]], prior: [] } };
    const texts = placeDocument(document, SAVED, null);
    expect(placed(document)["when"]).toBe(SAVED);
    expect([texts.count, texts.groups, texts.seed]).toEqual(['{"n":120}', JSON.stringify({ version: 1, current: [[pieceId(1), pieceId(2)]], prior: [] }), "true"]);
  });

  it("the keys stand in the order Studio writes them, so that a text of Studio's and one placed read alike", () => {
    const own = Object.keys(link.seedHall() as object);
    expect(Object.keys(placed(emptyLists.document))).toEqual(own);
    const dinner = FIXTURES.find(({ name }) => name === "dinner")?.document ?? documentOf();
    const [sample] = (link.seedHall() as Stored).objects;
    const first = Object.keys(placed(dinner).objects[0] ?? {});
    expect(first.filter((key) => Object.hasOwn(sample ?? {}, key))).toEqual(Object.keys(sample ?? {}).filter((key) => first.includes(key)));
  });

  it("what was given is not changed by placing it", () => {
    for (const { document } of [...FIXTURES, ...WRITTEN]) {
      const before = JSON.stringify(document);
      placeDocument(document, SAVED, null);
      expect(JSON.stringify(document)).toBe(before);
    }
  });

  it("T5: Studio's own reader takes every room placed from a plan it can draw, and the four it refuses are refused for what is stored", () => {
    for (let seed = 0; seed < 60; seed += 1) expect(studioReads(placeDocument(generated(seed, true).document, SAVED, null).room), String(seed)).not.toBeNull();
    const refused = [...FIXTURES, ...WRITTEN].filter(({ document }) => studioReads(placeDocument(document, SAVED, null).room) === null).map(({ name }) => name);
    // A piece of no size and one far outside the hall; a chair whose style is an empty text on one that has none; every number at its bound.
    expect(refused).toEqual(["odd-values", "odd-values, by link", "absent, null and a value", "every text and list at its bound"]);
  });

  it("a text of characters that are written as pairs is longer to Studio's reader than to the server: such a plan is placed whole, and is one Studio cannot show", () => {
    const styled = (length: number): PlanDocumentV1 => documentOf(piece(1, { assetDefinitionId: kind("round-table-6ft"), centerpiece: "\u{1F339}".repeat(length) }));
    for (const length of [40, 41, 80]) expect(PlanDocumentV1Schema.safeParse(styled(length)).success).toBe(true);
    expect([40, 41, 80].map((length) => studioReads(placeDocument(styled(length), SAVED, null).room) !== null)).toEqual([true, false, false]);
  });
});
