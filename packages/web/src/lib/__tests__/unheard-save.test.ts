import { describe, expect, it } from "vitest";
import { ApiError } from "../../api/client.js";
import type { RevisionConflict } from "../../api/configuration-conflict.js";
import type { PlacedObject } from "../../api/configurations.js";
import { placedObjectToEditor, type EditorObject } from "../../stores/editor-store.js";
import { matchSavedLayout, pairSavedPieces } from "../saved-layout-content.js";
import {
  UnheardSaves, answeredDocument, dressedTogether, findPlacedPieces, saveMayHaveLanded, savedWhole, sentTwice, withFoundPieces,
  type HeldDocument, type UnheardSave,
} from "../unheard-save.js";

// ---------------------------------------------------------------------------
// The rules of a save whose answer never came: which failures may follow a
// stored save, which refusal may be the save sent twice, when the next
// revision is the save, how each piece is found alone further on, and what the
// planner's document becomes. Nothing the person did is lost or changed.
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

function conflict(currentRevision: number, changedBy: string | null): RevisionConflict {
  return {
    expectedRevision: 2, currentRevision, message: "changed", changedAt: null,
    changedBy: changedBy === null ? null : { userId: changedBy, name: changedBy },
  };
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

describe("a refusal that may be the save itself, sent twice", () => {
  const sent = save([...BASE, piece("local-1", 6)]);

  it("names the very revision the save would have made, and this person or nobody", () => {
    expect(sentTwice(conflict(3, "planner-here"), sent, "planner-here")).toBe(true);
    expect(sentTwice(conflict(3, null), sent, "planner-here")).toBe(true);
    expect(sentTwice(conflict(3, null), sent, null)).toBe(true);
  });

  it("is not a refusal naming someone else, or another revision", () => {
    expect(sentTwice(conflict(3, "planner-there"), sent, "planner-here")).toBe(false);
    expect(sentTwice(conflict(3, "planner-there"), sent, null)).toBe(false);
    expect(sentTwice(conflict(4, "planner-here"), sent, "planner-here")).toBe(false);
    expect(sentTwice(conflict(3, "planner-here"), null, "planner-here")).toBe(false);
  });
});

describe("the saves kept unanswered", () => {
  it("keeps a save that may have landed, forgets one refused, and only for its own layout, session and revision", () => {
    const saves = new UnheardSaves();
    const first = saves.sending(save([piece("local-1", 6)]));
    const second = saves.sending(save([piece("local-1", 6), piece("local-2", 8)]));
    saves.failed(first, true);
    saves.failed(second, false);
    saves.failed(null, false);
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

describe("the next revision as the save", () => {
  const placing = save([...BASE, piece("local-1", 6)]);

  it("is the save when it holds the save's document whole, its placed piece under the server's id", () => {
    const whole = savedWhole([placing], HELD, { revision: 3, objects: [...BASE, piece(X, 6)] }, isLocalId);
    expect(whole?.save).toBe(placing);
    expect([...(whole?.placed ?? [])]).toEqual([["local-1", X]]);
  });

  it("is not the save when anything else is in it, or it is further on", () => {
    expect(savedWhole([placing], HELD, { revision: 3, objects: [piece(F, 1), piece(S, 2), piece(T, 9), piece(X, 6)] }, isLocalId)).toBeNull();
    expect(savedWhole([placing], HELD, { revision: 4, objects: [...BASE, piece(X, 6)] }, isLocalId)).toBeNull();
    expect(savedWhole([save([...BASE, piece("local-1", 6)], 1)], HELD, { revision: 3, objects: [...BASE, piece(X, 6)] }, isLocalId)).toBeNull();
  });

  it("is, of two saves in a row, the one whose document it holds", () => {
    const first = save([...BASE, piece("local-1", 6)]);
    const second = save([...BASE, piece("local-1", 6), piece("local-2", 8)]);
    expect(savedWhole([first, second], HELD, { revision: 3, objects: [...BASE, piece(X, 6)] }, isLocalId)?.save).toBe(first);
    expect(savedWhole([first, second], HELD, { revision: 3, objects: [...BASE, piece(X, 6), piece(Y, 8)] }, isLocalId)?.save).toBe(second);
  });
});

describe("each piece found alone", () => {
  it("is found among the rows the planner never knew, as it was sent, one to one", () => {
    const placing = save([...BASE, piece("local-1", 6), piece("local-2", 8)]);
    const found = findPlacedPieces([placing], HELD, { revision: 5, objects: [...BASE, piece(X, 6), piece(Y, 9)] }, isLocalId);
    expect([...found].map(([id, piece]) => [id, piece.row.id, piece.asSent])).toEqual([["local-1", X, true]]);
  });

  it("is never a row the planner knew, or one a save sent by its own id", () => {
    const known = save([...BASE, piece("local-1", 1)]);
    expect(findPlacedPieces([known], HELD, { revision: 4, objects: BASE }, isLocalId).size).toBe(0);
  });

  it("is found in any state one of the saves sent", () => {
    const first = save([...BASE, piece("local-1", 6)]);
    const second = save([...BASE, piece("local-1", 6, 4)]);
    const found = findPlacedPieces([first, second], HELD, { revision: 4, objects: [...BASE, piece(X, 6)] }, isLocalId);
    expect(found.get("local-1")?.row.id).toBe(X);
  });

  it("is found by kind and place when someone dressed its row since", () => {
    const placing = save([...BASE, piece("local-1", 6)]);
    const dressed = { ...piece(X, 6), clothed: true, clothStyle: "white" as const, label: "Top table" };
    const found = findPlacedPieces([placing], HELD, { revision: 4, objects: [...BASE, dressed] }, isLocalId);
    expect(found.get("local-1")).toEqual({ row: dressed, asSent: false });
  });

  it("is not found where someone moved its row since", () => {
    const placing = save([...BASE, piece("local-1", 6)]);
    expect(findPlacedPieces([placing], HELD, { revision: 4, objects: [...BASE, piece(X, 6, 5)] }, isLocalId).size).toBe(0);
  });

  it("pairs two identical pieces with two rows, never both with one, and takes a row found as sent before one by kind", () => {
    const twins = save([...BASE, piece("local-1", 6), piece("local-2", 6)]);
    const both = findPlacedPieces([twins], HELD, { revision: 4, objects: [...BASE, piece(X, 6), piece(Y, 6)] }, isLocalId);
    expect(new Set([...both.values()].map((found) => found.row.id))).toEqual(new Set([X, Y]));
    const one = findPlacedPieces([twins], HELD, { revision: 4, objects: [...BASE, piece(X, 6)] }, isLocalId);
    expect(one.size).toBe(1);
  });
});

describe("the document with what was found", () => {
  it("with the next revision whole: the stored rows for what was not touched since, a move made since kept, what was taken away left out", () => {
    const sent = [...BASE, piece("local-1", 6), piece("local-2", 8), piece("local-3", 10)];
    const copy = { revision: 3, objects: [...BASE, piece(X, 6), piece(Y, 8), piece(Z, 10)] };
    const whole = savedWhole([save(sent)], HELD, copy, isLocalId);
    expect(whole).not.toBeNull();
    if (whole === null) return;
    // Since the save: the first piece moved, the second taken away, a fourth placed.
    const now = [...BASE, piece("local-1", 6, 4), piece("local-3", 10), piece("local-4", 12)];
    const answered = answeredDocument(whole, now, copy);
    expect(answered.base).toBe(copy.objects);
    expect(answered.objects.map((object) => [object.id, object.positionZ])).toEqual([
      [F, 1], [S, 1], [T, 1], [X, 4], [Z, 1], ["local-4", 1],
    ]);
    expect(answered.objects[4]).toBe(copy.objects[5]);
  });

  it("further on: each piece found takes its row, nothing else changes, and the rest stays the person's work", () => {
    const now = [piece(F, 1, 4), piece(T, 3), piece("local-1", 6), piece("local-2", 8)];
    const colleagues = piece(X, 6);
    const found = new Map([["local-1", { row: colleagues, asSent: true }]]);
    const answered = withFoundPieces(now, BASE, found);
    expect(answered.objects).toEqual([now[0], now[1], colleagues, now[3]]);
    expect(answered.base).toEqual([...BASE, colleagues]);
  });

  it("further on: a piece the person changed since keeps their change on the row it is", () => {
    const answered = withFoundPieces([piece("local-1", 6, 4)], BASE, new Map([["local-1", { row: piece(X, 6), asSent: true }]]));
    expect(answered.objects.map((object) => [object.id, object.positionZ])).toEqual([[X, 4]]);
  });
});

describe("a piece and its row, dressed by two people", () => {
  const row = { ...piece(X, 6), clothed: true, clothStyle: "white" as const, label: "Top table", notes: "Vegan" };

  it("keeps the person's place if they moved it since, else the stored one, and every dressing of both", () => {
    const own = { ...piece("local-1", 6, 4), chairStyle: "Gold", notes: "Nut allergy" };
    const together = dressedTogether(row, own);
    expect(together).toMatchObject({
      id: X, positionZ: 4, clothed: true, clothStyle: "white", chairStyle: "Gold", label: "Top table", notes: "Vegan\nNut allergy",
    });
    expect(dressedTogether(row, piece("local-1", 6.0004)).positionX).toBe(row.positionX);
  });

  it("keeps the person's own dressing where both gave one, and a note once when both are the same", () => {
    const own = { ...piece("local-1", 6), clothed: true, clothStyle: "black" as const, label: "Table 7", notes: "Vegan" };
    expect(dressedTogether(row, own)).toMatchObject({ clothStyle: "black", label: "Table 7", notes: "Vegan" });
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
