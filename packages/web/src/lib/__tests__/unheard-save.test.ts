import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ApiError } from "../../api/client.js";
import type { PlacedObject } from "../../api/configurations.js";
import { editorToBatch, placedObjectToEditor, type EditorObject } from "../../stores/editor-store.js";
import { holdsDocument } from "../saved-layout-content.js";
import {
  DERIVED_REPLACEMENTS,
  UnheardSaves,
  asSent,
  identitiesTaken,
  ownPiecesIn,
  ownSaveIn,
  replacedIn,
  replacementIdentity,
  replacementsOf,
  saveMayHaveLanded,
  sentTwice,
  underSentIds,
  type UnheardSave,
} from "../unheard-save.js";

// ---------------------------------------------------------------------------
// The rules of a planner's own pieces across a save whose answer never came:
// a piece is the row its identity names, and nothing else is ever taken for
// it. The store and the live room around them are in
// layout-live/__tests__/piece-identity.test.ts.
// ---------------------------------------------------------------------------

const TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const FIRST = "00000000-0000-4000-8000-000000000001";
const SECOND = "00000000-0000-4000-8000-000000000002";
const MINE = "00000000-0000-4000-8000-0000000000e1";
const ALSO_MINE = "00000000-0000-4000-8000-0000000000e2";
const THEIRS = "00000000-0000-4000-8000-000000000777";

function piece(id: string, positionX: number, positionZ = 1, metadata: PlacedObject["metadata"] = null): EditorObject {
  return placedObjectToEditor({
    id, configurationId: "c", assetDefinitionId: TABLE,
    positionX: positionX.toFixed(3), positionY: "0.000", positionZ: positionZ.toFixed(3),
    rotationX: "0.00000", rotationY: "0.00000", rotationZ: "0.00000", scale: "1.000", sortOrder: 0, metadata,
  });
}

function save(sent: readonly EditorObject[], removed: readonly string[] = [], revision = 2): UnheardSave {
  return { session: 1, configId: "c", revision, sent, removed: new Set(removed) };
}

const BASE = [piece(FIRST, 1), piece(SECOND, 2)];
const always = (): boolean => true;

describe("a failure that may follow a stored save", () => {
  it("is no answer, a timeout, a server or gateway failure, or an answer this page cannot read", () => {
    expect(saveMayHaveLanded(new TypeError("Failed to fetch"))).toBe(true);
    expect(saveMayHaveLanded(new ApiError(0, "Network error", "NETWORK_ERROR"))).toBe(true);
    expect(saveMayHaveLanded(new ApiError(408, "Timeout", "TIMEOUT"))).toBe(true);
    expect(saveMayHaveLanded(new ApiError(502, "Bad gateway", "BAD_GATEWAY"))).toBe(true);
    expect(saveMayHaveLanded(new ApiError(200, "Unreadable", "PARSE_ERROR"))).toBe(true);
  });

  it("is never a refusal, which is answered before anything is stored", () => {
    expect(saveMayHaveLanded(new ApiError(409, "Changed", "REVISION_CONFLICT"))).toBe(false);
    expect(saveMayHaveLanded(new ApiError(422, "Off the floor", "PLACEMENT_OUT_OF_BOUNDS"))).toBe(false);
  });
});

describe("a refusal for identities that are other layouts' rows", () => {
  const refusal = (details: unknown) => new ApiError(409, "Nothing was saved: a piece could not be added. Try again.", "PIECE_IDENTITY_TAKEN", details);

  it("names them, and the save it refused was not stored", () => {
    expect(identitiesTaken(refusal({ identities: [MINE, ALSO_MINE] }))).toEqual([MINE, ALSO_MINE]);
    expect(saveMayHaveLanded(refusal({ identities: [MINE] }))).toBe(false);
  });

  it("is no other failure, nor one that names none", () => {
    expect(identitiesTaken(new ApiError(409, "Changed", "REVISION_CONFLICT", { identities: [MINE] }))).toBeNull();
    expect(identitiesTaken(new TypeError("Failed to fetch"))).toBeNull();
    expect(identitiesTaken(refusal(undefined))).toBeNull();
    expect(identitiesTaken(refusal({ identities: MINE }))).toBeNull();
    expect(identitiesTaken(refusal({ identities: [7, MINE] }))).toEqual([MINE]);
  });
});

