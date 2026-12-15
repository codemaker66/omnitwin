import { describe, expect, it } from "vitest";
import { ApiError } from "../../api/client.js";
import type { PlacedObject } from "../../api/configurations.js";
import { placedObjectToEditor, type EditorObject } from "../../stores/editor-store.js";
import { matchSavedLayout, pairSavedPieces } from "../saved-layout-content.js";
import {
  UnheardSaves, answeredDocument, findLandedSave, saveMayHaveLanded, type HeldDocument, type UnheardSave,
} from "../unheard-save.js";

// ---------------------------------------------------------------------------
// The rules of a save whose answer never came: which failures may follow a
// stored save, which save a newer copy shows landed, and what the planner's
// document becomes when its answer is taken from that copy.
// ---------------------------------------------------------------------------

const CONFIG = "00000000-0000-4000-8000-00000000c0f1";
const ROUND_TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const F = "00000000-0000-4000-8000-000000000001";
const S = "00000000-0000-4000-8000-000000000002";
const T = "00000000-0000-4000-8000-000000000003";
const X = "00000000-0000-4000-8000-000000000901";
const Y = "00000000-0000-4000-8000-000000000902";
const Z = "00000000-0000-4000-8000-000000000903";
const isLocalId = (id: string): boolean => id.startsWith("local-");

function row(id: string, positionX: number, positionZ = 1): PlacedObject {
  return {
    id, configurationId: CONFIG, assetDefinitionId: ROUND_TABLE,
    positionX: positionX.toFixed(3), positionY: "0.000", positionZ: positionZ.toFixed(3),
    rotationX: "0.00000", rotationY: "0.00000", rotationZ: "0.00000", scale: "1.000", sortOrder: 0, metadata: null,
  };
}

function piece(id: string, positionX: number, positionZ = 1): EditorObject {
  return placedObjectToEditor(row(id, positionX, positionZ));
}

const BASE = [piece(F, 1), piece(S, 2), piece(T, 3)];
const HELD: HeldDocument = { revision: 2, base: BASE };

function save(sent: readonly EditorObject[], revision = 2): UnheardSave {
  return { session: 1, configId: CONFIG, revision, sent };
}

describe("a failure that may follow a stored save", () => {
  it("is no answer, a timeout, a server or gateway failure, or an answer this page cannot read", () => {
    expect(saveMayHaveLanded(new ApiError(0, "Network error", "NETWORK_ERROR"))).toBe(true);
    expect(saveMayHaveLanded(new ApiError(0, "Unexpected shape", "RESPONSE_VALIDATION_ERROR"))).toBe(true);
    expect(saveMayHaveLanded(new SyntaxError("Unexpected end of JSON input"))).toBe(true);
    expect(saveMayHaveLanded(new TypeError("Failed to fetch"))).toBe(true);
    for (const status of [408, 500, 502, 503, 504]) expect(saveMayHaveLanded(new ApiError(status, "Failed", "UNKNOWN")), String(status)).toBe(true);
  });

  it("is never a refusal, which is answered before anything is stored", () => {
    for (const status of [400, 401, 403, 404, 409, 413, 422, 429]) {
      expect(saveMayHaveLanded(new ApiError(status, "Refused", "REFUSED")), String(status)).toBe(false);
    }
  });
});

describe("the saves kept unanswered", () => {
  it("keeps a save that may have landed, forgets one refused, and only for its own layout, session and revision", () => {
    const saves = new UnheardSaves();
    const first = saves.sending(save([piece("local-1", 6)]));
    const second = saves.sending(save([piece("local-1", 6), piece("local-2", 8)]));
    saves.failed(first, true);
    saves.failed(second, false);
    expect(saves.heldAt(1, CONFIG, 2)).toEqual([first]);
    expect(saves.heldAt(2, CONFIG, 2)).toEqual([]);
    expect(saves.heldAt(1, CONFIG, 2)).toEqual([]);
  });

  it("lets every save go once one is answered", () => {
    const saves = new UnheardSaves();
    saves.failed(saves.sending(save([piece("local-1", 6)])), true);
    saves.forget();
    expect(saves.heldAt(1, CONFIG, 2)).toEqual([]);
  });
});

