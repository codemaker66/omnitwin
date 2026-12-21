import { create } from "zustand";

// ---------------------------------------------------------------------------
// Placement notice — one plain line about the placement just attempted, shown
// near the floor (PlacementNotice) when a tap could not place anything, or a
// receipt for one that did. A new line replaces the last; each clears itself
// after PLACEMENT_NOTICE_MS.
//
// This is the engine's one channel for such lines, whichever chrome is on
// screen: a receipt the planner can take back is posted with `undo`, and each
// chrome offers Undo beside it in its own way (v2's receipt host; today's
// planner in PlacementNotice, while that change is still the last one made).
// ---------------------------------------------------------------------------

export interface PlacementNotice {
  readonly id: number;
  readonly text: string;
  /** A receipt for a change one Undo takes back ("Pasted 3 tables from the Grand Hall"). */
  readonly undo?: true;
  /**
   * The line knows a piece only by what it is ("Nothing was removed: a table has a note that
   * cannot be shown here."), so choosing another piece makes it stale (lib/guest-plan-notes).
   */
  readonly namesNoPiece?: true;
}

/** How a line is posted: `undo` for a receipt one Undo takes back; `namesNoPiece` for a line that knows a piece only by what it is. */
export interface PlacementNoticeOptions {
  readonly undo?: boolean;
  readonly namesNoPiece?: boolean;
}

interface PlacementNoticeState {
  readonly notice: PlacementNotice | null;
  /** Show `text`, replacing any line already showing. */
  readonly post: (text: string, options?: PlacementNoticeOptions) => void;
  /** Clear the line (only `id`'s line, when given). */
  readonly dismiss: (id?: number) => void;
  /** Keep `id`'s line standing while a pointer or the keyboard is on its key. */
  readonly hold: (id: number) => void;
  /** Let `id`'s line go again: it has its few seconds from now. */
  readonly release: (id: number) => void;
}

/** Long enough to read a sentence twice, then the floor is clear again. */
export const PLACEMENT_NOTICE_MS = 6000;

let noticeCounter = 0;
let noticeTimer: ReturnType<typeof setTimeout> | null = null;

function clearNoticeTimer(): void {
  if (noticeTimer !== null) {
    clearTimeout(noticeTimer);
    noticeTimer = null;
  }
}

export const usePlacementNoticeStore = create<PlacementNoticeState>()((set, get) => {
  /** `id`'s line clears itself in a few seconds from now. */
  const startNoticeTimer = (id: number): void => {
    clearNoticeTimer();
    noticeTimer = setTimeout(() => {
      noticeTimer = null;
      if (get().notice?.id === id) set({ notice: null });
    }, PLACEMENT_NOTICE_MS);
  };
  return {
  notice: null,
  post: (text, options = {}) => {
    noticeCounter += 1;
    const id = noticeCounter;
    startNoticeTimer(id);
    set({
      notice: {
        id,
        text,
        ...(options.undo === true ? { undo: true as const } : {}),
        ...(options.namesNoPiece === true ? { namesNoPiece: true as const } : {}),
      },
    });
  },
  dismiss: (id) => {
    const current = get().notice;
    if (current === null || (id !== undefined && current.id !== id)) return;
    clearNoticeTimer();
    set({ notice: null });
  },
  hold: (id) => { if (get().notice?.id === id) clearNoticeTimer(); },
  release: (id) => { if (get().notice?.id === id) startNoticeTimer(id); },
  };
});

/** Post a placement notice from outside React; `undo` for a receipt one Undo takes back. */
export function postPlacementNotice(text: string, options?: PlacementNoticeOptions): void {
  usePlacementNoticeStore.getState().post(text, options);
}
