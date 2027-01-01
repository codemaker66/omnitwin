import { describe, expect, it } from "vitest";
import { ApiError } from "../../api/client.js";
import type { PlacedObject } from "../../api/configurations.js";
import { editorToBatch, placedObjectToEditor, type EditorObject } from "../../stores/editor-store.js";
import { leavesUnknown, settlesNothing } from "../may-have-landed.js";
import { holdsDocument } from "../saved-layout-content.js";
import {
  UnheardSaves,
  asSent,
  identitiesTaken,
  ownPiecesIn,
  ownSaveIn,
  saveMayHaveLanded,
  sentTwice,
  underSentIds,
  type PutBack,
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

  it("is not the 503 of a sender who could not be checked, which says nothing of the change sent before it", () => {
    const unchecked = new ApiError(503, "The sign-in service is slow or not answering", "SIGN_IN_UNAVAILABLE");
    expect(saveMayHaveLanded(unchecked)).toBe(false);
    expect(saveMayHaveLanded(new ApiError(503, "Every connection is in use", "DB_POOL_FULL"))).toBe(true);
    expect(settlesNothing(unchecked)).toBe(true);
    expect([leavesUnknown(unchecked, false), leavesUnknown(unchecked, true)]).toEqual([false, true]);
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

describe("the mark of the put-back a table stands by", () => {
  const marked = (id: string, positionX: number, putBackAs: string, positionZ = 1): EditorObject => piece(id, positionX, positionZ, { putBackAs });
  const local = (id: string, positionX: number, positionZ = 1): EditorObject => ({ ...piece(FIRST, positionX, positionZ), id });
  const waiting = (pieceId: string, mark: string, untouched: EditorObject | null, unsaved: PutBack["unsaved"] = []): ReadonlyMap<string, PutBack> =>
    new Map([[pieceId, { mark, untouched, unsaved }]]);
  const never = (): boolean => false;

  it("is kept with a save as it was really sent, whatever the piece on screen carries", () => {
    const onScreen = marked(FIRST, 1, "older");
    const batch = [{ ...editorToBatch(onScreen), metadata: { putBackAs: "sent" } }, editorToBatch(marked(SECOND, 2, "on screen only"))];
    const kept = asSent([onScreen, marked(SECOND, 2, "on screen only")], batch, BASE);
    expect(kept.sent.map((one) => one.putBackAs)).toEqual(["sent", undefined]);
  });

  it("tells a save of this page's from the same layout with a table somebody has put back since", () => {
    const sent = save([piece(FIRST, 1), marked(SECOND, 2, "ours")]);
    expect(ownSaveIn([piece(FIRST, 1), marked(SECOND, 2, "ours")], [sent])).toBe(sent);
    expect(ownSaveIn([piece(FIRST, 1), marked(SECOND, 2, "theirs")], [sent])).toBeNull();
    expect(ownSaveIn([marked(FIRST, 1, "theirs"), marked(SECOND, 2, "ours")], [sent])).toBeNull();
  });

  it("gives up a waiting removal only where it is unknown, and only as the copy is taken in with nobody asked", () => {
    const held = { objects: [piece(FIRST, 1)], baseObjects: [piece(FIRST, 1), marked(SECOND, 2, "known")] };
    const read = (copy: readonly EditorObject[], merging: boolean) => ownPiecesIn(copy, held, new Map(), [], never, never, 3, new Map(), merging);
    const putBackSince = [piece(FIRST, 1), marked(SECOND, 2, "new", 5)];
    const merged = read(putBackSince, true);
    expect([...merged.givenUp]).toEqual([SECOND]);
    expect(merged.objects.map((one) => [one.id, one.positionZ])).toEqual([[FIRST, 1], [SECOND, 5]]);
    expect(read(putBackSince, false).changed).toBe(false);
    expect(read([piece(FIRST, 1), marked(SECOND, 2, "known", 5)], true).changed).toBe(false);
    expect(read([piece(FIRST, 1), piece(SECOND, 2, 5)], true).changed).toBe(false);
  });

  it("gives up nothing for a table the person's own document holds again, whatever the copy says of it: the removal was theirs to undo", () => {
    const held = { objects: [piece(FIRST, 1), piece(SECOND, 2)], baseObjects: BASE };
    const copy = [piece(FIRST, 1), marked(SECOND, 2, "new", 5)];
    const own = ownPiecesIn(copy, held, new Map(), [save([piece(FIRST, 1)], [SECOND])], never, never, 5, new Map(), true);
    expect(own.givenUp.size).toBe(0);
  });

  it("is not learned from a copy read before it is taken in, so reading it twice still gives the removal up", () => {
    // A save that moved SECOND went unheard; the copy holds it just there, put back by somebody since.
    const held = { objects: [piece(FIRST, 1)], baseObjects: BASE };
    const copy = [piece(FIRST, 1), marked(SECOND, 2, "new", 5)];
    const saves = [save([piece(FIRST, 1), piece(SECOND, 2, 5)])];
    const asked = ownPiecesIn(copy, held, new Map(), saves, never, never, 5);
    expect(asked.base.map((one) => [one.id, one.positionZ, one.putBackAs])).toEqual([[FIRST, 1, undefined], [SECOND, 5, undefined]]);
    const merged = ownPiecesIn(copy, { objects: asked.objects, baseObjects: asked.base }, new Map(), saves, never, never, 5, new Map(), true);
    expect([...merged.givenUp]).toEqual([SECOND]);
    expect(merged.base.find((one) => one.id === SECOND)?.putBackAs).toBe("new");
  });

  it("is this page's own when the page made it, taken away again since included", () => {
    const own = ownPiecesIn([piece(FIRST, 1), marked(SECOND, 2, "mine")], { objects: [piece(FIRST, 1)], baseObjects: [piece(FIRST, 1)] },
      new Map([["local-9", SECOND]]), [save([piece(FIRST, 1), marked(SECOND, 2, "mine")])], never, always, 4, waiting("local-9", "mine", null), true);
    expect(own.givenUp.size).toBe(0);
    expect(own.base.map((one) => one.id)).toEqual([FIRST, SECOND]);
    expect(own.objects.map((one) => one.id)).toEqual([FIRST]);
  });

  it("leaves a table put back here and not touched since to whoever else put it back or changed it, and one worked on to its person", () => {
    const read = (mine: EditorObject, copy: EditorObject, confirmed: readonly EditorObject[] = [piece(FIRST, 1)]) => ownPiecesIn([piece(FIRST, 1), copy],
      { objects: [piece(FIRST, 1), mine], baseObjects: confirmed }, new Map([["local-9", SECOND]]), [], never, always, 3, waiting("local-9", "mine", local("local-9", 2)));
    /** Whether taking the copy in takes its table: the piece stands just as the confirmed document has it. */
    const taken = (own: ReturnType<typeof read>): boolean => {
      const [confirmedNow, mineNow] = [own.base, own.objects].map((objects) => objects.find((one) => one.id === SECOND)?.positionZ);
      return confirmedNow === mineNow;
    };
    expect(taken(read(local("local-9", 2), marked(SECOND, 2, "theirs", 5)))).toBe(true);
    expect(taken(read(local("local-9", 2, 3), marked(SECOND, 2, "theirs", 5)))).toBe(false);
    // The row never left the layout, and somebody moved it.
    expect(taken(read(local("local-9", 2), piece(SECOND, 2, 5), BASE))).toBe(true);
  });

  it("leaves a table put back with unsaved work on it to its person, unless the row holds that work or a save is known to have stored it", () => {
    const mine: EditorObject = { ...local("local-9", 2), notes: "Nut allergy" };
    const asSentThen = { ...marked(SECOND, 2, "mine"), notes: "Nut allergy" };
    const taken = (row: EditorObject, unsaved: PutBack["unsaved"], saves: readonly UnheardSave[] = []): boolean => {
      const own = ownPiecesIn([piece(FIRST, 1), row], { objects: [piece(FIRST, 1), mine], baseObjects: BASE },
        new Map([["local-9", SECOND]]), saves, never, always, 3, waiting("local-9", "mine", mine, unsaved));
      const [confirmed, now] = [own.base, own.objects].map((objects) => objects.find((one) => one.id === SECOND)?.notes);
      return confirmed === now;
    };
    const moved = piece(SECOND, 2, 5);
    expect(taken(moved, [])).toBe(true);
    expect(taken(moved, ["notes"])).toBe(false);
    expect(taken({ ...moved, notes: "Nut allergy" }, ["notes"])).toBe(true);
    // The row stands under the mark their own save sent, so that save was stored, its answer lost, and the note went later.
    expect(taken(marked(SECOND, 2, "mine", 5), ["notes"], [save([piece(FIRST, 1), asSentThen])])).toBe(true);
    // One that sent it under that mark says nothing of a row under another, or under none.
    expect(taken(marked(SECOND, 2, "theirs", 5), ["notes"], [save([piece(FIRST, 1), asSentThen])])).toBe(false);
    expect(taken(moved, ["notes"], [save([piece(FIRST, 1), asSentThen])])).toBe(false);
  });

  it("knows unsaved work was stored after all by what the copy proves of two saves, one with the work and one without the table", () => {
    const mine: EditorObject = { ...local("local-9", 2), notes: "Nut allergy" };
    const noted: EditorObject = { ...piece(SECOND, 2), notes: "Nut allergy" };
    const withNote = save([piece(FIRST, 1), noted, piece(MINE, 6)]);
    const without = save([piece(FIRST, 1), piece(MINE, 6)], [SECOND]);
    const taken = (row: EditorObject, saves: readonly UnheardSave[]): boolean => {
      const own = ownPiecesIn([piece(FIRST, 1), row, piece(MINE, 6)], { objects: [piece(FIRST, 1), mine, { ...local("local-1", 6) }], baseObjects: BASE },
        new Map([["local-9", SECOND], ["local-1", MINE]]), saves, (identity) => identity === MINE, (identity) => identity === SECOND, 4, waiting("local-9", "mine", mine, ["notes"]));
      const [confirmed, now] = [own.base, own.objects].map((objects) => objects.find((one) => one.id === SECOND)?.notes);
      return confirmed === now;
    };
    // The new table proves that one of the two landed, and the second, which took this one away, did not: it stands, put back by nobody.
    expect(taken(piece(SECOND, 2, 5), [withNote, without])).toBe(true);
    // Put back by somebody since, it may have been taken away first; and a save that never held the note proves nothing of it.
    expect(taken(marked(SECOND, 2, "theirs", 5), [withNote, without])).toBe(false);
    expect(taken(piece(SECOND, 2, 5), [withNote, save([piece(FIRST, 1), piece(SECOND, 2), piece(MINE, 6)])])).toBe(false);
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
