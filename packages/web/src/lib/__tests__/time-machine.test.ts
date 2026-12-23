import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { ActionSchema, type JsonValue } from "@omnitwin/types";
import { AuditEntrySchema, type AuditLogEntry } from "../../api/action-log.js";
import { replayActions, type ReplayObject } from "../action-log-replay.js";
import { deriveBaseFromLive, documentAtOrdinal, planRestore, timelineMarkers } from "../time-machine.js";

// ---------------------------------------------------------------------------
// The Time Machine — G4's payoff. Deep undo, version restore and replay are
// NOT three features: they are three questions asked of one engine.
//
//   "what did the room look like at ordinal N?"        -> documentAtOrdinal
//   "show me the points I can travel to"               -> timelineMarkers
//   "put the room back to N"                           -> planRestore
//
// The load-bearing design decision: restoring NEVER rewrites history. It
// APPENDS one `layout.restore` Action whose delta moves the live document to
// the historical state, and whose inverse brings it back. The trail stays
// append-only, so restoring is itself an auditable, reversible act — and a
// restore can be undone like any other gesture.
// ---------------------------------------------------------------------------

// Concretely typed rather than `ReplayObject` (which permits `unknown`
// values, so TypeScript cannot prove a fixture is JSON-serializable once it
// is embedded in an Action payload). Still assignable to ReplayObject.
// A `type` alias, not an `interface`: interfaces get no implicit index
// signature, so they satisfy neither JsonValue nor ReplayObject even when
// every member is JSON-safe. This is the fix, not a cast.
type PlanObject = {
  readonly id: string;
  readonly kind: string;
  readonly positionX: number;
};

const TABLE: PlanObject = { id: "obj-table", kind: "table-round", positionX: 1 };
const CHAIR: PlanObject = { id: "obj-chair", kind: "chair", positionX: 4 };

const CTX = {
  actor: { kind: "operator" as const, ref: "user-1" },
  surface: "planner",
  makeId: () => "6f9619ff-8b86-4d01-b42d-00cf4fc964ff",
  now: () => "2026-07-25T12:00:00.000Z",
};

function entry(ordinal: number, overrides: Partial<AuditLogEntry> = {}): AuditLogEntry {
  return {
    ordinal,
    id: `00000000-0000-4000-8000-${String(ordinal).padStart(12, "0")}`,
    batchId: "0d4d0b6e-3a63-4a5d-9c1e-2f6b8a7c5d4e",
    revision: 3,
    submittedBy: "00000000-0000-4000-8000-000000000099",
    actor: { kind: "operator" },
    intent: "object.place",
    payload: { label: "Place", added: [], removed: [], updated: [] },
    inverse: { label: "Place", added: [], removed: [], updated: [] },
    provenance: { surface: "planner" },
    recordedTs: "2026-07-25T10:00:00.000Z",
    receivedAt: "2026-07-25T10:00:01.000Z",
    ...overrides,
  };
}

function place(ordinal: number, object: PlanObject, index = 0): AuditLogEntry {
  return entry(ordinal, {
    intent: "object.place",
    payload: { label: `Place ${object.kind}`, added: [{ object, index }], removed: [], updated: [] },
    inverse: { label: `Place ${object.kind}`, added: [], removed: [{ object, index }], updated: [] },
  });
}

function move(ordinal: number, id: string, from: number, to: number): AuditLogEntry {
  return entry(ordinal, {
    intent: "object.update",
    payload: { label: "Move", added: [], removed: [], updated: [{ id, before: { positionX: from }, after: { positionX: to } }] },
    inverse: { label: "Move", added: [], removed: [], updated: [{ id, before: { positionX: to }, after: { positionX: from } }] },
  });
}

/** A recorded trail: place a table, place a chair, move the table twice. */
const TRAIL: readonly AuditLogEntry[] = [
  place(10, TABLE),
  place(20, CHAIR, 1),
  move(30, "obj-table", 1, 5),
  move(40, "obj-table", 5, 9),
];

