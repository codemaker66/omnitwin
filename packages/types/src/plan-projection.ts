import type { PlanDocumentV1, StoredPlanDocumentV1, StoredPlanPiece } from "./plan-document.js";
import type { PlanRow } from "./plan-rows.js";

// ---------------------------------------------------------------------------
// The projection (T-926): the rows a stored plan document is written as, so
// the older planner and every service that reads rows see the same room.
//
// Skeleton. Every function here, and the set of dining tables, throws
// "not built" until its own commit builds it.
// ---------------------------------------------------------------------------

function notBuilt(name: string, ..._given: readonly unknown[]): never {
  throw new Error(`${name}: not built`);
}

/** A set whose every read throws "not built": no made-up membership. */
function notBuiltSet(name: string): ReadonlySet<string> {
  const fail = (): never => notBuilt(name);
  return {
    get size(): number { return fail(); },
    has: fail,
    forEach: fail,
    entries: fail,
    keys: fail,
    values: fail,
    [Symbol.iterator]: fail,
  };
}

export interface ProjectedPlanRow {
  readonly id: string; readonly assetDefinitionId: string;
  readonly positionX: number; readonly positionY: number; readonly positionZ: number;
  readonly rotationX: number; readonly rotationY: number; readonly rotationZ: number;
  readonly scale: number; readonly sortOrder: number;
  /** The piece's carried keys with the keys of contract 1.3 and 1.4 over them. Never `notes`: the writer adds the note. */
  readonly metadata: Readonly<Record<string, unknown>> | null;
}
export function projectPlanDocument(stored: StoredPlanDocumentV1): readonly ProjectedPlanRow[] {
  return notBuilt("projectPlanDocument", stored);
}
export const DINING_TABLE_ASSET_IDS: ReadonlySet<string> = notBuiltSet("DINING_TABLE_ASSET_IDS");
export interface TableLabel { readonly number: number | null; readonly written: string | null; readonly own: boolean }
/** Contract 1.9, one function for the projection and, later, the facts: for every top-level piece, the number Studio gives it (dining tables only), the label its row wears, and whether that label is a person's own words. */
export function tableLabel(pieces: readonly Pick<StoredPlanPiece, "id" | "assetDefinitionId" | "label">[]): ReadonlyMap<string, TableLabel> {
  return notBuilt("tableLabel", pieces);
}
/** The number the older planner wrote on each dining table, and whether Studio's numbers by piece order would equal them. These two may move into the plan read, with another shape. */
export function olderTableNumbers(document: PlanDocumentV1): readonly { readonly id: string; readonly number: number }[] {
  return notBuilt("olderTableNumbers", document);
}
export function tableNumbering(document: PlanDocumentV1): "agrees" | "differs" | "none" {
  return notBuilt("tableNumbering", document);
}
/** The row as its columns keep it: positions numeric(8,3), turns numeric(8,5), scale numeric(5,3) (db/schema.ts:749-755). */
export function rowAsStored(row: ProjectedPlanRow): ProjectedPlanRow {
  return notBuilt("rowAsStored", row);
}
/** Never a value. */
export interface ProjectionDifference { readonly id: string; readonly field: string }
/** What the verifier of I1 compares: stored rows, without notes and write tokens, against the projection after rowAsStored. */
export function projectionDifferences(rows: readonly PlanRow[], stored: StoredPlanDocumentV1): readonly ProjectionDifference[] {
  return notBuilt("projectionDifferences", rows, stored);
}
/** Contract 1.9, "added, removed or moved": the set of top-level ids differs, or a top-level piece's place or yaw differs as stored. Stack members and dressing do not count. */
export function layoutMoved(before: readonly ProjectedPlanRow[], after: readonly ProjectedPlanRow[]): boolean {
  return notBuilt("layoutMoved", before, after);
}
