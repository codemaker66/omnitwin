import { planDocumentDigest, type PlanDocumentV1 } from "@omnitwin/types/plan-document";
import { describe, expect, it } from "vitest";
import { composeDocument } from "../../core/records/compose.js";
import { placeDocument } from "../../core/records/place.js";
import { beside, storageOver, withGlobals } from "./beside.js";
import { FIXTURES, generated } from "./documents.js";
import { link, studioGroups, studioReads, type DrawnPiece } from "./studio.js";

// ---------------------------------------------------------------------------
// What Studio writes over a room the bridge placed, by Studio's own code: each
// of its edits is made on the device's text and committed, and what stands
// there afterwards is composed. The one thing in the way of Studio's is the
// key: here it is its own of today, and never the scope's.
// ---------------------------------------------------------------------------

interface Item extends DrawnPiece { readonly category: string; readonly x: number; readonly z: number; readonly angle: number }
interface Prepared { commit(): boolean }
interface Link {
  readHall(): readonly Item[] | null;
  saveHall(next: readonly Item[]): boolean;
  prepareService(id: string, options: object, all: boolean): Prepared | null;
  prepareHallPieces(edit: (room: { objects: { id: string }[] }, current: readonly Item[]) => () => boolean): Prepared | null;
}
const studio = await beside<Link>("studio/plan-link.js");
const { applyStack } = await beside<{ readonly applyStack: (room: object, layout: readonly Item[], action: object) => void }>("studio/stackEdit.js");
const { prepareWalkEdit } = await beside<{ readonly prepareWalkEdit: (layout: readonly Item[], linked: boolean, action: object) => Prepared }>("studio/walkEdit.js");
const { reflowChairs } = await beside<{ readonly reflowChairs: (snapshot: object, rows: readonly object[], ids: readonly (readonly string[])[]) => { readonly room: object } }>("studio/chairLayout.js");
const { replacement } = await beside<{ readonly replacement: (style: string | null, count?: number) => Prepared }>("studio/layoutChange.js");

const SAVED = "2026-12-24T09:30:00.000Z";
const dinner = FIXTURES.find(({ name }) => name === "dinner")?.document;
if (dinner === undefined) throw new Error("no dinner");

/** The plan after Studio's own act over it, as the bridge composes it. */
function after(document: PlanDocumentV1, act: (layout: readonly Item[], kept: Map<string, string>) => void): PlanDocumentV1 {
  const texts = placeDocument(document, SAVED, null);
  const kept = new Map([[link.hallKey, texts.room]]);
  withGlobals({ localStorage: storageOver(kept), sessionStorage: storageOver(new Map()) }, () => {
    const layout = studio.readHall();
    expect(kept.get(link.hallKey)).toBe(texts.room);
    if (layout === null) throw new Error("Studio does not read the room");
    act(layout, kept);
  });
  expect(kept.get(link.hallKey)).not.toBe(texts.room);
  const made = composeDocument({ ...texts, room: kept.get(link.hallKey) ?? null }, []);
  if (made.kind !== "document") throw new Error(JSON.stringify(made));
  expect(made.digest).toBe(planDocumentDigest(made.document));
  return made.document;
}
const done = (prepared: Prepared | null): void => { expect(prepared?.commit()).toBe(true); };
const idsOf = (document: PlanDocumentV1): readonly string[] => document.room.pieces.flatMap((piece) => [piece.id, ...(piece.stacked ?? []).map(({ id }) => id)]);
const still = (document: PlanDocumentV1): readonly unknown[] => document.room.pieces.map(({ positionX: _x, positionZ: _z, rotationY: _turn, ...rest }) => rest);