describe("documentAtOrdinal", () => {
  it("reconstructs the room as it stood at any recorded point", () => {
    expect(documentAtOrdinal(TRAIL, 0).objects).toEqual([]);
    expect(documentAtOrdinal(TRAIL, 10).objects).toEqual([TABLE]);
    expect(documentAtOrdinal(TRAIL, 20).objects.map((o) => o.id)).toEqual(["obj-table", "obj-chair"]);
    expect(documentAtOrdinal(TRAIL, 30).objects[0]).toEqual({ ...TABLE, positionX: 5 });
    expect(documentAtOrdinal(TRAIL, 40).objects[0]).toEqual({ ...TABLE, positionX: 9 });
  });

  it("is inclusive of the named ordinal and ignores everything after it", () => {
    const at30 = documentAtOrdinal(TRAIL, 30);
    expect(at30.objects[0]).toEqual({ ...TABLE, positionX: 5 }); // the 30 move IS applied
    expect(at30.appliedThrough).toBe(30);
  });

  it("lands between recorded ordinals without inventing state", () => {
    // Server ordinals are sparse (other configurations interleave). Asking
    // for 25 must give exactly the state after 20 — never a partial 30.
    expect(documentAtOrdinal(TRAIL, 25).objects.map((o) => o.id)).toEqual(["obj-table", "obj-chair"]);
    expect(documentAtOrdinal(TRAIL, 25).appliedThrough).toBe(20);
  });

  it("beyond the newest ordinal equals the full replay", () => {
    expect(documentAtOrdinal(TRAIL, 9_999).objects).toEqual(documentAtOrdinal(TRAIL, 40).objects);
  });

  it("honours recorded undo/redo — history is replayed, not recomputed", () => {
    const withUndo = [...TRAIL, entry(50, { intent: "history.undo", payload: { label: "Move" }, inverse: { intent: "history.redo" } })];
    // The undo reverts the ordinal-40 move, so the table returns to 5.
    expect(documentAtOrdinal(withUndo, 50).objects[0]).toEqual({ ...TABLE, positionX: 5 });
  });

  it("reports the same issues the replayer would, and never throws on a broken trail", () => {
    const broken = [place(20, TABLE), place(10, CHAIR)]; // out of server order
    const result = documentAtOrdinal(broken, 20);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(result.objects).toEqual([]);
  });
});

describe("the base state — the trail is not self-sufficient on its own", () => {
  // loadConfiguration writes the saved objects straight into the store with
  // an empty history and emits NO Action for them (editor-store.ts). So for
  // any configuration reopened in a later session the trail holds only the
  // NEW gestures. Replaying from empty then reconstructs a room missing all
  // pre-existing furniture — and silently reports the follow-up edits as
  // touching absent objects. The engine must therefore accept the loaded
  // objects as an explicit starting point.
  const LOADED: readonly ReplayObject[] = [TABLE];
  const MOVE_ONLY: readonly AuditLogEntry[] = [move(10, "obj-table", 1, 7)];

  it("without a base, a reopened configuration replays as a room missing its furniture (documented, not desired)", () => {
    const blind = documentAtOrdinal(MOVE_ONLY, 10);
    expect(blind.objects).toEqual([]);
    expect(blind.issues.some((issue) => issue.includes("not present"))).toBe(true);
  });

  it("with the loaded objects as the base, the same trail reconstructs correctly", () => {
    const anchored = documentAtOrdinal(MOVE_ONLY, 10, LOADED);
    expect(anchored.objects).toEqual([{ ...TABLE, positionX: 7 }]);
    expect(anchored.issues).toEqual([]);
  });

  it("travelling to before the first recorded gesture returns the base itself", () => {
    expect(documentAtOrdinal(MOVE_ONLY, 0, LOADED).objects).toEqual(LOADED);
  });

  it("the base never leaks between calls", () => {
    documentAtOrdinal(MOVE_ONLY, 10, LOADED);
    expect(LOADED).toEqual([TABLE]); // caller's array untouched
  });
});

