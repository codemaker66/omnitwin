import type { PlanDocumentV1, StoredPlanDocumentV1 } from "./plan-document.js";
import type { PlanRow } from "./plan-rows.js";
import type { PlanSentDocumentV1 } from "./plan-save.js";

// ---------------------------------------------------------------------------
// Held notes (T-926): which notes a reader is given, how a stored document
// travels, and what the server keeps of a document a device sent.
//
// Skeleton. Every function here throws "not built" until its own commit
// builds it.
// ---------------------------------------------------------------------------

function notBuilt(name: string, ..._given: readonly unknown[]): never {
  throw new Error(`${name}: not built`);
}

/** A stored note as a reader who is shown notes is given it. It must agree with documentFromRows for every stored value; a test over generated rows holds the two together. */
export function noteForReader(stored: unknown): { readonly notes: string } | { readonly noteHeld: true } | Record<string, never> {
  return notBuilt("noteForReader", stored);
}
/** The pieces and stack members whose note this reader is not given, by id: every stored note when notes are withheld; when they are shown, a note the schema cannot hold. The load's marks and the save's protection both come from this. */
export function planHeldIds(rows: readonly Pick<PlanRow, "id" | "metadata">[], notesShown: boolean): readonly string[] {
  return notBuilt("planHeldIds", rows, notesShown);
}
/** A stored document as it travels to a reader who is shown notes: each row's note on its piece, or the mark. */
export function travelFromStored(stored: StoredPlanDocumentV1, storedNoteOf: (id: string) => unknown): PlanDocumentV1 {
  return notBuilt("travelFromStored", stored, storedNoteOf);
}
/** What the server keeps of a document a device sent: no note, and each piece's carried keys from the plan as it stands, by id. A client supplies no carried key. */
export function storedFromSent(document: PlanSentDocumentV1, carriedOf: (id: string) => Readonly<Record<string, unknown>> | undefined): StoredPlanDocumentV1 {
  return notBuilt("storedFromSent", document, carriedOf);
}
/** contentDigest of a stored document: what travels, less every note; `carried` is not in it (contract 1.1). */
export function planStoredContentDigest(stored: StoredPlanDocumentV1): string {
  return notBuilt("planStoredContentDigest", stored);
}
