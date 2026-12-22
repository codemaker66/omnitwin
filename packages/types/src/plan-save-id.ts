import type { PlanWithheldSection } from "./plan-envelope.js";

// ---------------------------------------------------------------------------
// The save id (T-926): one id for one attempt to save, worked out the same way
// in a browser and on the server, so a save sent twice is known as one.
//
// Skeleton. Every function here throws "not built" until its own commit
// builds it; the namespace holds its final value.
// ---------------------------------------------------------------------------

function notBuilt(name: string, ..._given: readonly unknown[]): never {
  throw new Error(`${name}: not built`);
}

/** Made once from the catalogue's namespace 43033bd6-17fd-599e-b305-0bd60dec57f0 and the name "plan-save-id.v1", then written here as a literal. A test makes it again. */
export const PLAN_SAVE_ID_NAMESPACE: string = "133e2dbe-73c4-574c-a0f0-acb36d6d58a4";
export interface PlanSaveIdInput { readonly planId: string; readonly expectedRevision: number; readonly digest: string; readonly withheld: readonly PlanWithheldSection[] }
/** A name-based (version 5) id of the house canonical JSON of { digest, plan, revision, withheld }, withheld sorted and each name once. Pure and synchronous, in a browser and on the server. */
export function planSaveId(input: PlanSaveIdInput): string {
  return notBuilt("planSaveId", input);
}
/** "worked-out" for a version 5 id, "random" for version 4, null for anything else. */
export function planSaveIdKind(id: string): "worked-out" | "random" | null {
  return notBuilt("planSaveIdKind", id);
}
/** The rule behind 400 DIGEST_MISMATCH for the id: a worked-out id equals planSaveId(input); a random id stands only when the copy was read without notes and the document carries one. */
export function planSaveIdStands(id: string, input: PlanSaveIdInput, documentCarriesNote: boolean): boolean {
  return notBuilt("planSaveIdStands", id, input, documentCarriesNote);
}
