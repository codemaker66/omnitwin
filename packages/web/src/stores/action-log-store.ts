import { create } from "zustand";
import type { Action } from "@omnitwin/types";
import { appendWithOverflow } from "../lib/action-log-overflow.js";

// G4 Slice 1: the in-session action log — the append-only record beside the
// bounded undo timeline. Config-scoped: switching configurations starts a
// fresh log (a boundary, not an eviction; slice 3 flushes to the server at
// this boundary). Overflow folds the oldest entries into one explicit
// `log.summarized` action via appendWithOverflow — never a silent drop.

export const MAX_ACTION_LOG_ENTRIES = 5000;
export const ACTION_LOG_FOLD_COUNT = 1000;

/** Why the flusher set an entry aside instead of sending it. */
export type ActionSetAsideReason =
  /** The API's own schema refuses it, so no retry could ever land it. */
  | "refused"
  /** It is larger than one request can carry, even alone. */
  | "too-large";

export interface SetAsideAction {
  readonly action: Action;
  readonly reason: ActionSetAsideReason;
}

interface ActionLogState {
  readonly configId: string | null;
  readonly entries: readonly Action[];
  /** How many entries (from the head) are settled: confirmed persisted by
   *  the API, or set aside below — the flusher's cursor. Config boundaries
   *  zero it. */
  readonly sentCount: number;
  /** Entries the API will never take, kept here for this layout's session
   *  rather than retried for ever: retrying one held back every entry after
   *  it. Never counted as recorded. Config boundaries clear it. */
  readonly setAside: readonly SetAsideAction[];
}

interface ActionLogActions {
  /** Open (or keep) the log for a configuration. Idempotent per config. */
  readonly beginLog: (configId: string) => void;
  readonly append: (action: Action) => void;
  /** Advance the persisted cursor by index. Monotone. Synchronous callers
   *  only — across an await the index frame can go stale (folds renumber);
   *  async acks must use markSentThrough. */
  readonly markSent: (count: number) => void;
  /** Advance the cursor through the entry with this action id, resolved
   *  against the CURRENT array — the only fold-safe ack for async flows. */
  readonly markSentThrough: (actionId: string) => void;
  /** Keep an entry the API will never take in `setAside` and move the
   *  cursor past it, resolved by id as markSentThrough is. */
  readonly setAsideAction: (action: Action, reason: ActionSetAsideReason) => void;
  readonly reset: () => void;
}

const INITIAL_STATE: ActionLogState = { configId: null, entries: [], sentCount: 0, setAside: [] };

export const useActionLogStore = create<ActionLogState & ActionLogActions>()((set, get) => ({
  ...INITIAL_STATE,

  beginLog: (configId) => {
    if (get().configId === configId) return;
    set({ configId, entries: [], sentCount: 0, setAside: [] });
  },

  append: (action) => {
    set((state) => {
      const entries = appendWithOverflow(state.entries, action, {
        maxEntries: MAX_ACTION_LOG_ENTRIES,
        foldCount: ACTION_LOG_FOLD_COUNT,
        makeId: () => crypto.randomUUID(),
        now: () => new Date().toISOString(),
      });
      // Overflow folding collapses the oldest N entries into one summary,
      // shifting every index the sent cursor points through. `collapsed` is
      // how many positions vanished; a cursor inside the folded span drops
      // to 0 so the summary (which now absorbs unsent material) ships too.
      const collapsed = state.entries.length + 1 - entries.length;
      const sentCount = collapsed <= 0
        ? state.sentCount
        : state.sentCount > collapsed
          ? state.sentCount - collapsed
          : 0;
      return { entries, sentCount };
    });
  },

  markSent: (count) => {
    set((state) => ({ sentCount: Math.max(state.sentCount, count) }));
  },

  markSentThrough: (actionId) => {
    // The async-safe ack: an in-flight flush's index frame goes stale the
    // moment a fold renumbers the log, so acks resolve the id AGAINST THE
    // CURRENT array. A vanished id (absorbed by a fold) no-ops — the
    // append-time adjustment already placed the cursor correctly.
    set((state) => {
      const index = state.entries.findIndex((entry) => entry.id === actionId);
      if (index < 0) return state;
      return { sentCount: Math.max(state.sentCount, index + 1) };
    });
  },

  setAsideAction: (action, reason) => {
    set((state) => {
      // Kept even when a fold has absorbed its place in the log since; kept
      // once when a fold sends the cursor back over it.
      const index = state.entries.findIndex((entry) => entry.id === action.id);
      const kept = state.setAside.some((entry) => entry.action.id === action.id);
      return {
        setAside: kept ? state.setAside : [...state.setAside, { action, reason }],
        sentCount: index < 0 ? state.sentCount : Math.max(state.sentCount, index + 1),
      };
    });
  },

  reset: () => { set(INITIAL_STATE); },
}));
