import { create } from "zustand";
import type { Action } from "@omnitwin/types";
import { appendWithOverflow } from "../lib/action-log-overflow.js";

// G4 Slice 1: the in-session action log — the append-only record beside the
// bounded undo timeline. Config-scoped: switching configurations starts a
// fresh log (a boundary, not an eviction; slice 3 flushes to the server at
// this boundary). Overflow folds the oldest entries into one explicit
// `log.summarized` action via appendWithOverflow — never a silent drop.
// Entries the server will never take are kept apart, every layout's, for the
// whole session (`setAside`).

export const MAX_ACTION_LOG_ENTRIES = 5000;
export const ACTION_LOG_FOLD_COUNT = 1000;

/** Why the sender set an entry aside instead of recording it. */
export type ActionSetAsideReason =
  /** The server refused it, by name or when it was sent alone. */
  | "refused"
  /** It is larger than the most one request can carry, as the server states
   *  that limit, or the server refused it alone as too large. */
  | "too-large"
  /** It cannot be written as JSON at all (nested too deep to serialize). */
  | "unserializable";

export interface SetAsideAction {
  /** The layout whose log held it. */
  readonly configId: string;
  readonly action: Action;
  readonly reason: ActionSetAsideReason;
  /** UTF-8 bytes of its JSON, or null when it could not be serialized. */
  readonly bytes: number | null;
}

interface ActionLogState {
  readonly configId: string | null;
  readonly entries: readonly Action[];
  /** How many entries (from the head) are settled: confirmed persisted by
   *  the API, or set aside below — the flusher's cursor. It never passes an
   *  entry that is neither. Config boundaries zero it. */
  readonly sentCount: number;
  /** Entries the server will never take, every layout's, kept for the whole
   *  session rather than retried for ever: retrying one held back every entry
   *  after it. Never counted as recorded; a new layout does not clear them.
   *  Signing out does, here or in another tab, and so does another person
   *  signing in (forgetSetAside). */
  readonly setAside: readonly SetAsideAction[];
  /** Which log is open, by the count of logs opened in this page (0 before
   *  the first): a new one each time another layout opens, so a log replaced
   *  by a later one is told from the log still open. */
  readonly generation: number;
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
  /** Keep an entry the server will never take in `setAside`, once. In the
   *  open layout's log the cursor moves past it only when every entry before
   *  it is settled, so an earlier entry still unsent is never skipped. */
  readonly setAsideAction: (configId: string, action: Action, reason: ActionSetAsideReason, bytes: number | null) => void;
  /** Let go of every entry set aside: they hold whole actions, which can hold
   *  a person's note, and the person has gone or is signing out. */
  readonly forgetSetAside: () => void;
  readonly reset: () => void;
}

const INITIAL_STATE: ActionLogState = { configId: null, entries: [], sentCount: 0, setAside: [], generation: 0 };

/** Logs opened in this page, never counted back, a reset included: a log
 *  opened after a reset is never taken for one opened before it. */
let logsOpened = 0;

/** The cursor moved on over set-aside entries that sit right at it. */
function pastSetAside(state: ActionLogState, sentCount: number): number {
  const aside = new Set(state.setAside.filter((item) => item.configId === state.configId).map((item) => item.action.id));
  let cursor = sentCount;
  while (cursor < state.entries.length && aside.has(state.entries[cursor]?.id ?? "")) cursor += 1;
  return cursor;
}

export const useActionLogStore = create<ActionLogState & ActionLogActions>()((set, get) => ({
  ...INITIAL_STATE,

  beginLog: (configId) => {
    if (get().configId === configId) return;
    logsOpened += 1;
    set({ configId, entries: [], sentCount: 0, generation: logsOpened });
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
      return { sentCount: pastSetAside(state, Math.max(state.sentCount, index + 1)) };
    });
  },

  setAsideAction: (configId, action, reason, bytes) => {
    set((state) => {
      // Kept once, even when a fold has absorbed its place in the log since
      // or sends the cursor back over it.
      const kept = state.setAside.some((item) => item.configId === configId && item.action.id === action.id);
      const next = { ...state, setAside: kept ? state.setAside : [...state.setAside, { configId, action, reason, bytes }] };
      if (state.configId !== configId) return { setAside: next.setAside };
      return { setAside: next.setAside, sentCount: pastSetAside(next, state.sentCount) };
    });
  },

  forgetSetAside: () => { set({ setAside: [] }); },

  reset: () => { set(INITIAL_STATE); },
}));
