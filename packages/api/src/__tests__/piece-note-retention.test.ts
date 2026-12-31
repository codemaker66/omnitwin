import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  loggedDeltaWithoutPieceNotes,
  messageWithoutNotes,
  metadataWithoutNote,
  revisionWithoutPieceNotes,
  setupDetailWithoutNotes,
  sheetWithoutPieceNotes,
} from "../services/piece-note-retention.js";
import {
  DEEPEST_LEVELS,
  marks,
  marksAfterRemoval,
  noteBelow,
  notesHeld,
  recordedDeleteUndoRedoRestore,
  recordedObjectActions,
  table,
  withoutWhatTheRemovalTakes,
} from "./helpers/planner-object-actions.js";

// ---------------------------------------------------------------------------
// A planner's note on one piece leaves every copy on the layout's retention
// date (card task_1cbeb4c5); labels stay. The database half is in
// dietary-retention-postgres.test.ts.
// ---------------------------------------------------------------------------

const NOTE = "Table 5, seat 4: peanut";
const RECORDED = recordedObjectActions(NOTE);
const DELETED = RECORDED.deleted;

/** The trail the web's time-machine case replays, and its checksum. */
const TRAIL_NOTE = "Table 5: nut allergy";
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

describe("piece note redaction", () => {
  it("drops a piece's note and keeps its label and everything else", () => {
    const metadata = { notes: NOTE, displayLabel: "Table 5", groupId: "g1" };
    expect(metadataWithoutNote(metadata)).toEqual({ displayLabel: "Table 5", groupId: "g1" });
    expect(metadata.notes).toBe(NOTE);
    for (const none of [{ displayLabel: "Table 5" }, { notes: "" }, { notes: null }, null, "text"]) {
      expect(metadataWithoutNote(none)).toBeNull();
    }
  });

  it("takes a gangway's notes out of the message that quoted them, and nothing else of it", () => {
    const message = "Nearly there.\nBetween the door wall and Table 4's chairs (0.90 m): No trolley here\nNo hurry: Friday will do.";
    expect(messageWithoutNotes(message, ["No trolley here"])).toBe("Nearly there.\nBetween the door wall and Table 4's chairs (0.90 m)\nNo hurry: Friday will do.");
    // A short note is not looked for inside other words, and one that begins as another does goes whole.
    expect(messageWithoutNotes("The middle (0.90 m): No\nNotice the stage.", ["No"])).toBe("The middle (0.90 m)\nNotice the stage.");
    expect(messageWithoutNotes("The middle (0.90 m): No trolley here", ["No trolley", "No trolley here"])).toBe("The middle (0.90 m)");
    expect(messageWithoutNotes("No trolley here", ["No trolley here"])).toBeNull();
    // Nothing of a note in it: the same words, so that nothing is written.
    for (const same of [message, null]) expect(messageWithoutNotes(same, ["Bring them in", ""])).toBe(same);
  });

  it("clears the save history's pieces, and says when there was nothing to clear", () => {
    const payload = { revision: 3, objects: [
      { id: "a", metadata: { notes: NOTE, displayLabel: "Table 5" } },
      { id: "b", metadata: null },
    ] };
    expect(revisionWithoutPieceNotes(payload)).toEqual({ revision: 3, objects: [
      { id: "a", metadata: { displayLabel: "Table 5" } },
      { id: "b", metadata: null },
    ] });
    expect(revisionWithoutPieceNotes({ objects: [{ id: "b", metadata: { displayLabel: "Table 5" } }] })).toBeNull();
    expect(revisionWithoutPieceNotes({ objects: "x" })).toBeNull();
  });

  it("takes the note off an issued sheet's plan and setup rows, keeping the plan's labels", () => {
    const payload = {
      config: { id: "c" },
      floorPlan: { coordinateSpace: "real_m_v1", objects: [
        { objectId: "a", label: "Table 5", note: NOTE },
        { objectId: "b", label: "Table 6" },
      ] },
      phases: [{ phase: "setup", zones: [{ zone: "main", rows: [
        { key: "round", qty: 2, notes: `${NOTE} · Table 6: VIP`, dressing: [{ part: "linen", words: "White linen", tables: 2 }] },
        { key: "chair", qty: 20, notes: "" },
      ] }] }],
    };
    expect(sheetWithoutPieceNotes(payload)).toEqual({
      config: { id: "c" },
      floorPlan: { coordinateSpace: "real_m_v1", objects: [
        { objectId: "a", label: "Table 5" },
        { objectId: "b", label: "Table 6" },
      ] },
      phases: [{ phase: "setup", zones: [{ zone: "main", rows: [
        { key: "round", qty: 2, notes: "", dressing: [{ part: "linen", words: "White linen", tables: 2 }] },
        { key: "chair", qty: 20, notes: "" },
      ] }] }],
    });
    expect(sheetWithoutPieceNotes({ floorPlan: null, phases: [] })).toBeNull();
  });

  it("marks each logged piece that lost its note, in added, removed and both sides of an update", () => {
    // Flat entries: the planner never records them (see the cases below), but
    // the log's write route takes any JSON, so a row may hold them.
    const payload = {
      label: "Edit note",
      added: [{ id: "a", notes: NOTE }],
      removed: [{ id: "b", notes: null }],
      updated: [{ id: "c", before: { notes: "" }, after: { notes: NOTE } }, { id: "d", after: { x: 1 } }],
    };
    expect(loggedDeltaWithoutPieceNotes(payload)).toEqual({
      label: "Edit note",
      added: [{ id: "a", notesRedacted: true }],
      removed: [{ id: "b", notes: null }],
      updated: [{ id: "c", before: { notes: "" }, after: { notesRedacted: true } }, { id: "d", after: { x: 1 } }],
    });
    expect(loggedDeltaWithoutPieceNotes({ label: "Move", updated: [{ id: "d", before: { x: 0 }, after: { x: 1 } }] })).toBeNull();
    expect(loggedDeltaWithoutPieceNotes(null)).toBeNull();
  });

  it("takes the note off a piece the planner deleted or placed, which it records whole as { object, index }", () => {
    expect(loggedDeltaWithoutPieceNotes(DELETED.payload)).toEqual({
      ...DELETED.payload,
      removed: [{ object: table("local-1", { label: "Table 5", notesRedacted: true }), index: 0 }],
    });
    expect(loggedDeltaWithoutPieceNotes(DELETED.inverse)).toEqual({
      ...DELETED.inverse,
      added: [{ object: table("local-1", { label: "Table 5", notesRedacted: true }), index: 0 }],
    });
  });

  it("leaves no note in any kind of object action the planner records, and changes nothing else", () => {
    for (const [kind, action] of Object.entries(RECORDED)) {
      for (const side of [action.payload, action.inverse]) {
        const redacted = loggedDeltaWithoutPieceNotes(side);
        expect(redacted, kind).not.toBeNull();
        expect(notesHeld(redacted), kind).toBe(0);
        expect(JSON.stringify(redacted), kind).not.toContain(NOTE);
        expect(marks(redacted), kind).toBe(marksAfterRemoval(side));
        expect(withoutWhatTheRemovalTakes(redacted), kind).toEqual(withoutWhatTheRemovalTakes(side));
      }
    }
    // A note held deeper than the planner puts it, or by a record in a list, goes too.
    const nested = { label: "x", added: [{ object: { id: "a", extra: [{ notes: NOTE }] }, index: 0 }] };
    expect(loggedDeltaWithoutPieceNotes(nested)).toEqual({ label: "x", added: [{ object: { id: "a", extra: [{ notesRedacted: true }] }, index: 0 }] });
    expect(loggedDeltaWithoutPieceNotes([{ notes: NOTE }])).toEqual([{ notesRedacted: true }]);
    expect(loggedDeltaWithoutPieceNotes({ notes: NOTE, chairs: [{ notes: NOTE }] })).toEqual({ chairs: [{ notesRedacted: true }], notesRedacted: true });
  });

  it("takes a note as deep as the log's write route takes one, through records and through lists", () => {
    for (const through of ["records", "lists"] as const) {
      const deep = noteBelow(NOTE, DEEPEST_LEVELS, through);
      const redacted = loggedDeltaWithoutPieceNotes(deep);
      expect(JSON.stringify(redacted), through).not.toContain(NOTE);
      expect(marks(redacted), through).toBe(1);
      expect(withoutWhatTheRemovalTakes(redacted), through).toEqual(withoutWhatTheRemovalTakes(deep));
    }
  });

  it("keeps an earlier pass's marks and still takes a note beside or below a marked record", () => {
    // The first night meets rows the old pass half did: an edit it marked,
    // beside a removed piece whose note it could not reach.
    const halfDone = {
      label: "Rearrange items",
      added: [],
      removed: [{ object: table("local-7", { notes: NOTE, label: "Table 7" }), index: 0 }],
      updated: [{ id: "local-8", before: { notesRedacted: true }, after: { notesRedacted: true } }],
    };
    expect(loggedDeltaWithoutPieceNotes(halfDone)).toEqual({
      ...halfDone,
      removed: [{ object: table("local-7", { label: "Table 7", notesRedacted: true }), index: 0 }],
    });
    const markedAbove = { notesRedacted: true, object: { id: "local-9", notes: NOTE } };
    expect(loggedDeltaWithoutPieceNotes(markedAbove)).toEqual({ notesRedacted: true, object: { id: "local-9", notesRedacted: true } });
    // A mark member that is not true is not a pass's mark: it stays exactly as sent.
    const otherMark = { notesRedacted: "as sent", object: { id: "local-10", notes: NOTE } };
    expect(loggedDeltaWithoutPieceNotes(otherMark)).toEqual({ notesRedacted: "as sent", object: { id: "local-10", notesRedacted: true } });
    // Already done: nothing to take.
    expect(loggedDeltaWithoutPieceNotes({ ...halfDone, removed: [] })).toBeNull();
  });

  it("counts, in the test's own oracle, one mark for a record whose note and mark members both go", () => {
    // A client can send a mark member that holds a note of its own; the
    // removal takes that member whole with the note beside it.
    const value = { id: "a", notes: NOTE, notesRedacted: { notes: NOTE } };
    expect(loggedDeltaWithoutPieceNotes(value)).toEqual({ id: "a", notesRedacted: true });
    expect(notesHeld(value)).toBe(1);
    expect(marksAfterRemoval(value)).toBe(1);
  });

  it("redacts a deleted, undone, redone and restored noted piece into the trail the web's time machine replays", () => {
    const unredacted = recordedDeleteUndoRedoRestore(TRAIL_NOTE);
    const redacted = unredacted.map((action) => ({
      ...action,
      payload: loggedDeltaWithoutPieceNotes(action.payload) ?? action.payload,
      inverse: loggedDeltaWithoutPieceNotes(action.inverse) ?? action.inverse,
    }));
    expect(JSON.stringify(redacted)).not.toContain(TRAIL_NOTE);
    expect(redacted[0]?.payload).toMatchObject({ removed: [{ object: { id: "local-1", label: "Table 5", notesRedacted: true }, index: 0 }] });
    expect(redacted[3]?.inverse).toMatchObject({ removed: [{ object: { id: "local-1", label: "Table 5", notesRedacted: true }, index: 0 }] });
    // The tie to the web: one checksum of both trails, which the web case
    // asserts of its own copies and declares under the same name.
    expect(trailChecksum({ unredacted, redacted })).toBe(REDACTED_TRAIL_SHA256);
    const webCase = readFileSync(new URL("../../../web/src/lib/__tests__/time-machine.test.ts", import.meta.url), "utf8");
    expect(webCase).toContain(`const REDACTED_TRAIL_SHA256 = "${REDACTED_TRAIL_SHA256}";`);
  });

  it("cuts a setup task's detail at the notes it ends with", () => {
    expect(setupDetailWithoutNotes(`Place in Main during Setup. Notes: ${NOTE}`)).toBe("Place in Main during Setup.");
    expect(setupDetailWithoutNotes("Place in Main during Setup.")).toBeNull();
  });
});
