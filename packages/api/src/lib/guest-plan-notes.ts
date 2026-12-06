import { eq } from "drizzle-orm";
import type { Database } from "../db/client.js";
import { placedObjects } from "../db/schema.js";
import type { PlacedObjectBatchItem } from "./placed-object-batch.js";

// ---------------------------------------------------------------------------
// A guest plan's notes, against a save that has not shown it read them
// (final review, TENANCY-3; T-759).
//
// A guest plan is a configuration with `is_public_preview` set. Its pieces'
// notes go to the browser that made it, through the public routes, and to
// venue staff, through the signed-in routes (routes/public-configs.ts says who
// reads what). A copy read without them is sent back without them, so a save
// of it would clear every note. A guest plan's notes are therefore taken as
// sent only from a write that says the document was read with them. Every
// other write of a guest plan's pieces holds to the notes the plan holds, and
// is refused in the same words wherever it would lose one: the public and
// signed-in batches and the single-piece change are settled here, note by
// note; the single-piece removal and the planner socket's removals refuse to
// take a piece that holds a note. The socket's updates cannot touch a note:
// they never carry one, and keep the stored note.
// ---------------------------------------------------------------------------

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The note a piece holds, if it holds one. */
export function noteOf(metadata: unknown): string | null {
  const note = isRecord(metadata) ? metadata["notes"] : undefined;
  return typeof note === "string" && note.length > 0 ? note : null;
}

/** One piece of a save, with the note it names as the one its note replaces (the public save's `replacesNote`). */
export interface IncomingPiece extends PlacedObjectBatchItem {
  readonly replacesNote?: string | undefined;
}

export interface SettledNotes {
  /** The batch to store. */
  readonly pieces: readonly PlacedObjectBatchItem[];
  /** The pieces whose note this save would have changed without having read it. */
  readonly refused: readonly string[];
  /** The stored pieces holding a note that this save leaves out, and so would remove. */
  readonly omitted: readonly string[];
}

/**
 * One piece's details as a save that has not shown it read the plan's notes
 * may store them, against the note the piece holds (`storedNote`):
 *
 *   - sent without a note, the piece keeps the note it holds. That cannot mean
 *     "clear": it would erase every note the first time a chair was moved;
 *   - a note lands on a piece that holds none, and a piece sent with the note
 *     it already holds is unchanged;
 *   - a piece that names the note it replaces (`replacesNote`), and names it
 *     rightly, has shown its sender knows that note, so its note is taken as
 *     sent: changed or cleared. This is how a browser goes on writing,
 *     corrects or removes a note it wrote itself, which the planner's
 *     autosave often stores half-typed (only the public save names notes);
 *   - any other note on a piece that holds a different one is refused (null).
 *     Storing the old note and answering 200 threw the sender's words away unseen.
 */
export function settledMetadata(
  storedNote: string | null,
  sent: Record<string, unknown> | null | undefined,
  replacesNote: string | undefined,
): { readonly metadata: Record<string, unknown> | null | undefined } | null {
  if (storedNote === null) return { metadata: sent };
  const sentNote = noteOf(sent);
  if (sentNote === storedNote || replacesNote === storedNote) return { metadata: sent };
  if (sentNote === null && replacesNote === undefined) return { metadata: { ...(sent ?? {}), notes: storedNote } };
  return null;
}

/**
 * The notes of a whole-layout save that has not shown it read the plan's
 * notes, settled against the notes the plan holds: each piece as
 * settledMetadata settles it, and a stored piece that holds a note and is not
 * in the save at all refuses the whole save too, because the batch removes
 * every piece it leaves out, and the note with it.
 *
 * Must run inside the save's transaction, after the revision is advanced, so
 * the notes read are the ones this save replaces: every route that writes a
 * plan's notes holds the plan's row first, so no note can be written between
 * this read and the batch. The retention pass (services/piece-note-retention.ts),
 * which takes the layout FOR KEY SHARE, which a revision advance does not wait
 * on, may still remove one in between, and the batch would then write it back.
 * The signed-in batch closes that by holding the layout FOR UPDATE before it
 * reads (routes/placed-objects.ts). The public save does not: there a later
 * pass removes the note again.
 */
export async function settledNotes(
  tx: Transaction,
  configId: string,
  incoming: readonly IncomingPiece[],
): Promise<SettledNotes> {
  const stored = await tx.select({ id: placedObjects.id, metadata: placedObjects.metadata })
    .from(placedObjects)
    .where(eq(placedObjects.configurationId, configId));
  const held = new Map<string, string>();
  for (const row of stored) {
    const note = noteOf(row.metadata);
    if (note !== null) held.set(row.id, note);
  }
  const refused: string[] = [];
  const pieces = incoming.map((piece): PlacedObjectBatchItem => {
    if (piece.id === undefined) return piece;
    const settled = settledMetadata(held.get(piece.id) ?? null, piece.metadata, piece.replacesNote);
    if (settled === null) {
      refused.push(piece.id);
      return piece;
    }
    return settled.metadata === piece.metadata ? piece : { ...piece, metadata: settled.metadata };
  });
  const sent = new Set(incoming.flatMap((piece) => (piece.id === undefined ? [] : [piece.id])));
  const omitted = [...held.keys()].filter((id) => !sent.has(id));
  return { pieces, refused, omitted };
}

/**
 * The refusal of a save that would change a note its sender was not shown.
 * Nothing of the save is stored. The planner shows `error` as it stands, a
 * page loaded before it knew this code included. It does not advise a
 * reload: the planner restores its kept work, and the same refusal, on one.
 *
 * It does not say which piece. A refusal costs its sender nothing and leaves
 * no trace, so naming the pieces would let one save try a guess at every held
 * note at once and read off which were right. As it is, a guess is one save,
 * within the route's limit, and a right one is written to the plan.
 */
export const NOTE_HELD_REFUSAL = {
  error: "A note on this plan cannot be changed from here, and this save tried to change it. Clear the note you wrote on that piece.",
  code: "NOTE_HELD",
} as const;

/**
 * The refusal of a save, not taken as the whole truth, that leaves out a
 * stored piece holding a note: the batch would remove the piece and the note
 * its sender was never shown. Nothing of the save is stored.
 *
 * Its own code, never NOTE_HELD: the planner answers NOTE_HELD by forgetting
 * its own words over held notes and sending again, which cannot put a piece
 * back. Its advice to reload rests on the planner putting back, from the plan
 * as read, any held piece its kept work lacks (the web half; release lead's
 * ruling R-B). It names no piece and discloses nothing new: every read
 * without the notes already marks which pieces hold one (`noteHeld`).
 */
export const HELD_PIECE_OMITTED_REFUSAL = {
  error: "Nothing was saved: this save would remove a piece with a note that cannot be shown here. Reload the page to put it back.",
  code: "HELD_PIECE_OMITTED",
} as const;
