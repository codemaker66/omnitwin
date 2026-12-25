import { TABLE_SETTING_TOKENS } from "@omnitwin/types";
import { PLAN_DOCUMENT_LIMITS, PlanDocumentV1Schema, planDocumentDigest, planPieceCount, type PlanDocumentV1 } from "@omnitwin/types/plan-document";
import { PLAN_FIELD_HELD_KEYS, PlanSentDocumentV1Schema } from "@omnitwin/types/plan-save";
import { planListedTexts } from "@omnitwin/types/plan-texts";
import { describe, expect, it } from "vitest";
import { composeDocument as compose } from "../../core/records/compose.js";
import { MEMBER_FIELDS, PIECE_FIELDS, SET_FIELDS } from "../../core/records/piece-fields.js";
import { placeDocument } from "../../core/records/place.js";
import type { StudioTexts } from "../../core/records/studio-texts.js";
import type { ComposeResult } from "../../core/records/types.js";
import { documentOf, piece, pieceId } from "../../model/protocol/made-up.js";
import { chairs, everyService, exactNumbers, stackOfTen, threeStates } from "./documents.js";
import { kind, link } from "./studio.js";

const SAVED = "2026-12-24T09:30:00.000Z";
type Record_ = { [key: string]: unknown };
type Room = Record_ & { objects: (Record_ & { stacked?: Record_[] })[] };

const texts = (document: PlanDocumentV1): StudioTexts => placeDocument(document, SAVED, null);
const composeDocument = (given: StudioTexts): ComposeResult => compose(given, []);
/** The document's records with the room changed as somebody might have written it. */
function roomChanged(document: PlanDocumentV1, change: (room: Room) => void): StudioTexts {
  const given = texts(document);
  const room = JSON.parse(String(given.room)) as Room;
  change(room);
  return { ...given, room: JSON.stringify(room) };
}
const composed = (given: StudioTexts): Extract<ComposeResult, { kind: "document" }> => {
  const result = composeDocument(given);
  if (result.kind !== "document") throw new Error(`Not a document: ${JSON.stringify(result)}`);
  return result;
};
const refused = (given: StudioTexts): readonly [string, readonly string[]] => {
  const result = composeDocument(given);
  return result.kind === "refused" ? [result.why, result.paths] : [result.kind, []];
};
const two = documentOf(piece(1, { stacked: [piece(3), piece(4)] as never }), piece(2));

describe("the document Studio's records make", () => {
  it("is the document that was placed, with its digest, its pieces and its texts by the shared functions", () => {
    const document: PlanDocumentV1 = {
      ...documentOf(piece(1, { label: "Top table", notes: "By the window" }), piece(2, { centerpiece: "candles" })),
      counts: { plannedGuests: 80 }, rigidGroups: { current: [[pieceId(1), pieceId(2)]], prior: [] },
    };
    expect(composeDocument(texts(document))).toEqual({
      kind: "document", document, digest: planDocumentDigest(document), pieces: 2, texts: planListedTexts(document), keptNotes: [], carriesNote: true,
    });
    expect(composed(texts(two))).toMatchObject({ pieces: 4, texts: [], carriesNote: false });
  });

  it("holds the three states apart: a field that is absent, one that is null and one that has a value, an empty text and 0 among them", () => {
    expect(composed(texts(threeStates.document)).document).toEqual(threeStates.document);
  });

  it("no list of table sets, null for one, and an empty one: the first two are none, and the third is a list", () => {
    const sets = (change: (room: Room) => void): unknown => composed(roomChanged(two, change)).document.room.tableSets;
    expect([sets(() => undefined), sets((room) => { room["groups"] = null; }), sets((room) => { room["groups"] = []; })]).toEqual([null, null, []]);
  });

  it("stack members are composed, in order, each whole", () => {
    const { document, pieces } = composed(texts(stackOfTen.document));
    expect(document.room.pieces[0]?.stacked).toEqual(stackOfTen.document.room.pieces[0]?.stacked);
    expect([document.room.pieces[0]?.stacked?.map(({ label }) => label).at(-1), pieces]).toEqual(["Level 10", 10]);
  });

  it("every one of the 65 settings is composed exactly", () => {
    expect(composed(texts(everyService.document)).document.room.pieces.map(({ tableSetting }) => tableSetting)).toEqual([...TABLE_SETTING_TOKENS]);
  });

  it("numbers are the ones that stand there: none rounded, and no turn brought into one circle", () => {
    expect(composed(texts(exactNumbers.document)).document.room.pieces).toEqual(exactNumbers.document.room.pieces);
  });

  it("the counter, the time and the selection are no part of it", () => {
    const { digest } = composed(texts(two));
    expect(composed(roomChanged(two, (room) => Object.assign(room, { rev: 77, when: "2026-12-25T00:00:00.000Z", selected: pieceId(2) }))).digest).toBe(digest);
  });

  it("is never an object of the record's: what is read is taken field by field, by one list that is the shared schema's own", () => {
    const { pieces, tableSets } = PlanSentDocumentV1Schema.shape.room.shape;
    const names = (shape: object): readonly string[] => Object.keys(shape).sort();
    expect(names(PIECE_FIELDS)).toEqual(names(pieces.element.shape));
    expect(names(MEMBER_FIELDS)).toEqual(names(pieces.element.shape.stacked.unwrap().element.shape));
    expect(names(SET_FIELDS)).toEqual(names(tableSets.unwrap().element.shape));
  });
});