describe("the identity a piece takes when another layout has taken its own", () => {
  const LAYOUT = "00000000-0000-4000-8000-00000000c0f1";
  const ANOTHER_LAYOUT = "00000000-0000-4000-8000-00000000c0f2";

  it("is this fixed one, made from the refused identity and the layout, in every release", () => {
    expect(replacementIdentity(SECOND, LAYOUT)).toBe("f88201af-c3fd-5487-986f-3a31352024f4");
    expect(replacementsOf(SECOND, LAYOUT)).toEqual(["f88201af-c3fd-5487-986f-3a31352024f4", "5e950f6b-519f-52fc-bc94-856dba0c5cd0"]);
    expect(replacementsOf(SECOND, LAYOUT)).toHaveLength(DERIVED_REPLACEMENTS);
  });

  it("is another in another layout, the same whatever the case of the names, and one the schemas take", () => {
    expect(replacementIdentity(SECOND, ANOTHER_LAYOUT)).toBe("d3e38c39-fd00-5b97-b3ef-987d863dfd41");
    expect(replacementIdentity(SECOND.toUpperCase(), LAYOUT.toUpperCase())).toBe(replacementIdentity(SECOND, LAYOUT));
    expect(z.uuid().safeParse(replacementIdentity(MINE, LAYOUT)).success).toBe(true);
  });

  it("never comes back to an earlier one, nor to the refused one", () => {
    const chain = [MINE, ...replacementsOf(MINE, LAYOUT)];
    expect(new Set(chain).size).toBe(chain.length);
  });

  it("is followed in a copy that holds a piece's replacement and not its identity, and only then", () => {
    const identities = new Map([["local-1", SECOND], ["local-2", MINE], ["local-3", ALSO_MINE]]);
    const second = replacementsOf(MINE, LAYOUT)[1] ?? "";
    const copy = [piece(FIRST, 1), piece(replacementIdentity(SECOND, LAYOUT), 2), piece(MINE, 6), piece(second, 6), piece(THEIRS, 8)];
    expect(new Map(replacedIn(copy, identities, LAYOUT))).toEqual(new Map([["local-1", replacementIdentity(SECOND, LAYOUT)]]));
    expect(new Map(replacedIn([piece(second, 6)], identities, LAYOUT))).toEqual(new Map([["local-2", second]]));
    expect(replacedIn([piece(FIRST, 1)], identities, ANOTHER_LAYOUT).size).toBe(0);
  });
});

describe("a refusal that may be the save itself, sent twice by the browser", () => {
  const sent = save([piece(FIRST, 1)]);
  const refusal = (currentRevision: number, userId: string | null) => ({
    expectedRevision: 2, currentRevision, message: "Changed", changedAt: null,
    changedBy: userId === null ? null : { userId, name: userId },
  });

  it("names the very revision the save would have made, and this person or nobody", () => {
    expect(sentTwice(refusal(3, "me"), sent, "me")).toBe(true);
    expect(sentTwice(refusal(3, null), sent, "me")).toBe(true);
    expect(sentTwice(refusal(3, null), sent, null)).toBe(true);
  });

  it("is not one naming someone else, or a later revision", () => {
    expect(sentTwice(refusal(3, "colleague"), sent, "me")).toBe(false);
    expect(sentTwice(refusal(4, "me"), sent, "me")).toBe(false);
    expect(sentTwice(refusal(3, "me"), null, "me")).toBe(false);
  });
});