describe("the save a newer copy shows landed", () => {
  const placing = save([...BASE, piece("local-1", 6)]);

  it("is none in a copy no newer than the revision held", () => {
    expect(findLandedSave([placing], HELD, { revision: 2, objects: [...BASE, piece(X, 6)] }, isLocalId, true)).toBeNull();
  });

  it("is the save the next revision holds whole, its placed piece under the server's id, for a guest too", () => {
    const copy = { revision: 3, objects: [...BASE, piece(X, 6)] };
    for (const pieceByPiece of [false, true]) {
      const landed = findLandedSave([placing], HELD, copy, isLocalId, pieceByPiece);
      expect(landed?.save).toBe(placing);
      expect([...(landed?.placed ?? [])]).toEqual([["local-1", X]]);
      expect([...(landed?.changedSince ?? [])]).toEqual([]);
    }
  });

  it("is taken from the next revision whole only, unless it is looked for piece by piece", () => {
    const copy = { revision: 3, objects: [piece(F, 1), piece(S, 2), piece(T, 9), piece(X, 6)] };
    expect(findLandedSave([placing], HELD, copy, isLocalId, false)).toBeNull();
    expect([...(findLandedSave([placing], HELD, copy, isLocalId, true)?.placed ?? [])]).toEqual([["local-1", X]]);
  });

  it("needs every placed piece, and nothing else new, one revision on", () => {
    const two = save([...BASE, piece("local-1", 6), piece("local-2", 8)]);
    expect(findLandedSave([two], HELD, { revision: 3, objects: [...BASE, piece(X, 6)] }, isLocalId, true)).toBeNull();
    expect(findLandedSave([placing], HELD, { revision: 3, objects: [...BASE, piece(X, 6), piece(Y, 9)] }, isLocalId, true)).toBeNull();
  });

  it("is found by one piece further on, the others changed or removed by someone since", () => {
    const two = save([...BASE, piece("local-1", 6), piece("local-2", 8)]);
    const landed = findLandedSave([two], HELD, { revision: 5, objects: [...BASE, piece(X, 6, 4), piece(Y, 8)] }, isLocalId, true);
    expect([...(landed?.placed ?? [])]).toEqual([["local-2", Y]]);
    expect([...(landed?.changedSince ?? [])]).toEqual(["local-1"]);
  });

  it("is none when nothing it placed is in the copy: it did not land", () => {
    expect(findLandedSave([placing], HELD, { revision: 4, objects: [...BASE, piece(Y, 9)] }, isLocalId, true)).toBeNull();
  });

  it("never pairs a piece with a row the planner already knew, or one the save sent by its own id", () => {
    const known = save([...BASE, piece("local-1", 1)]);
    expect(findLandedSave([known], HELD, { revision: 4, objects: BASE }, isLocalId, true)).toBeNull();
  });

  it("pairs two identical pieces with two rows, never both with one", () => {
    const twins = save([...BASE, piece("local-1", 6), piece("local-2", 6)]);
    const both = findLandedSave([twins], HELD, { revision: 3, objects: [...BASE, piece(X, 6), piece(Y, 6)] }, isLocalId, true);
    expect(new Set(both?.placed.values())).toEqual(new Set([X, Y]));
    const one = findLandedSave([twins], HELD, { revision: 4, objects: [...BASE, piece(X, 6)] }, isLocalId, true);
    expect(one?.placed.size).toBe(1);
    expect(one?.changedSince.size).toBe(1);
  });

  it("is, of two saves in a row, the one each piece of the copy shows", () => {
    const first = save([...BASE, piece("local-1", 6)]);
    const second = save([...BASE, piece("local-1", 6), piece("local-2", 8)]);
    expect(findLandedSave([first, second], HELD, { revision: 3, objects: [...BASE, piece(X, 6)] }, isLocalId, true)?.save).toBe(first);
    expect(findLandedSave([first, second], HELD, { revision: 3, objects: [...BASE, piece(X, 6), piece(Y, 8)] }, isLocalId, true)?.save).toBe(second);
    expect(findLandedSave([first, second], HELD, { revision: 6, objects: [...BASE, piece(X, 6), piece(Y, 8)] }, isLocalId, true)?.save).toBe(second);
    // Further on, the first placed only what both did: the piece only the second placed stays new work.
    expect(findLandedSave([first, second], HELD, { revision: 6, objects: [...BASE, piece(X, 6), piece(Z, 1, 9)] }, isLocalId, true)?.save).toBe(first);
  });

  it("is none of the saves sent against another revision", () => {
    expect(findLandedSave([save([...BASE, piece("local-1", 6)], 1)], HELD, { revision: 3, objects: [...BASE, piece(X, 6)] }, isLocalId, true)).toBeNull();
  });
});

