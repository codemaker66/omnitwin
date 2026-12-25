export * from "./ports/index.js";
export * from "./ports/studio-surface.js";
export { recordNamed, RECORD_NAMES, type RecordName } from "./core/records/names.js";
export { BRIDGE_KEYS, deviceKey, NOBODY, scopeOf, type Scope } from "./core/records/scope.js";
export type * from "./core/records/types.js";
export { createBridge, type Bridge } from "./core/protocol/bridge.js";
export { TIMING } from "./core/protocol/timing.js";