describe("every record Studio's own code writes is a plan", () => {
  it("opening a placed room writes nothing into it, a fixture or a generated plan it can draw", () => {
    for (const { name, document } of [{ name: "dinner", document: dinner }, ...Array.from({ length: 30 }, (_, seed) => generated(seed, true))]) {
      const { room } = placeDocument(document, SAVED, null);
      const kept = new Map([[link.hallKey, room]]);
      expect(withGlobals({ localStorage: storageOver(kept) }, () => studio.readHall()), name).not.toBeNull();
      expect([...kept.values()], name).toEqual([room]);
    }
  });

  it("a table that is moved moves with its chairs, and nothing else of the plan is another", () => {
    const moved = after(dinner, (layout) => { expect(studio.saveHall(layout.map((item) => (item.id === layout[0]?.id ? { ...item, z: item.z + 0.01 } : item)))).toBe(true); });
    expect(still(moved)).toEqual(still(dinner));
    const places = moved.room.pieces.filter((piece, index) => piece.positionZ !== dinner.room.pieces[index]?.positionZ);
    expect(places.length).toBe(1 + (studioReads(placeDocument(dinner, SAVED, null).room)?.[0]?.seats.length ?? -1));
    expect({ ...moved, room: null }).toEqual({ ...dinner, room: null });
  });

  it("a service that is laid on every table, and a chair added to one and taken from another", () => {
    const laid = after(dinner, (layout) => { done(studio.prepareService(layout[0]?.id ?? "", { plates: true, glasses: true, flowers: false }, true)); });
    expect(new Set(laid.room.pieces.map(({ tableSetting }) => tableSetting).filter((setting) => typeof setting === "string")).size).toBe(1);
    expect(idsOf(laid)).toEqual(idsOf(dinner));
    // Studio changes the chairs of a table that has a set, as its own rooms have and one from the older planner does not.
    const names = [...new Set(dinner.room.pieces.flatMap(({ groupId }) => (typeof groupId === "string" ? [groupId] : [])))];
    const tableSets = names.map((groupId) => ({ groupId, ids: dinner.room.pieces.filter((piece) => piece.groupId === groupId).map(({ id }) => id) }));
    const chairs = after({ ...dinner, room: { ...dinner.room, tableSets } }, (layout, kept) => {
      const [one, , other] = layout.filter(({ seats }) => seats.length > 1);
      if (one === undefined || other === undefined) throw new Error("no two tables");
      const row = (table: Item): object => ({ id: table.id, seatIds: table.seats.map(({ id }) => id), order: table.seats.map((_, index) => index) });
      const added = crypto.randomUUID();
      const { room } = reflowChairs(JSON.parse(kept.get(link.hallKey) ?? "") as object, [row(one), row(other)], [[...one.seats.map(({ id }) => id), added], other.seats.slice(1).map(({ id }) => id)]);
      kept.set(link.hallKey, JSON.stringify(room));
      expect(JSON.stringify(room)).toContain(added);
    });
    expect(chairs.room.pieces.length).toBe(dinner.room.pieces.length);
    const added = idsOf(chairs).filter((id) => !idsOf(dinner).includes(id));
    expect([added.length, chairs.room.tableSets?.map(({ ids }) => ids.length), chairs.room.tableSets?.[0]?.ids.at(-1)]).toEqual([1, tableSets.map(({ ids }, index) => ids.length + ([1, 0, -1][index] ?? 0)), added[0]]);
  });

  it("chairs put on one another, one more on top, and one taken off: the stack is the document's, from the bottom up", () => {
    const loose: PlanDocumentV1 = { ...dinner, room: { ...dinner.room, tableSets: null, pieces: Array.from({ length: 3 }, (_, index) => ({ id: `c1000000-0000-4000-8000-00000000000${String(index)}`, assetDefinitionId: link.catalogue["chiavari-chair"]?.id ?? "", positionX: index * 2, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, notes: `chair ${String(index)}` })) } };
    const stack = (action: object) => (): void => { done(studio.prepareHallPieces((room, current) => { applyStack(room, current, action); return () => true; })); };
    const joined = after(loose, stack({ anchor: 0, others: [1, 2] }));
    expect(joined.room.pieces.map(({ id, stacked }) => [id, stacked?.map((member) => [member.id, member.notes, member.groupId])])).toEqual([[idsOf(loose)[0], [[idsOf(loose)[1], "chair 1", null], [idsOf(loose)[2], "chair 2", null]]]]);
    const taller = after(joined, stack({ anchor: 0, extra: 1 }));
    expect([idsOf(taller).slice(0, 3), idsOf(taller).length, taller.room.pieces[0]?.stacked?.at(-1)?.notes]).toEqual([idsOf(loose), 4, ""]);
    const lower = after(joined, stack({ anchor: 0, take: "beside" }));
    expect([lower.room.pieces.map(({ id }) => id), lower.room.pieces[0]?.stacked?.length, lower.room.pieces[1]?.notes]).toEqual([[idsOf(loose)[0], idsOf(loose)[2]], 1, "chair 2"]);
  });

  it("a piece placed and a piece taken away while walking through the room", () => {
    const placed = after(dinner, (layout) => { done(prepareWalkEdit(layout, true, { slug: "lectern", point: { kind: "floor", x: 0.2, z: -0.4 }, angle: 0 })); });
    expect([placed.room.pieces.length, placed.room.pieces.at(-1)?.assetDefinitionId]).toEqual([dinner.room.pieces.length + 1, link.catalogue["lectern"]?.id]);
    const taken = after(placed, (layout) => { done(prepareWalkEdit(layout, true, { index: layout.length - 1 })); });
    expect(still(taken)).toEqual(still(dinner));
  });

  it("a table taken away from its chairs: each is sent as a chair of no table outright, and not as one nobody spoke of", () => {
    // The older planner's own word for the group stays on the platform's row beside an id made from it. A chair sent with no word on its group would keep it.
    const [table] = studioReads(placeDocument(dinner, SAVED, null).room) ?? [];
    const loose = after(dinner, (layout) => { done(prepareWalkEdit(layout, true, { index: 0 })); });
    const chairs = loose.room.pieces.filter(({ id }) => table?.seats.some((seat) => seat.id === id) === true);
    expect(chairs.length).toBeGreaterThan(0);
    expect(chairs.map((chair) => [Object.hasOwn(chair, "groupId"), chair.groupId])).toEqual(chairs.map(() => [true, null]));
  });

  it("another layout laid out instead, and the one before it brought back", () => {
    let laid = "";
    const back = after(dinner, (_, kept) => {
      done(replacement("theatre", 60));
      laid = kept.get(link.hallKey) ?? "";
      done(replacement(null));
    });
    const other = composeDocument({ room: laid, groups: null, count: null }, []);
    expect(other.kind === "document" ? idsOf(other.document).filter((id) => idsOf(dinner).includes(id)) : other).toEqual([]);
    // Studio moves out of the way of a door what stands in one when it brings a layout back, and nothing but its place.
    expect(still(back)).toEqual(still(dinner));
    expect(idsOf(back)).toEqual(idsOf(dinner));
  });

  it("the group it makes of two pieces, and the one it undoes", () => {
    const texts = placeDocument(dinner, SAVED, null);
    const joined = studioGroups(texts.room, texts.groups, [0, 1], true);
    const made = composeDocument({ ...texts, groups: joined }, []);
    const layout = studioReads(texts.room);
    expect(made.kind === "document" ? made.document.rigidGroups : made).toEqual({ current: [[layout?.[0]?.id, layout?.[1]?.id]], prior: [] });
    const undone = composeDocument({ ...texts, groups: studioGroups(texts.room, joined, [0, 1], false) }, []);
    expect(undone.kind === "document" ? undone.document.rigidGroups : undone).toEqual({ current: [], prior: [] });
  });

  it("Studio's own first layout is a plan's document too, once it counts from 2: only its counter says that it is a sample", () => {
    const sample = JSON.stringify(link.seedHall());
    expect(composeDocument({ room: sample, groups: null, count: null }, [])).toEqual({ kind: "fault", fault: "room-not-placed" });
    expect(composeDocument({ room: sample.replace('"rev":1', '"rev":2'), groups: null, count: null }, [])).toMatchObject({ kind: "document", pieces: 72 });
  });
});