describe("deriveBaseFromLive — recovering the room the trail started from", () => {
  // The flaw this closes: loadConfiguration writes a saved layout's objects
  // straight into the store and emits NO Action for them, so a reopened
  // configuration's trail holds only what happened SINCE. Replaying it from
  // an empty room loses all the pre-existing furniture.
  //
  // The fix needs no server change, because the trail already carries every
  // inverse: walk it newest-to-oldest applying those inverses to the LIVE
  // room, and you arrive at the document the trail began from.
  const LIVE: readonly ReplayObject[] = [{ ...TABLE, positionX: 7 }, CHAIR];

  it("walks the inverses backwards to recover the starting room", () => {
    // Trail: the table moved 1 -> 7, then the chair was placed.
    const trail: readonly AuditLogEntry[] = [
      move(10, "obj-table", 1, 7),
      place(20, CHAIR, 1),
    ];
    const derived = deriveBaseFromLive(LIVE, trail);
    // Before the trail: the table sat at 1 and the chair did not exist.
    expect(derived.base).toEqual([TABLE]);
    expect(derived.exact).toBe(true);
  });

  it("feeds documentAtOrdinal so a reopened layout replays correctly end to end", () => {
    const trail: readonly AuditLogEntry[] = [move(10, "obj-table", 1, 7), place(20, CHAIR, 1)];
    const { base } = deriveBaseFromLive(LIVE, trail);

    // Travelling to the oldest point now shows the real starting room,
    // not an empty one — and the newest point matches what is on screen.
    expect(documentAtOrdinal(trail, 0, base).objects).toEqual([TABLE]);
    expect(documentAtOrdinal(trail, 10, base).objects).toEqual([{ ...TABLE, positionX: 7 }]);
    const newest = documentAtOrdinal(trail, 20, base).objects;
    expect(newest).toEqual(LIVE);
  });

  it("an empty trail leaves the live room untouched", () => {
    const derived = deriveBaseFromLive(LIVE, []);
    expect(derived.base).toEqual(LIVE);
    expect(derived.exact).toBe(true);
  });

  it("says so honestly when a fold makes the start unrecoverable", () => {
    // A summary has no inverse, so everything before it is unreachable.
    const trail: readonly AuditLogEntry[] = [
      entry(5, { intent: "log.summarized", payload: { folded: 900 }, inverse: null }),
      move(10, "obj-table", 1, 7),
    ];
    const derived = deriveBaseFromLive(LIVE, trail);
    expect(derived.exact).toBe(false);
    expect(derived.reason).toContain("summarized");
  });

  it("never mutates the live room it was handed", () => {
    const trail: readonly AuditLogEntry[] = [move(10, "obj-table", 1, 7)];
    deriveBaseFromLive(LIVE, trail);
    expect(LIVE[0]?.positionX).toBe(7);
  });
});

describe("timelineMarkers", () => {
  it("offers one travellable point per recorded gesture, newest first, with human labels", () => {
    const markers = timelineMarkers(TRAIL);
    expect(markers.map((m) => m.ordinal)).toEqual([40, 30, 20, 10]);
    expect(markers[0]?.title).toBe("Move");
    expect(markers[3]?.title).toBe("Place table-round");
    expect(markers[0]?.actorLabel).toBe("Operator");
    expect(markers[0]?.when).toContain("10:00");
  });

  it("marks which points are structural (add/remove) versus adjustments", () => {
    const markers = timelineMarkers(TRAIL);
    expect(markers.find((m) => m.ordinal === 10)?.structural).toBe(true);
    expect(markers.find((m) => m.ordinal === 30)?.structural).toBe(false);
  });

  it("excludes log-management records — a fold summary is not a place you can travel to", () => {
    const withFold = [entry(5, { intent: "log.summarized", payload: { folded: 900 }, inverse: null }), ...TRAIL];
    expect(timelineMarkers(withFold).some((m) => m.ordinal === 5)).toBe(false);
  });
});

