import type { PlanDocumentV1, StoredPlanDocumentV1 } from "./plan-document.js";

// ---------------------------------------------------------------------------
// The texts of a plan document a person writes (T-926): the list, their
// bounds, and the rewrite an erasure makes of a stored document.
//
// Skeleton. Every function here throws "not built" until its own commit
// builds it; the constants hold their final values.
// ---------------------------------------------------------------------------

function notBuilt(name: string, ..._given: readonly unknown[]): never {
  throw new Error(`${name}: not built`);
}

/** Equal to ERASED_TEXT in packages/api/src/services/people-erasure-text.ts; a test in the API holds them equal. */
export const PLAN_ERASED_WORD = "Erased" as const;
export const PLAN_LISTED_TEXT_FIELDS: readonly ["notes", "label", "chairStyle", "centerpiece"] = ["notes", "label", "chairStyle", "centerpiece"];
export type PlanListedTextField = (typeof PLAN_LISTED_TEXT_FIELDS)[number];
export interface PlanListedText { readonly id: string; readonly field: PlanListedTextField; readonly text: string }
export function planListedTexts(document: PlanDocumentV1): readonly PlanListedText[] {
  return notBuilt("planListedTexts", document);
}
export const PLAN_TEXT_BOUNDS: Readonly<Record<PlanListedTextField, number>> = { notes: 500, label: 80, chairStyle: 40, centerpiece: 80 };
export function clipListedText(field: PlanListedTextField, text: string): string {
  return notBuilt("clipListedText", field, text);
}
/** For the erasure service: every listed text of a stored document, and every text at any depth of each piece's and each stack member's `carried`, through `rewrite`. The listed texts are then clipped to their bounds; a carried text has none. The result is still a valid stored document. Without the second half a name under a carried key stays in the stored document, and the next save's projection lays it on the row again. */
export function rewriteStoredTexts(stored: StoredPlanDocumentV1, rewrite: (text: string) => string): { readonly stored: StoredPlanDocumentV1; readonly changed: boolean } {
  return notBuilt("rewriteStoredTexts", stored, rewrite);
}
