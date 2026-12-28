import type { PlanDocumentV1 } from "@omnitwin/types/plan-document";
import { describe, expect, it } from "vitest";
import { composeDocument } from "../../core/records/compose.js";
import { namesPieces, RECORD_NAMES } from "../../core/records/names.js";
import { placeDocument } from "../../core/records/place.js";
import { renewIds } from "../../core/records/renew.js";
import type { StudioTexts } from "../../core/records/studio-texts.js";
import { documentOf, piece, pieceId } from "../../model/protocol/made-up.js";
import { FIXTURES, generated, WRITTEN } from "./documents.js";
import { link, studioReads } from "./studio.js";

const SAVED = "2026-12-24T09:30:00.000Z";
const newId = (count: number): string => `e0000000-0000-4000-8000-${String(count).padStart(12, "0")}`;
const counting = (): () => string => { let made = 0; return () => newId(made += 1); };
const placed = (document: PlanDocumentV1, selected: string | null = null): StudioTexts =>
  placeDocument(document, SAVED, JSON.stringify({ objects: [], rev: 4, when: SAVED, selected }));
const composed = (texts: Pick<StudioTexts, "room" | "groups">): PlanDocumentV1 => {
  const made = composeDocument({ ...texts, count: null }, []);
  if (made.kind !== "document") throw new Error(JSON.stringify(made));
  return made.document;
};

const laid: PlanDocumentV1 = {
  ...documentOf(
    piece(1, { groupId: "one", label: "Top table" }), piece(2, { groupId: "one", stacked: [piece(5) as object] as never }), piece(3, { groupId: "alone" }), piece(4, { groupId: null }),
  ),
  rigidGroups: { current: [[pieceId(1), pieceId(3)]], prior: [[pieceId(8), pieceId(9)]] },
};
// The third id of the set is a chair that was taken away: Studio reads it when the count goes up again.
const withSet: PlanDocumentV1 = { ...laid, room: { ...laid.room, tableSets: [{ groupId: "one", ids: [pieceId(1), pieceId(2), pieceId(7)] }] } };

describe("ids, renewed in every record that names them", () => {
  it("every piece, stack member and table set gets a new id through one map, and the room, its table sets, the rigid groups and the selection agree afterwards", () => {
    const before = placed(withSet, pieceId(3));
    const after = renewIds(before, "all", counting());
    if (after === null) throw new Error("not renewed");
    const { ids } = after;
    const to = (id: string): string => ids.get(id) ?? "";
    const document = composed(after);
    expect(document.room.pieces.map(({ id, groupId }) => [id, groupId])).toEqual([[to(pieceId(1)), to("one")], [to(pieceId(2)), to("one")], [to(pieceId(3)), to("alone")], [to(pieceId(4)), null]]);
    expect(document.room.pieces[1]?.stacked?.[0]?.id).toBe(to(pieceId(5)));
    expect(document.room.tableSets).toEqual([{ groupId: to("one"), ids: [to(pieceId(1)), to(pieceId(2)), to(pieceId(7))] }]);
    expect(document.rigidGroups).toEqual({ current: [[to(pieceId(1)), to(pieceId(3))]], prior: [[to(pieceId(8)), to(pieceId(9))]] });
    expect(JSON.parse(after.room)).toMatchObject({ selected: to(pieceId(3)), rev: 5 });
    expect([...ids.keys()].sort()).toEqual([...[1, 2, 3, 4, 5, 7, 8, 9].map(pieceId), "alone", "one"].sort());
    expect(new Set(ids.values()).size).toBe(ids.size);
    // No old id is left anywhere: to the platform they are another plan's rows.
    for (const text of [after.room, after.groups]) for (const old of [1, 2, 3, 4, 5, 7, 8, 9]) expect(text).not.toContain(pieceId(old));
  });

  it("when ids are named, only those change, wherever they stand, and no set of a table gets another name", () => {
    const before = placed(withSet, pieceId(2));
    const after = renewIds(before, [pieceId(2), pieceId(5), pieceId(8), "one"], counting());
    if (after === null) throw new Error("not renewed");
    const swap = (text: string | null): string => [[2, 1], [5, 2], [8, 3]].reduce((now, [old, made]) => now.replaceAll(pieceId(old ?? 0), `new ${String(made)}`), String(text));
    const back = (text: string | null): string => [1, 2, 3].reduce((now, made) => now.replaceAll(newId(made), `new ${String(made)}`), String(text));
    expect([back(after.room), back(after.groups)]).toEqual([swap(before.room), swap(before.groups)]);
    expect([...after.ids.keys()]).toEqual([2, 5, 8].map(pieceId));
  });

  it("the renewed records, composed, give the document with its ids mapped and nothing else changed", () => {
    for (const { name, document } of [...FIXTURES, ...WRITTEN, ...Array.from({ length: 40 }, (_, seed) => generated(seed))]) {
      const before = { ...placed(document), count: null };
      const after = renewIds(before, "all", counting());
      if (after === null) throw new Error("not renewed");
      const was = composed(before);
      const mapped = JSON.stringify(was, (key, value: unknown) => (typeof value === "string" && ["id", "groupId"].includes(key) ? after.ids.get(value)
        : Array.isArray(value) && value.every((one) => typeof one === "string") ? value.map((one: string) => after.ids.get(one)) : value));
      expect(composed(after), name).toEqual(JSON.parse(mapped));
      expect([...after.ids].every(([old, made]) => old !== made), name).toBe(true);
    }
  });

  it("Studio reads the renewed room as it read the old one: the same furniture, each chair at its table", () => {
    const shape = (room: string): unknown => studioReads(room)?.map(({ slug, seats, stacked }) => [slug, seats.length, stacked?.length]);
    for (let seed = 0; seed < 40; seed += 1) {
      const before = placed(generated(seed, true).document);
      expect(shape(renewIds(before, "all", counting())?.room ?? ""), String(seed)).toEqual(shape(String(before.room)));
    }
  });

  it("a room with no groups record has none afterwards, and a note stays with its piece", () => {
    const after = renewIds(placed(documentOf(piece(1, { notes: "Ask Anna" }))), "all", counting());
    expect(after?.groups).toBeNull();
    expect(composed(after ?? { room: null, groups: null }).room.pieces).toEqual([{ ...piece(1, { notes: "Ask Anna" }), id: newId(1) }]);
  });

  it("nothing is renewed in records that cannot be read, or in Studio's sample", () => {
    const whole = placed(laid);
    for (const texts of [{ ...whole, room: null }, { ...whole, room: "{" }, { ...whole, room: JSON.stringify(link.seedHall()) }, { ...whole, groups: "{" }]) expect(renewIds(texts, "all", counting())).toBeNull();
  });

  it("a plan whose list, cards, people, enquiry or stall board names pieces has its ids renewed around none of them, and the event, the set-ups and the count name none", () => {
    const naming = RECORD_NAMES.filter(({ name }) => namesPieces(name)).map(({ name }) => name);
    expect(naming).toEqual(["list", "cards", "market", "people", "request"]);
    expect(["market/fair", "people/one", "request/one", "a name nobody has placed", "event", "setups", "printed", "meal", "count", "seed"].map(namesPieces)).toEqual([true, true, true, true, false, false, false, false, false, false]);
  });
});