describe("planRestore", () => {
  it("emits ONE append-only Action whose delta moves the live room to the historical state", () => {
    const current = documentAtOrdinal(TRAIL, 40).objects; // table at 9, chair present
    const target = documentAtOrdinal(TRAIL, 10).objects; // table at 1, no chair

    const action = planRestore(current, target, CTX, { targetOrdinal: 10 });
    if (action === null) throw new Error("expected a restore action");

    expect(ActionSchema.safeParse(action).success).toBe(true);
    expect(action.intent).toBe("layout.restore");
    expect(action.provenance).toEqual({ surface: "planner", tool: "time-machine" });

    const payload = action.payload as {
      targetOrdinal: number;
      removed: { object: { id: string } }[];
      updated: { id: string; after: Record<string, unknown> }[];
    };
    expect(payload.targetOrdinal).toBe(10);
    expect(payload.removed.map((r) => r.object.id)).toEqual(["obj-chair"]); // the chair goes
    expect(payload.updated[0]?.after).toEqual({ positionX: 1 }); // the table moves back
  });

  it("carries a true inverse — a restore is itself undoable", () => {
    const current = documentAtOrdinal(TRAIL, 40).objects;
    const target = documentAtOrdinal(TRAIL, 10).objects;
    const action = planRestore(current, target, CTX, { targetOrdinal: 10 });
    if (action === null) throw new Error("expected a restore action");

    const inverse = action.inverse as {
      added: { object: { id: string } }[];
      updated: { id: string; after: Record<string, unknown> }[];
    };
    expect(inverse.added.map((a) => a.object.id)).toEqual(["obj-chair"]); // the chair comes back
    expect(inverse.updated[0]?.after).toEqual({ positionX: 9 }); // the table returns to 9
  });

  it("returns null when the room already matches the target — no empty audit noise", () => {
    const current = documentAtOrdinal(TRAIL, 40).objects;
    expect(planRestore(current, current, CTX, { targetOrdinal: 40 })).toBeNull();
  });

  it("the restore action is itself replayable — the trail stays self-sufficient", async () => {
    const { replayActions } = await import("../action-log-replay.js");
    const current = documentAtOrdinal(TRAIL, 40).objects;
    const target = documentAtOrdinal(TRAIL, 10).objects;
    const action = planRestore(current, target, CTX, { targetOrdinal: 10 });
    if (action === null) throw new Error("expected a restore action");

    // Append the restore to the trail as the server would, then replay the
    // WHOLE thing from zero: the reconstruction must equal the target.
    const appended: AuditLogEntry[] = [
      ...TRAIL,
      entry(50, { intent: action.intent, payload: action.payload, inverse: action.inverse }),
    ];
    const replayed = replayActions(appended);
    expect(replayed.issues).toEqual([]);
    expect(replayed.objects).toEqual(target);
  });

  it("deep undo is the same engine: N gestures back, beyond the in-memory cap", () => {
    // A 250-gesture trail — far past the 100-entry undo timeline. Travelling
    // to gesture 5 must still be exact, because the trail is the truth.
    const long: AuditLogEntry[] = [place(1, TABLE)];
    for (let i = 2; i <= 250; i += 1) long.push(move(i, "obj-table", i - 1, i));
    const deep = documentAtOrdinal(long, 5);
    expect(deep.objects[0]).toEqual({ ...TABLE, positionX: 5 });

    const action = planRestore(documentAtOrdinal(long, 250).objects, deep.objects, CTX, { targetOrdinal: 5 });
    if (action === null) throw new Error("expected a restore action");
    expect((action.payload as { updated: { after: { positionX: number } }[] }).updated[0]?.after.positionX).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// A trail the retention pass has been through. On a layout's allergy-note
// date the API takes each piece's note out of every logged action and marks
// the record that held it notesRedacted: true (api
// services/piece-note-retention.ts). The planner records a piece whole, so
// the mark travels as one of the piece's fields.
// ---------------------------------------------------------------------------

type RecordedPiece = {
  readonly id: string;
  readonly assetDefinitionId: string;
  readonly positionX: number;
  readonly positionY: number;
  readonly positionZ: number;
  readonly rotationY: number;
  readonly scale: number;
  readonly groupId: null;
  readonly label: string;
  readonly notesRedacted: boolean;
};

describe("a trail the retention pass has been through", () => {
  const MARKED: RecordedPiece = {
    id: "local-1", assetDefinitionId: "round-table-6ft", positionX: 1, positionY: 0, positionZ: 2, rotationY: 0, scale: 1,
    groupId: null, label: "Table 5", notesRedacted: true,
  };
  const REDACTED_TRAIL: readonly AuditLogEntry[] = [
    entry(10, {
      intent: "object.place",
      payload: { label: "Place 6ft Round Table", added: [{ object: MARKED, index: 0 }], removed: [], updated: [], selectionBefore: [], selectionAfter: [] },
      inverse: { label: "Place 6ft Round Table", added: [], removed: [{ object: MARKED, index: 0 }], updated: [], selectionBefore: [], selectionAfter: [] },
    }),
    entry(20, {
      intent: "object.update",
      payload: { label: "Edit note", added: [], removed: [], updated: [{ id: "local-1", before: { notes: "" }, after: { notesRedacted: true } }] },
      inverse: { label: "Edit note", added: [], removed: [], updated: [{ id: "local-1", before: { notesRedacted: true }, after: { notes: "" } }] },
    }),
    move(30, "local-1", 1, 6),
  ];

  it("still reads, travels, anchors and plans a restore", () => {
    for (const item of REDACTED_TRAIL) {
      expect(AuditEntrySchema.safeParse(item).success, String(item.ordinal)).toBe(true);
    }
    // The piece stands where it stood, without a note.
    const atNoteEdit = documentAtOrdinal(REDACTED_TRAIL, 20);
    expect(atNoteEdit.issues).toEqual([]);
    expect(atNoteEdit.objects).toEqual([MARKED]);
    // The live room (the editor holds an empty note, not the mark) walks back exactly.
    const { notesRedacted: _mark, ...unmarked } = MARKED;
    const live: readonly ReplayObject[] = [{ ...unmarked, positionX: 6, notes: "" }];
    expect(deriveBaseFromLive(live, REDACTED_TRAIL)).toEqual({ base: [], exact: true });
    // A restore across it is a valid action, and replays.
    const restore = planRestore(documentAtOrdinal(REDACTED_TRAIL, 30).objects, atNoteEdit.objects, CTX, { targetOrdinal: 20 });
    if (restore === null) throw new Error("expected a restore action");
    expect(ActionSchema.safeParse(restore).success).toBe(true);
    expect(restore.payload).toMatchObject({ added: [], removed: [], updated: [{ id: "local-1", before: { positionX: 6 }, after: { positionX: 1 } }] });
    const replayed = documentAtOrdinal([...REDACTED_TRAIL, entry(40, { intent: restore.intent, payload: restore.payload, inverse: restore.inverse })], 40);
    expect(replayed.issues).toEqual([]);
    expect(replayed.objects).toEqual([MARKED]);
  });
});

// ---------------------------------------------------------------------------
// The redactor's own output. The API's unit case (packages/api/src/__tests__/
// piece-note-retention.test.ts) builds the unredacted trail below from the
// planner's recorded shapes, runs the real redactor on it, and asserts that
// the checksum of the two trails is REDACTED_TRAIL_SHA256 and that this file
// declares that same value; this case asserts its own two copies hash to it.
// A change to the redactor's output, or to either copy, fails one of them.
// ---------------------------------------------------------------------------

const REDACTED_TRAIL_SHA256 = "f738865ce3ad318139a2aa847e49777697378f65541d94371a59ff9f6e0c6ec7";

/** sha256 of the value's JSON with every record's keys in order. */
function trailChecksum(value: unknown): string {
  const canonical = (item: unknown): unknown => {
    if (Array.isArray(item)) return item.map(canonical);
    if (typeof item !== "object" || item === null) return item;
    return Object.fromEntries(Object.entries(item).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([key, inner]) => [key, canonical(inner)]));
  };
  return createHash("sha256").update(JSON.stringify(canonical(value))).digest("hex");
}

type TrailPiece = { readonly id: string } & Readonly<Record<string, string | number | boolean | null>>;
type TrailAction = { readonly intent: string; readonly payload: JsonValue; readonly inverse: JsonValue };

/** A table as the editor store records it. */
const TRAIL_TABLE: TrailPiece = {
  id: "local-1", assetDefinitionId: "round-table-6ft", positionX: 1, positionY: 0, positionZ: 2, rotationX: 0, rotationY: 0, rotationZ: 0,
  scale: 1, sortOrder: 0, clothed: false, clothStyle: null, tableSetting: null, chairStyle: null, centerpiece: null, groupId: null, label: "Table 5",
};

/** The piece deleted, the deletion undone and redone, then the layout restored to change 2. */
function deleteUndoRedoRestore(piece: TrailPiece): readonly TrailAction[] {
  const label = "Delete 6ft Round Table";
  const unselected = { selectionBefore: [], selectionAfter: [] };
  const restore = { label: "Restore to change 2", targetOrdinal: 2 };
  return [
    {
      intent: "object.remove",
      payload: { label, added: [], removed: [{ object: piece, index: 0 }], updated: [], ...unselected },
      inverse: { label, added: [{ object: piece, index: 0 }], removed: [], updated: [], ...unselected },
    },
    { intent: "history.undo", payload: { label }, inverse: { intent: "history.redo", label } },
    { intent: "history.redo", payload: { label }, inverse: { intent: "history.undo", label } },
    {
      intent: "layout.restore",
      payload: { ...restore, added: [{ object: piece, index: 0 }], removed: [], updated: [] },
      inverse: { ...restore, added: [], removed: [{ object: piece, index: 0 }], updated: [] },
    },
  ];
}

const UNREDACTED_PIECE_TRAIL = deleteUndoRedoRestore({ ...TRAIL_TABLE, notes: "Table 5: nut allergy" });
const REDACTED_PIECE_TRAIL = deleteUndoRedoRestore({ ...TRAIL_TABLE, notesRedacted: true });

function withoutNoteFields(objects: readonly ReplayObject[]): readonly Record<string, unknown>[] {
  return objects.map(({ notes: _notes, notesRedacted: _mark, ...rest }) => rest);
}

describe("the redactor's own output for a deleted, undone, redone and restored piece", () => {
  it("is the trail the API's redactor writes, and replays as the unredacted trail does", () => {
    expect(trailChecksum({ unredacted: UNREDACTED_PIECE_TRAIL, redacted: REDACTED_PIECE_TRAIL })).toBe(REDACTED_TRAIL_SHA256);
    const plain = UNREDACTED_PIECE_TRAIL.map((action, index) => entry(index + 1, action));
    const redacted = REDACTED_PIECE_TRAIL.map((action, index) => entry(index + 1, action));
    for (const item of redacted) {
      expect(AuditEntrySchema.safeParse(item).success, String(item.ordinal)).toBe(true);
    }

    // The live room after the pass: the piece stands, its note empty.
    const live: readonly ReplayObject[] = [{ ...TRAIL_TABLE, notes: "" }];
    const plainAnchor = deriveBaseFromLive(live, plain);
    const anchor = deriveBaseFromLive(live, redacted);
    expect(anchor).toEqual({ base: [{ ...TRAIL_TABLE, notesRedacted: true }], exact: true });
    expect(withoutNoteFields(anchor.base)).toEqual(withoutNoteFields(plainAnchor.base));

    // The restore is the time machine's own: planned from the unredacted replay.
    const planned = planRestore(documentAtOrdinal(plain, 3, plainAnchor.base).objects, documentAtOrdinal(plain, 2, plainAnchor.base).objects, CTX, { targetOrdinal: 2 });
    expect({ payload: planned?.payload, inverse: planned?.inverse })
      .toEqual({ payload: UNREDACTED_PIECE_TRAIL[3]?.payload, inverse: UNREDACTED_PIECE_TRAIL[3]?.inverse });

    // Every point: no issues, and the same room as the unredacted trail gives.
    for (const ordinal of [0, 1, 2, 3, 4]) {
      const at = documentAtOrdinal(redacted, ordinal, anchor.base);
      const plainAt = documentAtOrdinal(plain, ordinal, plainAnchor.base);
      expect(at.issues, `ordinal ${String(ordinal)}`).toEqual([]);
      expect(withoutNoteFields(at.objects), `ordinal ${String(ordinal)}`).toEqual(withoutNoteFields(plainAt.objects));
    }
    expect(documentAtOrdinal(redacted, 4, anchor.base).objects).toEqual([{ ...TRAIL_TABLE, notesRedacted: true }]);
    const replay = replayActions(redacted, anchor.base);
    expect({ applied: replay.applied, undone: replay.undone, redone: replay.redone, issues: replay.issues })
      .toEqual({ applied: 2, undone: 1, redone: 1, issues: [] });
  });
});