describe("the saves kept unanswered", () => {
  it("keeps a save that may have landed, forgets one refused, and only for its own session, layout and revision", () => {
    const saves = new UnheardSaves();
    const landedMaybe = saves.sending(save([piece(FIRST, 1)]));
    const refused = saves.sending(save([piece(FIRST, 2)]));
    saves.failed(landedMaybe, true);
    saves.failed(refused, false);
    expect(saves.heldAt(1, "c", 2)).toEqual([landedMaybe]);
    expect(saves.heldAt(1, "c", 3)).toEqual([]);
    expect(saves.heldAt(1, "c", 2)).toEqual([]);
  });

  it("lets every save go once one is answered", () => {
    const saves = new UnheardSaves();
    saves.failed(saves.sending(save([piece(FIRST, 1)])), true);
    saves.forget();
    expect(saves.heldAt(1, "c", 2)).toEqual([]);
  });

  it("keeps each piece under the id it was sent by, and the rows it left out", () => {
    const first = piece(FIRST, 1);
    const local = { ...piece(FIRST, 6), id: "local-1" };
    const kept = asSent([first, local], [editorToBatch(first), { ...editorToBatch(local), newId: MINE }], BASE);
    expect(kept.sent.map((one) => one.id)).toEqual([FIRST, MINE]);
    expect([...kept.removed]).toEqual([SECOND]);
  });
});

describe("whether a copy is a document as it was sent", () => {
  it("is, each piece under the id it was sent by and stored as sent, and nothing else there", () => {
    expect(holdsDocument([piece(FIRST, 1), piece(MINE, 6.0004)], [piece(FIRST, 1), piece(MINE, 6)])).toBe(true);
  });

  it("is not, for a colleague's identical table under an id of its own, or anything more or moved", () => {
    expect(holdsDocument([piece(FIRST, 1), piece(THEIRS, 6)], [piece(FIRST, 1), piece(MINE, 6)])).toBe(false);
    expect(holdsDocument([piece(FIRST, 1), piece(MINE, 6), piece(THEIRS, 8)], [piece(FIRST, 1), piece(MINE, 6)])).toBe(false);
    expect(holdsDocument([piece(FIRST, 4), piece(MINE, 6)], [piece(FIRST, 1), piece(MINE, 6)])).toBe(false);
  });

  it("cannot hold a piece never sent: it has no id to be under", () => {
    expect(underSentIds([piece(FIRST, 1), { ...piece(FIRST, 6), id: "local-1" }], (id) => (id.startsWith("local-") ? null : id))).toBeNull();
  });

  it("is the save of those kept that the copy holds whole", () => {
    const first = save([piece(FIRST, 1), piece(MINE, 6)]);
    const second = save([piece(FIRST, 1), piece(MINE, 6), piece(ALSO_MINE, 8)]);
    expect(ownSaveIn([piece(FIRST, 1), piece(MINE, 6)], [first, second])).toBe(first);
    expect(ownSaveIn([piece(FIRST, 1), piece(MINE, 6), piece(THEIRS, 8)], [first, second])).toBeNull();
  });
});