describe("the document with the lost answer taken from the copy", () => {
  it("takes the stored rows for what was not touched since, keeps a move made since, and leaves out what was taken away since", () => {
    const sent = [...BASE, piece("local-1", 6), piece("local-2", 8), piece("local-3", 10)];
    const placing = save(sent);
    const copy = { revision: 3, objects: [...BASE, piece(X, 6), piece(Y, 8), piece(Z, 10)] };
    const landed = findLandedSave([placing], HELD, copy, isLocalId, false);
    expect(landed).not.toBeNull();
    if (landed === null) return;
    // Since the save: the first piece moved, the second taken away, a fourth placed.
    const now = [...BASE, piece("local-1", 6, 4), piece("local-3", 10), piece("local-4", 12)];
    const answered = answeredDocument(landed, now, HELD, copy, isLocalId);
    expect(answered.base).toBe(copy.objects);
    expect(answered.objects.map((object) => [object.id, object.positionZ])).toEqual([
      [F, 1], [S, 1], [T, 1], [X, 4], [Z, 1], ["local-4", 1],
    ]);
    expect(answered.objects[4]).toBe(copy.objects[5]);
    expect(answered.dropped).toEqual([]);
  });

  it("further on, confirms what the save stored, and drops a placed piece someone has changed since", () => {
    const sent = [...BASE, piece("local-1", 6), piece("local-2", 8)];
    const placing = save(sent);
    // Since the save landed: a colleague moved the third table and the first placed piece.
    const copy = { revision: 5, objects: [piece(F, 1), piece(S, 2), piece(T, 3, 7), piece(X, 6, 5), piece(Y, 8)] };
    const landed = findLandedSave([placing], HELD, copy, isLocalId, true);
    expect(landed).not.toBeNull();
    if (landed === null) return;
    const answered = answeredDocument(landed, sent, HELD, copy, isLocalId);
    expect(answered.base.map((object) => [object.id, object.positionZ])).toEqual([[F, 1], [S, 1], [T, 1], [Y, 1]]);
    expect(answered.objects.map((object) => object.id)).toEqual([F, S, T, Y]);
    expect(answered.dropped.map((object) => object.id)).toEqual(["local-1"]);
  });
});

describe("pieces paired with stored rows", () => {
  it("pairs every piece the rounding lets match more than one row, where a first fit strands one", () => {
    const at = (id: string, positionX: number): EditorObject => ({ ...piece(id, 0), positionX });
    const kept = [at("local-1", 0.0006), at("local-2", 0)];
    const stored = [at(X, 0.0004), at(Y, 0.0009)];
    expect(new Map(pairSavedPieces(kept, stored))).toEqual(new Map([["local-1", Y], ["local-2", X]]));
    expect(matchSavedLayout(kept, stored, isLocalId)).not.toBeNull();
  });

  it("never pairs two pieces with one row", () => {
    expect(pairSavedPieces([piece("local-1", 6), piece("local-2", 6)], [piece(X, 6)]).size).toBe(1);
  });
});
