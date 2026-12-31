import { DINING_TABLE_ASSET_IDS, olderTableNumbers } from "@omnitwin/types/plan-projection";
import type { PlanDocumentV1 } from "@omnitwin/types";
import type { OlderTableNumber, TableSign } from "../../ports/studio-surface.js";
import type { PlanAbout } from "../records/types.js";
import type { BridgeState } from "./state.js";

// ---------------------------------------------------------------------------
// What the older planner wrote on the signs of a plan's dining tables, beside
// what Studio's own signs say (contract 1.8). The bridge can only count tables
// in the document's order; Studio may see a top table among them, and then
// every number after it is another one. So Studio says what its signs say.
// ---------------------------------------------------------------------------

/** One for every dining table, in the document's order. The older words stay with a plan that Studio has saved: the paper they are on may still be in use. */
export function olderSigns(document: PlanDocumentV1): readonly OlderTableNumber[] {
  const numbers = new Map(olderTableNumbers(document).map(({ id, number }) => [id, number]));
  return document.room.pieces.filter(({ assetDefinitionId }) => DINING_TABLE_ASSET_IDS.has(assetDefinitionId)).map(({ id, label }, index) => {
    const number = numbers.get(id) ?? null;
    return { id, place: index + 1, number, from: number !== null ? "sign" : (label ?? "").trim() === "" ? "unknown" : "words" };
  });
}

/** What Studio has said of the room that stands here, or null. */
export const signsHere = ({ signs, copy }: Pick<BridgeState, "signs" | "copy">): readonly TableSign[] | null =>
  (signs !== null && signs.of !== null && signs.of === copy?.digest ? signs.said : null);

/**
 * Whether saving this version of an older plan as it stands would give a table that wore a number another one, or none:
 * as the bridge counts them, or as Studio's own signs say, where it has said so. A plan that Studio has saved wears its signs.
 */
export function wouldChange({ format, tableNumbering, olderTableNumbers: older }: PlanAbout, signs: readonly TableSign[] | null): boolean {
  if (format !== 1) return false;
  if (tableNumbering === "differs" || signs === null) return tableNumbering === "differs";
  const now = new Map(signs.map(({ id, sign }) => [id, sign]));
  return older.some(({ id, number }) => number !== null && now.get(id) !== `Table ${String(number)}`);
}