describe("a record that cannot be read", () => {
  const given = texts({ ...two, counts: { plannedGuests: 10 }, rigidGroups: { current: [[pieceId(1), pieceId(2)]], prior: [] } });

  it("a missing, unreadable or counter-1 room is a fault and never an empty plan", () => {
    expect(composeDocument({ ...given, room: null })).toEqual({ kind: "fault", fault: "room-missing" });
    expect(composeDocument({ room: null, groups: null, count: null })).toEqual({ kind: "fault", fault: "room-missing" });
    for (const room of ["", "{", "null", "{}"]) expect(composeDocument({ ...given, room })).toEqual({ kind: "fault", fault: "room-unreadable" });
    expect(composeDocument({ ...given, room: JSON.stringify(link.seedHall()) })).toEqual({ kind: "fault", fault: "room-not-placed" });
  });

  it("groups or a count that cannot be read are each a fault, and never no groups and no count", () => {
    expect(composeDocument({ ...given, groups: "{" })).toEqual({ kind: "fault", fault: "groups-unreadable" });
    expect(composeDocument({ ...given, count: "{" })).toEqual({ kind: "fault", fault: "count-unreadable" });
    expect(composed({ ...given, groups: null, count: null }).document).toMatchObject({ rigidGroups: null, counts: { plannedGuests: null } });
    expect(composed({ ...given, count: '{"n":null}' }).document.counts.plannedGuests).toBeNull();
  });
});

