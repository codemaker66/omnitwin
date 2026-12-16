import { describe, expect, it } from "vitest";
import type { EditorObject } from "../../stores/editor-store.js";
import type { AnonymousPlannerDraft } from "../anonymous-planner-draft.js";
import { keptCopiesApplied, keptWorkTogether } from "../kept-copies.js";

// ---------------------------------------------------------------------------
// Copies of one layout's work kept by pages that have gone, brought back
// together: each brings only what its page changed, by the base it was edited
// from, over what is there by then; the later copy stands where both changed
// one piece; and a piece is one piece however many copies hold it.
// ---------------------------------------------------------------------------

const STAGE = "00000000-0000-4000-8000-0000000000e1";
const TABLE = "00000000-0000-4000-8000-0000000000e2";
const CHAIR = "chair-asset";

function piece(id: string, positionX: number, positionZ = 1, assetDefinitionId = "stage-asset"): EditorObject {
  return {
    id, assetDefinitionId, positionX, positionY: 0, positionZ, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1,
    sortOrder: 0, clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null, notes: "",
  };
}

const SERVER = [piece(STAGE, 1), piece(TABLE, 5)];

/** A page's copy: its work, edited from the server's document at `revision`. */
function copy(page: string, at: number, objects: readonly EditorObject[], extra: Partial<AnonymousPlannerDraft> = {}, revision = 2): AnonymousPlannerDraft {
  const baseIds = new Set(SERVER.map((object) => object.id));
  const mine = new Map(objects.map((object) => [object.id, object]));
  const changed = SERVER.filter((object) => {
    const now = mine.get(object.id);
    return now === undefined || now.positionX !== object.positionX || now.positionZ !== object.positionZ;
  });
  return {
    version: 1, configId: "cfg-1", spaceId: "space-1", venueId: "venue-1", baseRevision: revision, updatedAtMs: at,
    hasUnsavedLocalChanges: true, ownerUserId: "user-a", writerPageId: page,
    base: { changed, addedIds: objects.filter((object) => !baseIds.has(object.id)).map((object) => object.id) },
    objects: [...objects],
    ...extra,
  };
}

function where(objects: readonly EditorObject[]): string[] {
  return objects.map((object) => `${object.id}@${String(object.positionX)},${String(object.positionZ)}`).sort();
}