describe("a newer copy read for the planner's own pieces", () => {
  const local = (id: string, positionX: number, positionZ = 1): EditorObject => ({ ...piece(FIRST, positionX, positionZ), id });

  it("gives a piece the row its identity names, which joins the confirmed document", () => {
    const own = ownPiecesIn([...BASE, piece(MINE, 6)], { objects: [...BASE, local("local-1", 6)], baseObjects: BASE },
      new Map([["local-1", MINE]]), [save([...BASE, piece(MINE, 6)])], always);
    expect([...own.renames]).toEqual([["local-1", MINE]]);
    expect(own.objects.map((one) => one.id)).toEqual([FIRST, SECOND, MINE]);
    expect(own.base.map((one) => one.id)).toEqual([FIRST, SECOND, MINE]);
  });

  it("leaves a piece whose identity the copy lacks as it is, to be sent again under it", () => {
    const own = ownPiecesIn([...BASE, piece(THEIRS, 6)], { objects: [...BASE, local("local-1", 6)], baseObjects: BASE },
      new Map([["local-1", MINE]]), [save([...BASE, piece(MINE, 6)])], always);
    expect(own.renames.size).toBe(0);
    expect(own.objects.map((one) => one.id)).toEqual([FIRST, SECOND, "local-1"]);
    expect(own.base.map((one) => one.id)).toEqual([FIRST, SECOND]);
  });

  it("follows a piece taken away since to its row, so that the taking away is a change on that row", () => {
    const own = ownPiecesIn([...BASE, piece(MINE, 6)], { objects: BASE, baseObjects: BASE },
      new Map([["local-1", MINE]]), [save([...BASE, piece(MINE, 6)])], always);
    expect([...own.renames]).toEqual([["local-1", MINE]]);
    expect(own.base.map((one) => one.id)).toEqual([FIRST, SECOND, MINE]);
    expect(own.objects.map((one) => one.id)).toEqual([FIRST, SECOND]);
  });

  it("reads a copy that proves which save landed as that save's answer: a piece of it now missing was removed by someone else", () => {
    const landed = save([piece(FIRST, 1), piece(MINE, 6), piece(ALSO_MINE, 8)], [SECOND]);
    // The copy holds MINE, which only this save carried; a colleague has since removed ALSO_MINE and moved MINE.
    const own = ownPiecesIn([piece(FIRST, 1), piece(MINE, 6, 5)], {
      objects: [piece(FIRST, 1), local("local-1", 6), local("local-2", 8)], baseObjects: BASE,
    }, new Map([["local-1", MINE], ["local-2", ALSO_MINE]]), [landed], always);
    expect(new Map(own.renames)).toEqual(new Map([["local-1", MINE], ["local-2", ALSO_MINE]]));
    expect(own.base.map((one) => [one.id, one.positionZ])).toEqual([[FIRST, 1], [MINE, 1], [ALSO_MINE, 1]]);
    // Untouched since the save: each piece is as it was confirmed, so taking the copy in takes the colleague's acts.
    expect(own.objects.map((one) => [one.id, one.positionZ])).toEqual([[FIRST, 1], [MINE, 1], [ALSO_MINE, 1]]);
  });

  it("confirms a piece made here as sent when every save that carried it sent it as it stands, and leaves the document alone", () => {
    const saves = [save([...BASE, piece(MINE, 6)]), save([...BASE, piece(MINE, 6), piece(ALSO_MINE, 9)])];
    const own = ownPiecesIn([...BASE, piece(MINE, 6, 5)], { objects: [...BASE, local("local-1", 6)], baseObjects: BASE },
      new Map([["local-1", MINE]]), saves, always);
    // Untouched since it was sent: taking the copy in then brings the colleague's move (5) by the usual rule.
    expect(own.base.find((one) => one.id === MINE)?.positionZ).toBe(1);
    expect(own.objects.find((one) => one.id === MINE)?.positionZ).toBe(1);
  });

  it("keeps the person's change on a piece of theirs that they changed since it was sent", () => {
    const saves = [save([...BASE, piece(MINE, 6)]), save([...BASE, piece(MINE, 6), piece(ALSO_MINE, 9)])];
    const own = ownPiecesIn([...BASE, piece(MINE, 6, 5)], { objects: [...BASE, local("local-1", 6, 3)], baseObjects: BASE },
      new Map([["local-1", MINE]]), saves, always);
    expect(own.objects.find((one) => one.id === MINE)?.positionZ).toBe(3);
    expect(own.base.find((one) => one.id === MINE)?.positionZ).toBe(5);
  });

  it("reads a row put back under its own id as a piece made here: untouched since a save sent it, a colleague's later move of it stays", () => {
    // SECOND's taking away was answered; the person put it back with Undo, a save sent it, and a colleague moved it since.
    const own = ownPiecesIn([piece(FIRST, 1), piece(SECOND, 2, 5)], { objects: [piece(FIRST, 1), local("local-9", 2)], baseObjects: [piece(FIRST, 1)] },
      new Map([["local-9", SECOND]]), [save([piece(FIRST, 1), piece(SECOND, 2)])], () => false, (identity) => identity === SECOND);
    expect([...own.renames]).toEqual([["local-9", SECOND]]);
    expect(own.base.find((one) => one.id === SECOND)?.positionZ).toBe(1);
    expect(own.objects.find((one) => one.id === SECOND)?.positionZ).toBe(1);
  });

  it("proves nothing with a row put back under its own id: such a row was in everyone's copies once", () => {
    // The person put SECOND back and moved FIRST in a save that never landed; the copy holds SECOND all the same.
    const unlanded = save([piece(FIRST, 1, 4), piece(SECOND, 2)]);
    const own = ownPiecesIn([piece(FIRST, 1), piece(SECOND, 2)], { objects: [piece(FIRST, 1, 4), local("local-9", 2)], baseObjects: [piece(FIRST, 1)] },
      new Map([["local-9", SECOND]]), [unlanded], () => false, (identity) => identity === SECOND);
    expect(own.base.find((one) => one.id === FIRST)?.positionZ).toBe(1);
    expect(own.objects.find((one) => one.id === FIRST)?.positionZ).toBe(4);
  });

  it("proves nothing with an identity it did not make in this session", () => {
    const own = ownPiecesIn([...BASE, piece(MINE, 6, 5)], { objects: [...BASE, local("local-1", 6)], baseObjects: BASE },
      new Map([["local-1", MINE]]), [save([...BASE, piece(MINE, 6)])], () => false);
    expect(own.objects.find((one) => one.id === MINE)?.positionZ).toBe(1);
    expect(own.base.find((one) => one.id === MINE)?.positionZ).toBe(5);
  });

  it("takes no proof from a row the confirmed document holds, though this page once made it: nothing else of the save is confirmed", () => {
    // MINE was placed and answered here; it was taken away and put back with Undo, in a save that never arrived with
    // ALSO_MINE placed and SECOND moved. The copy still holds MINE, as it always did.
    const confirmed = [...BASE, piece(MINE, 6)];
    const unlanded = save([piece(FIRST, 1), piece(SECOND, 2, 4), piece(MINE, 6), piece(ALSO_MINE, 8)]);
    const own = ownPiecesIn([...confirmed, piece(THEIRS, 9)], {
      objects: [piece(FIRST, 1), piece(SECOND, 2, 4), local("local-9", 6), local("local-2", 8)], baseObjects: confirmed,
    }, new Map([["local-9", MINE], ["local-2", ALSO_MINE]]), [unlanded], always);
    expect([...own.renames]).toEqual([["local-9", MINE]]);
    expect(own.base).toEqual(confirmed);
    expect(own.objects.map((one) => [one.id, one.positionZ])).toEqual([[FIRST, 1], [SECOND, 4], [MINE, 1], ["local-2", 1]]);
  });

  it("never takes a row whose note is not shown here for one a save sent", () => {
    // The person cleared their note on SECOND in a save that went unanswered. The copy, read without the notes, shows
    // SECOND holding a note it does not show: that is not the save's "no note", and SECOND stays as last confirmed.
    const noted = [piece(FIRST, 1), piece(SECOND, 2, 1, { notes: "Nut allergy" })];
    const own = ownPiecesIn([piece(FIRST, 1), piece(SECOND, 2, 1, { noteHeld: true })], { objects: BASE, baseObjects: noted },
      new Map(), [save(BASE)], always);
    expect(own.base).toBe(noted);
  });

  it("takes a row the copy holds exactly as a save sent it as the confirmed state, so a move put back stays put back", () => {
    const own = ownPiecesIn([piece(FIRST, 5), piece(SECOND, 2)], { objects: BASE, baseObjects: BASE },
      new Map(), [save([piece(FIRST, 5), piece(SECOND, 2)])], always);
    expect(own.base.find((one) => one.id === FIRST)?.positionX).toBe(5);
    expect(own.objects.find((one) => one.id === FIRST)?.positionX).toBe(1);
  });

  it("never takes a colleague's row for a piece of the person's, however alike", () => {
    const own = ownPiecesIn([...BASE, piece(THEIRS, 6)], { objects: [...BASE, local("local-1", 6)], baseObjects: BASE },
      new Map([["local-1", MINE]]), [save([...BASE, piece(MINE, 6)])], always);
    expect(own.changed).toBe(false);
    expect(own.objects.map((one) => one.id)).toEqual([FIRST, SECOND, "local-1"]);
  });

  it("gives a row put back as new its own id again when someone else removed it, and keeps it new when a save of the person's may have", () => {
    const putBack = new Map([["local-9", SECOND]]);
    const objects = [piece(FIRST, 1), local("local-9", 2)];
    const byColleague = ownPiecesIn([piece(FIRST, 1)], { objects, baseObjects: BASE }, putBack, [], always);
    expect([...byColleague.renames]).toEqual([["local-9", SECOND]]);
    const byOwnSave = ownPiecesIn([piece(FIRST, 1)], { objects, baseObjects: BASE }, putBack, [save([piece(FIRST, 1)], [SECOND])], always);
    expect(byOwnSave.renames.size).toBe(0);
  });
});