describe("what is not sent until it changes", () => {
  it.each<[string, (room: Room) => void]>([
    ["room.pieces.1.locked", (room) => { Object.assign(room.objects[1] ?? {}, { locked: true }); }],
    ["room.pieces.0.stacked.1.locked", (room) => { Object.assign(room.objects[0]?.stacked?.[1] ?? {}, { locked: true }); }],
    ["room.pieces.0.stacked.0.stacked", (room) => { Object.assign(room.objects[0]?.stacked?.[0] ?? {}, { stacked: [] }); }],
    ["room.pieces.1.noteHeld", (room) => { Object.assign(room.objects[1] ?? {}, { noteHeld: true }); }],
    ["room.tableSets.0.name", (room) => { room["groups"] = [{ groupId: "one", ids: [], name: "Family" }]; }],
    ["room.view", (room) => { room["view"] = { zoom: 2 }; }],
  ])("an object key the contract does not name stops the save with its path: %s", (path, change) => {
    expect(refused(roomChanged(two, change))).toEqual(["field-not-named", [path]]);
  });

  it("so does one in the other two records, one that is nobody's own property, and each of the held keys", () => {
    expect(refused({ ...texts(two), groups: '{"version":1,"current":[],"prior":[],"names":[]}' })).toEqual(["field-not-named", ["groups.names"]]);
    expect(refused({ ...texts(two), count: '{"n":5,"names":[]}' })).toEqual(["field-not-named", ["count.names"]]);
    for (const key of ["__proto__", "constructor", "toString", ...PLAN_FIELD_HELD_KEYS]) {
      const room = String(texts(two).room).replace('"scale":1', `"scale":1,"${key}":"Anna Smith"`);
      expect(refused({ ...texts(two), room })).toEqual(["field-not-named", [`room.pieces.0.${key}`]]);
    }
  });

  it("every such key is named, each once, and none by what stood there", () => {
    const result = composeDocument(roomChanged(two, (room) => { for (const one of room.objects) one["guest"] = "Anna Smith"; }));
    expect(result).toMatchObject({ kind: "refused", why: "field-not-named", paths: ["room.pieces.0.guest", "room.pieces.1.guest"] });
    expect(JSON.stringify(result)).not.toContain("Anna");
  });

  it("a key is told by its first 80 characters: somebody else wrote it, and it may be as long as a text", () => {
    expect(refused(roomChanged(two, (room) => { for (const one of room.objects.slice(1)) one["k".repeat(5000)] = 1; }))).toEqual(["field-not-named", [`room.pieces.1.${"k".repeat(80)}`]]);
  });

  it("a `local-` id stops it, wherever an id stands", () => {
    const local = `local-${"a".repeat(8)}`;
    expect(refused(roomChanged(two, (room) => { Object.assign(room.objects[1] ?? {}, { id: local }); }))).toEqual(["local-id", ["room.pieces.1.id"]]);
    expect(refused(roomChanged(two, (room) => { Object.assign(room.objects[0]?.stacked?.[1] ?? {}, { id: local.toUpperCase() }); }))).toEqual(["local-id", ["room.pieces.0.stacked.1.id"]]);
    expect(refused(roomChanged(two, (room) => { room["groups"] = [{ groupId: "one", ids: [pieceId(1), local] }]; }))).toEqual(["local-id", ["room.tableSets.0.ids.1"]]);
    expect(refused({ ...texts(two), groups: JSON.stringify({ version: 1, current: [], prior: [[pieceId(9), local]] }) })).toEqual(["local-id", ["rigidGroups.prior.0.1"]]);
    // A group's own id is any word without a space: the shared schema takes this one, and so does the server.
    expect(composed(roomChanged(two, (room) => { Object.assign(room.objects[1] ?? {}, { groupId: local }); })).document.room.pieces[1]?.groupId).toBe(local);
  });

  it.each<[string, (room: Room) => void]>([
    ["room.pieces.1.id", (room) => { Object.assign(room.objects[1] ?? {}, { id: pieceId(2).toUpperCase() }); }],
    ["room.pieces.1.id", (room) => { Object.assign(room.objects[1] ?? {}, { id: pieceId(1) }); }],
    ["room.pieces.0.stacked.0.id", (room) => { Object.assign(room.objects[0]?.stacked?.[0] ?? {}, { id: pieceId(1) }); }],
    ["room.pieces.0.stacked.1.assetDefinitionId", (room) => { Object.assign(room.objects[0]?.stacked?.[1] ?? {}, { assetDefinitionId: kind("lectern") }); }],
    ["room.pieces.0.stacked.1.groupId", (room) => { Object.assign(room.objects[0]?.stacked?.[1] ?? {}, { groupId: "one" }); }],
    ["room.pieces.0.stacked", (room) => { Object.assign(room.objects[0] ?? {}, { stacked: [] }); }],
    ["room.pieces.0.stacked", (room) => { Object.assign(room.objects[0] ?? {}, { stacked: null }); }],
    ["room.pieces.0.stacked", (room) => { Object.assign(room.objects[0] ?? {}, { stacked: "ten" }); }],
    ["room.pieces.1.scale", (room) => { Object.assign(room.objects[1] ?? {}, { scale: 101 }); }],
    ["room.pieces.1.positionX", (room) => { Object.assign(room.objects[1] ?? {}, { positionX: null }); }],
    ["room.pieces.1.groupId", (room) => { Object.assign(room.objects[1] ?? {}, { groupId: "Smith family" }); }],
    ["room.pieces.1.label", (room) => { Object.assign(room.objects[1] ?? {}, { label: "" }); }],
    ["room.pieces.1.notes", (room) => { Object.assign(room.objects[1] ?? {}, { notes: null }); }],
    ["room.pieces.1.tableSetting", (room) => { Object.assign(room.objects[1] ?? {}, { tableSetting: "service-64" }); }],
    ["room.tableSets", (room) => { room["groups"] = "none"; }],
    ["room.tableSets.0.ids", (room) => { room["groups"] = [{ groupId: "one" }]; }],
  ])("what the shared schema refuses is refused by it, at %s", (path, change) => {
    expect(refused(roomChanged(two, change))).toEqual(["invalid", [path]]);
  });

  it("a piece that is no record is refused, never left out: the rest of the plan is not sent without it", () => {
    for (const odd of [null, "chair", 5, []]) {
      const [why, paths] = refused(roomChanged(two, (room) => { room.objects.splice(1, 0, odd as never); }));
      expect([why, paths.every((path) => path.startsWith("room.pieces.1."))]).toEqual(["invalid", true]);
    }
  });

  it("a number written past what a number holds is refused, never sent as nothing", () => {
    const room = String(texts(two).room).replace('"positionX":0', '"positionX":1e999');
    expect(refused({ ...texts(two), room })).toEqual(["invalid", ["room.pieces.0.positionX"]]);
  });

  it("a planned number that is no number of guests is refused by the schema too", () => {
    for (const count of ['{"n":0}', '{"n":"80"}', '{"n":1.5}', '{"n":1000000}']) expect(refused({ ...texts(two), count })).toEqual(["invalid", ["counts.plannedGuests"]]);
  });

  it("the texts of a copy that is refused are named all the same, because words taken out of the plan are taken out of it too", () => {
    const worded = documentOf(piece(1, { notes: "Ask Anna", stacked: [piece(3, { label: "Anna's" })] as never }), piece(2));
    const result = composeDocument(roomChanged(worded, (room) => { Object.assign(room.objects[1] ?? {}, { locked: true }); }));
    expect(result).toMatchObject({ kind: "refused", pieces: 3, texts: planListedTexts(worded), keptNotes: [] });
  });
});