describe("copies of one layout's work, brought back together", () => {
  it("brings the stage one tab moved and the chairs another added, each by what its page changed", () => {
    const moved = copy("page-a", 100, [piece(STAGE, 9), piece(TABLE, 5)]);
    const chairs = copy("page-b", 200, [piece(STAGE, 1), piece(TABLE, 5), piece("local-1", 3, 1, CHAIR), piece("local-2", 4, 1, CHAIR)]);
    const together = keptWorkTogether([chairs, moved], 2, SERVER);
    expect(together?.copies.map((one) => one.writerPageId)).toEqual(["page-a", "page-b"]);
    expect(where(together?.draft.objects ?? [])).toEqual(where([piece(STAGE, 9), piece(TABLE, 5), piece("local-1", 3), piece("local-2", 4)]));
    expect(together?.draft).toMatchObject({ baseRevision: 2, updatedAtMs: 200 });
    expect(together?.draft.base?.changed.map((object) => [object.id, object.positionX])).toEqual([[STAGE, 1]]);
    expect([...(together?.draft.base?.addedIds ?? [])].sort()).toEqual(["local-1", "local-2"]);
  });

  it("lets the later copy stand where both moved one piece, and the step before it hold the earlier", () => {
    const earlier = copy("page-a", 100, [piece(STAGE, 7), piece(TABLE, 5)]);
    const later = copy("page-b", 200, [piece(STAGE, 8), piece(TABLE, 6)]);
    const together = keptWorkTogether([later, earlier], 2, SERVER);
    expect(where(together?.draft.objects ?? [])).toEqual(where([piece(STAGE, 8), piece(TABLE, 6)]));
    const steps = keptCopiesApplied(SERVER, together?.copies ?? [], SERVER);
    expect(steps.map(where)).toEqual([
      where([piece(STAGE, 7), piece(TABLE, 5)]),
      where([piece(STAGE, 8), piece(TABLE, 6)]),
    ]);
  });

  it("brings back a piece one copy took away, and takes it away when the later copy did", () => {
    const tookAway = copy("page-a", 100, [piece(STAGE, 1)]);
    const keptIt = copy("page-b", 200, [piece(STAGE, 1), piece(TABLE, 6)]);
    expect(where(keptWorkTogether([tookAway, keptIt], 2, SERVER)?.draft.objects ?? [])).toEqual(where([piece(STAGE, 1), piece(TABLE, 6)]));
    const movedIt = copy("page-a", 100, [piece(STAGE, 1), piece(TABLE, 6)]);
    const tookItAway = copy("page-b", 200, [piece(STAGE, 1)]);
    expect(where(keptWorkTogether([movedIt, tookItAway], 2, SERVER)?.draft.objects ?? [])).toEqual(where([piece(STAGE, 1)]));
  });

  it("keeps two pages' own numbered pieces apart, and one piece both brought back from a copy as one", () => {
    const first = copy("page-a", 100, [...SERVER, piece("local-1", 3, 1, CHAIR)]);
    const second = copy("page-b", 200, [...SERVER, piece("local-1", 4, 1, CHAIR)]);
    const apart = keptWorkTogether([first, second], 2, SERVER);
    expect(apart?.draft.objects.filter((object) => object.assetDefinitionId === CHAIR).map((object) => object.positionX).sort()).toEqual([3, 4]);
    expect(new Set(apart?.draft.objects.map((object) => object.id)).size).toBe(4);

    // Both pages brought back one gone page's copy, which held local-1, and each moved that chair.
    const carries = [{ page: "page-gone", at: 50, through: 1 }];
    const bothA = copy("page-a", 100, [...SERVER, piece("local-1", 3, 1, CHAIR), piece("local-2", 7, 1, CHAIR)], { carries });
    const bothB = copy("page-b", 200, [...SERVER, piece("local-1", 4, 1, CHAIR), piece("local-2", 8, 1, CHAIR)], { carries });
    const chairs = keptWorkTogether([bothA, bothB], 2, SERVER)?.draft.objects.filter((object) => object.assetDefinitionId === CHAIR) ?? [];
    // The one carried chair stands where the later page left it; each page's own local-2 is a chair of its own.
    expect(chairs.map((object) => object.positionX).sort((a, b) => a - b)).toEqual([4, 7, 8]);
  });

  it("knows a piece by the identity it was sent under, and takes a row the server holds under it as that piece", () => {
    const identity = "00000000-0000-4000-8000-0000000000f1";
    const sent = copy("page-a", 100, [...SERVER, piece("local-1", 3, 1, CHAIR)], { identities: [["local-1", identity]] });
    const sentAgain = copy("page-b", 200, [...SERVER, piece("local-7", 3, 2, CHAIR)], { identities: [["local-7", identity]] });
    const one = keptWorkTogether([sent, sentAgain], 2, SERVER)?.draft.objects.filter((object) => object.assetDefinitionId === CHAIR) ?? [];
    expect(one.map((object) => [object.id, object.positionZ])).toEqual([["local-1", 2]]);

    // A save of page-a's landed unheard: the server holds the chair under that identity.
    const stored = [...SERVER, piece(identity, 3, 1, CHAIR)];
    const moved = copy("page-a", 100, [...SERVER, piece("local-1", 3, 5, CHAIR)], { identities: [["local-1", identity]] });
    const other = copy("page-b", 200, [piece(STAGE, 2), piece(TABLE, 5)]);
    const applied = keptCopiesApplied(stored, [moved, other], stored).at(-1) ?? [];
    expect(applied.filter((object) => object.assetDefinitionId === CHAIR).map((object) => [object.id, object.positionZ])).toEqual([[identity, 5]]);
    expect(applied.find((object) => object.id === STAGE)?.positionX).toBe(2);
  });

  it("comes back on the newer version, with no conflict, when a copy from an older one changed nothing the server changed since", () => {
    const current = copy("page-a", 100, [piece(STAGE, 9), piece(TABLE, 5)], {}, 3);
    const older = copy("page-b", 200, [piece(STAGE, 1), piece(TABLE, 5), piece("local-1", 3, 1, CHAIR)], {}, 2);
    const together = keptWorkTogether([current, older], 3, SERVER);
    expect(together?.draft.baseRevision).toBe(3);
    expect(where(together?.draft.objects ?? [])).toEqual(where([piece(STAGE, 9), piece(TABLE, 5), piece("local-1", 3)]));
  });

  it("meets the newer version as a conflict, at the older revision, where a copy from it changed a piece the server changed since", () => {
    // The server moved the table from 5 to 7 at revision 3; a copy from revision 2 moved it to 6.
    const server = [piece(STAGE, 1), piece(TABLE, 7)];
    const current = copy("page-a", 100, [piece(STAGE, 9), piece(TABLE, 7)], { base: { changed: [piece(STAGE, 1)], addedIds: [] } }, 3);
    const older = copy("page-b", 200, [piece(STAGE, 1), piece(TABLE, 6)], {}, 2);
    const together = keptWorkTogether([current, older], 3, server);
    expect(together?.draft.baseRevision).toBe(2);
    expect(where(together?.draft.objects ?? [])).toEqual(where([piece(STAGE, 9), piece(TABLE, 6)]));
    // The base holds the table as that copy had it before moving it, so the conflict names the server's move.
    expect(together?.draft.base?.changed.find((object) => object.id === TABLE)?.positionX).toBe(5);
  });

  it("comes back on the newer version, with no conflict, where the server already holds a piece as an older copy left it", () => {
    // The copy from revision 2 moved the table to 6; its save was stored at revision 3 with the answer lost.
    const server = [piece(STAGE, 1), piece(TABLE, 6)];
    const current = copy("page-a", 100, [piece(STAGE, 9), piece(TABLE, 6)], { base: { changed: [piece(STAGE, 1)], addedIds: [] } }, 3);
    const older = copy("page-b", 200, [piece(STAGE, 1), piece(TABLE, 6)], {}, 2);
    const together = keptWorkTogether([current, older], 3, server);
    expect(together?.draft.baseRevision).toBe(3);
    expect(where(together?.draft.objects ?? [])).toEqual(where([piece(STAGE, 9), piece(TABLE, 6)]));
  });
});
