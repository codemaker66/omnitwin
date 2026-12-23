import { vi } from "vitest";
import * as configApi from "../api/configurations.js";
import type { BatchObjectInput, BatchSaveResponse, PlacedObject } from "../api/configurations.js";

// ---------------------------------------------------------------------------
// A guest plan on the server, for tests that run the planner's own save path
// (the editor store and the bridge's flush) and must know what was stored: a
// save commits when it is answered, and one can be held open while the person
// goes on working. A test file that uses it mocks api/configurations.js.
// ---------------------------------------------------------------------------

/** Every identity here is a v4 UUID, as the API's are. */
const CONFIG_ID = "11111111-1111-4111-8111-111111111111";

export interface PlanOnServer {
  revision: number;
  pieces: readonly PlacedObject[];
  /** Saves asked for, answered or not. */
  asked: number;
  /** While true, a save waits in `held` until it is let go. */
  holding: boolean;
  /** Answers each save that is waiting, oldest first. */
  readonly held: (() => void)[];
}

const decimal = (value: number): string => value.toFixed(3);

/** Where every piece stands, as the server has it: what a PDF of the plan would draw. */
export function drawnFrom(plan: PlanOnServer): string {
  return plan.pieces.map((piece) => `${piece.positionX},${piece.positionZ}`).join(" ");
}

/** Answers this file's `publicBatchSave` from a plan of its own, which it returns. */
export function servePlanSaves(): PlanOnServer {
  const plan: PlanOnServer = { revision: 1, pieces: [], asked: 0, holding: false, held: [] };
  let made = 0;
  const commit = (batch: readonly BatchObjectInput[]): BatchSaveResponse => {
    plan.revision += 1;
    plan.pieces = batch.map((piece): PlacedObject => ({
      id: piece.id ?? `99999999-0000-4000-8000-${String(made += 1).padStart(12, "0")}`,
      configurationId: CONFIG_ID,
      assetDefinitionId: piece.assetDefinitionId,
      positionX: decimal(piece.positionX), positionY: decimal(piece.positionY), positionZ: decimal(piece.positionZ),
      rotationX: decimal(piece.rotationX), rotationY: decimal(piece.rotationY), rotationZ: decimal(piece.rotationZ),
      scale: decimal(piece.scale), sortOrder: piece.sortOrder, metadata: piece.metadata ?? null,
    }));
    return { objects: [...plan.pieces], revision: plan.revision };
  };
  vi.mocked(configApi.publicBatchSave).mockImplementation((_configId, batch) => {
    plan.asked += 1;
    if (!plan.holding) return Promise.resolve(commit(batch));
    return new Promise((resolve) => { plan.held.push(() => { resolve(commit(batch)); }); });
  });
  return plan;
}
