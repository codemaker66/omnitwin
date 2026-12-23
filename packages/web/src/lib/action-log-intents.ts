// ---------------------------------------------------------------------------
// action-log-intents — every kind of action the planner writes to the action
// log, in one list.
//
// The API takes any namespaced intent (ActionSchema in @omnitwin/types); this
// list is the planner's side of that contract. Builders name their kind from
// it, so a new kind cannot be emitted until it is listed here, and the
// contract test (src/__tests__/action-log-contract.test.tsx) builds one of
// every listed kind with the planner's own builders, at a realistic size, and
// parses each batch with the API's own batch schema.
// ---------------------------------------------------------------------------

/** Sealed undo-timeline gestures and the undo/redo records (lib/action-log.ts). */
export const HISTORY_ACTION_INTENTS = [
  "object.place",
  "object.remove",
  "object.update",
  "object.batch",
  "history.undo",
  "history.redo",
] as const;
export type HistoryActionIntent = (typeof HISTORY_ACTION_INTENTS)[number];

/** Direct surfaces outside the undo timeline (lib/surface-actions.ts). */
export const SURFACE_ACTION_INTENTS = [
  "event.details.update",
  "lighting.rig.set-count",
  "lighting.rig.import-fixture",
  "lighting.rig.set-imported-count",
  "lighting.rig.remove-fixture",
  "lighting.rig.reset",
  "lighting.rig.clear",
  "markup.draw",
  "markup.erase",
  "markup.clear",
  "markup.restore",
] as const;

/** The one record standing for the oldest entries of a full log (lib/action-log-overflow.ts). */
export const LOG_SUMMARY_INTENT = "log.summarized";

/** A restore the time machine builds (lib/time-machine.ts planRestore). */
export const LAYOUT_RESTORE_INTENT = "layout.restore";

export const PLANNER_ACTION_INTENTS = [
  ...HISTORY_ACTION_INTENTS,
  ...SURFACE_ACTION_INTENTS,
  LOG_SUMMARY_INTENT,
  LAYOUT_RESTORE_INTENT,
] as const;
export type PlannerActionIntent = (typeof PLANNER_ACTION_INTENTS)[number];
