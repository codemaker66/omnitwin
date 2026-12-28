import type { PlanDocumentV1 } from "@omnitwin/types/plan-document";
import { planDocumentDigest, withNotesWithheld } from "@omnitwin/types/plan-document";
import { planListedTexts } from "@omnitwin/types/plan-texts";
import { describe, expect, it } from "vitest";
import { composeDocument } from "../../core/records/compose.js";
import { placeDocument } from "../../core/records/place.js";
import type { StudioTexts } from "../../core/records/studio-texts.js";
import { documentOf, piece, pieceId } from "../../model/protocol/made-up.js";
import { heldBase, heldIn, heldMember, unmarked } from "./documents.js";

const SAVED = "2026-12-24T09:30:00.000Z";
type Objects = { [key: string]: unknown; stacked?: { [key: string]: unknown }[] }[];
const texts = (document: PlanDocumentV1): StudioTexts => placeDocument(document, SAVED, null);
function changed(document: PlanDocumentV1, change: (objects: Objects) => Objects | undefined): StudioTexts {
  const given = texts(document);
  const room = JSON.parse(String(given.room)) as { objects: Objects };
  room.objects = change(room.objects) ?? room.objects;
  return { ...given, room: JSON.stringify(room) };
}

describe("the pieces whose note this reader was not given", () => {
  const stacked = documentOf(piece(1, { stacked: [piece(3), piece(4)] as never }), piece(2));

  it("a plan read by link goes back as it came, less the server's marks, which are in no digest", () => {
    for (const { asLink, heldForLink } of [heldMember, heldBase]) {
      const result = composeDocument(texts(asLink), heldForLink);
      expect(heldIn(asLink)).toEqual(heldForLink);
      expect(result).toMatchObject({ kind: "document", document: unmarked(asLink), digest: planDocumentDigest(asLink), keptNotes: [], carriesNote: false });
    }
  });

  it("a held id missing from the room refuses before anything is sent, a stack member's too, and says so whatever else is missing", () => {
    expect(composeDocument(changed(stacked, (objects) => objects.slice(1)), [pieceId(1)])).toMatchObject({ kind: "refused", why: "held-piece-missing", paths: [], pieces: 1 });
    expect(composeDocument(changed(stacked, (objects) => { objects[0]?.stacked?.pop(); return undefined; }), [pieceId(4)])).toMatchObject({ kind: "refused", why: "held-piece-missing", pieces: 3 });
    expect(composeDocument(changed(stacked, () => []), [pieceId(2), pieceId(4)])).toMatchObject({ kind: "refused", why: "held-piece-missing", pieces: 0 });
  });

  it("a held piece may move, be dressed, and stand in a stack or out of it: it is there, and that is what is asked", () => {
    const split = changed(stacked, (objects) => [...objects, ...(objects[0]?.stacked?.splice(1) ?? [])]);
    expect(composeDocument(split, [pieceId(4), pieceId(1)])).toMatchObject({ kind: "document", pieces: 4 });
    const joined = changed(stacked, (objects) => { objects[0]?.stacked?.push(...objects.splice(1)); return undefined; });
    expect(composeDocument(joined, [pieceId(2)])).toMatchObject({ kind: "document", pieces: 4 });
  });

  it("a note the device still has for such a piece stays on the device: it is in no document and no digest, and it is told beside them", () => {
    const noted = documentOf(piece(1, { notes: "Ask Anna", label: "Top table", stacked: [piece(3, { notes: "Ben sits here" }), piece(4, { notes: "" })] as never }), piece(2, { notes: "By the door" }));
    const result = composeDocument(texts(noted), [pieceId(1), pieceId(3), pieceId(4)]);
    const shown = documentOf(piece(1, { label: "Top table", stacked: [piece(3), piece(4)] as never }), piece(2, { notes: "By the door" }));
    expect(result).toEqual({
      kind: "document", document: shown, digest: planDocumentDigest(shown), pieces: 4, texts: planListedTexts(shown),
      keptNotes: [{ id: pieceId(1), field: "notes", text: "Ask Anna" }, { id: pieceId(3), field: "notes", text: "Ben sits here" }], carriesNote: true,
    });
    // By link every note of it is held, and the digest is the one the server gives such a reader.
    const all = composeDocument(texts(noted), heldIn(withNotesWithheld(noted)).concat(pieceId(4)));
    expect(all).toMatchObject({ digest: planDocumentDigest(withNotesWithheld(noted)), carriesNote: false });
    expect(JSON.stringify(all.kind === "document" ? all.document : null)).not.toMatch(/Anna|Ben|door/u);
  });

  it("a copy that is refused tells the notes it keeps back as well, and its other texts apart from them", () => {
    const noted = documentOf(piece(1, { notes: "Ask Anna", label: "Top table" }), piece(2));
    const result = composeDocument(changed(noted, (objects) => { Object.assign(objects[1] ?? {}, { locked: true }); return undefined; }), [pieceId(1)]);
    expect(result).toMatchObject({ kind: "refused", why: "field-not-named", texts: [{ id: pieceId(1), field: "label", text: "Top table" }], keptNotes: [{ id: pieceId(1), field: "notes", text: "Ask Anna" }] });
  });

  it("what stands as such a note and is no text is not passed over: the copy is refused", () => {
    expect(composeDocument(changed(stacked, (objects) => { Object.assign(objects[1] ?? {}, { notes: 5 }); return undefined; }), [pieceId(2)])).toMatchObject({ kind: "refused", why: "invalid", paths: ["room.pieces.1.notes"], keptNotes: [] });
  });
});
