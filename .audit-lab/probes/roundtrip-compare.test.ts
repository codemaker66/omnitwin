import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { PlacedObject } from "../../api/configurations.js";
import { placedObjectToEditor, type EditorObject } from "../../stores/editor-store.js";
import { matchSavedLayout, sameSavedPiece } from "../saved-layout-content.js";

// What PostgreSQL gave back for the batch, through each route's answer and
// read, held against what the planner sent: the comparison a lost answer is
// settled by must take every stored piece for the piece sent, whatever the
// rounding did to it, and no piece for another a stored unit away.

const out = process.env["LAB_OUT"] ?? ".";
const sent = JSON.parse(readFileSync(`${out}/notes/roundtrip-sent.json`, "utf8")) as { readonly pieces: readonly EditorObject[] };
const stored = JSON.parse(readFileSync(`${out}/notes/roundtrip-stored.json`, "utf8")) as Record<"signedIn" | "guest", Record<"answer" | "read", readonly PlacedObject[]>>;
const isLocalId = (id: string): boolean => id.startsWith("local-");

/** The stored rows in the order the pieces were sent (each was sent with its index as its sort order). */
function inSentOrder(rows: readonly PlacedObject[]): EditorObject[] {
  return [...rows].sort((a, b) => a.sortOrder - b.sortOrder).map(placedObjectToEditor);
}

const NUDGES: readonly (readonly [string, (piece: EditorObject) => EditorObject])[] = [
  ["a millimetre and a tenth across", (piece) => ({ ...piece, positionX: piece.positionX + 0.0011 })],
  ["a millimetre and a tenth up", (piece) => ({ ...piece, positionY: piece.positionY - 0.0011 })],
  ["a millimetre and a tenth along", (piece) => ({ ...piece, positionZ: piece.positionZ + 0.0011 })],
  ["a hundred-thousandth of a turn and a tenth", (piece) => ({ ...piece, rotationY: piece.rotationY + 0.000011 })],
  ["a thousandth of scale and a tenth", (piece) => ({ ...piece, scale: piece.scale + 0.0011 })],
  ["another note", (piece) => ({ ...piece, notes: `${piece.notes}.` })],
  ["another label", (piece) => ({ ...piece, label: `${piece.label ?? ""}x` })],
  ["another chair style", (piece) => ({ ...piece, chairStyle: piece.chairStyle === null ? "Gold" : `${piece.chairStyle}x` })],
  ["the cloth taken off or put on", (piece) => ({ ...piece, clothed: !piece.clothed, clothStyle: null })],
  ["another group", (piece) => ({ ...piece, groupId: piece.groupId === null ? "group-x" : null })],
];

describe("what PostgreSQL gives back for a batch", () => {
  for (const route of ["signedIn", "guest"] as const) {
    for (const way of ["answer", "read"] as const) {
      it(`is the piece sent, every one, by the ${route} route's ${way}`, () => {
        const rows = inSentOrder(stored[route][way]);
        expect(rows).toHaveLength(sent.pieces.length);
        const unlike = sent.pieces.flatMap((piece, index) => {
          const row = rows[index];
          return row !== undefined && sameSavedPiece(piece, row) ? [] : [{ sent: piece, stored: row }];
        });
        expect(unlike.slice(0, 3)).toEqual([]);
        expect(matchSavedLayout(sent.pieces, rows, isLocalId)?.size).toBe(sent.pieces.length);
        // The rounding was met, not missed: most pieces come back with other numbers than were sent.
        const rounded = sent.pieces.filter((piece, index) => rows[index]?.positionX !== piece.positionX).length;
        expect(rounded).toBeGreaterThan(sent.pieces.length / 2);
      });

      it(`is no piece a stored unit away, or dressed otherwise, by the ${route} route's ${way}`, () => {
        const rows = inSentOrder(stored[route][way]);
        for (const [name, nudge] of NUDGES) {
          const taken = sent.pieces.filter((piece, index) => {
            const row = rows[index];
            return row !== undefined && sameSavedPiece(nudge(piece), row);
          }).length;
          expect(taken, name).toBe(0);
        }
      });
    }
  }
});