describe("the bounds", () => {
  it("1,000 pieces pass, and 1,001 are counted and composed whole: the count refuses them, and no part of them is ever a plan", () => {
    const { pieces } = PLAN_DOCUMENT_LIMITS;
    expect(composed(texts(chairs(pieces))).pieces).toBe(pieces);
    const over = composed(texts(chairs(pieces + 1)));
    expect([over.pieces, over.document.room.pieces.length, planPieceCount(over.document)]).toEqual([pieces + 1, pieces + 1, pieces + 1]);
  });

  it("stack members count, and a copy that is refused is counted too", () => {
    expect(composed(texts(stackOfTen.document)).pieces).toBe(10);
    expect(composeDocument(roomChanged(stackOfTen.document, (room) => { Object.assign(room.objects[0] ?? {}, { locked: true }); }))).toMatchObject({ kind: "refused", pieces: 10 });
  });

  it("a text is as long as the server counts it: a character written as a pair is one", () => {
    const label = (text: string) => refused(roomChanged(two, (room) => { Object.assign(room.objects[1] ?? {}, { label: text }); }));
    for (const character of ["é", "食", "\u{1F384}"]) expect([label(character.repeat(80))[0], label(character.repeat(81))]).toEqual(["document", ["invalid", ["room.pieces.1.label"]]]);
  });

  it("what is composed is a document by the schema it travels under, and by the one the server sends", () => {
    for (const { document } of [stackOfTen, everyService, exactNumbers, threeStates]) {
      const made = composed(texts(document)).document;
      expect([PlanSentDocumentV1Schema.safeParse(made).success, PlanDocumentV1Schema.safeParse(made).success]).toEqual([true, true]);
    }
  });
});
