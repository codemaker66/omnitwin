import { create } from "zustand";

// ---------------------------------------------------------------------------
// The new chrome's zones (T-671 slice 6; spec 1.1 law 4, 5.1–5.4).
//
// One panel per zone. The left zone is for making (Add, History, Event
// details), the right for deciding (Details, Lay out, Send, a workspace, Sign
// in). A second panel in a zone replaces the first.
// ---------------------------------------------------------------------------

const LEFT_PANELS = ["add", "history", "event-details"] as const;
const RIGHT_PANELS = ["details", "lay-out", "send", "workspace", "sign-in"] as const;

export type LeftPanel = (typeof LEFT_PANELS)[number];
export type RightPanel = (typeof RIGHT_PANELS)[number];
export type ChromeZone = "left" | "right";

function isLeftPanel(panel: string): panel is LeftPanel {
  return (LEFT_PANELS as readonly string[]).includes(panel);
}

function isRightPanel(panel: string): panel is RightPanel {
  return (RIGHT_PANELS as readonly string[]).includes(panel);
}

export interface ChromeZones {
  readonly left: LeftPanel | null;
  readonly right: RightPanel | null;
}

interface PlannerChromeState extends ChromeZones {
  /** Opens a panel in its zone, replacing whatever was there. */
  readonly open: {
    (zone: "left", panel: LeftPanel): void;
    (zone: "right", panel: RightPanel): void;
  };
  readonly close: (zone: ChromeZone) => void;
  readonly closeAll: () => void;
  /** The plane's figures, as the slate reads them, for the seats meter (card-dock spec §9). */
  readonly figures: PlaneFigures | null;
  readonly setFigures: (figures: PlaneFigures | null) => void;
  /** The line above the dock (spec §6.9): what just happened, for 5 s; each post is new. */
  readonly receipt: Receipt | null;
  readonly postReceipt: (text: string, options: { readonly undo: boolean }) => void;
  readonly clearReceipt: () => void;
}

/** What just happened, and whether Undo takes it back. */
export interface Receipt {
  readonly id: number;
  readonly text: string;
  readonly undo: boolean;
}

let receipts = 0;

/** Guests (null with no event), seats placed, and the room's published limit for the format. */
export interface PlaneFigures {
  readonly guests: number | null;
  readonly seats: number;
  readonly limit: number | null;
}

export const usePlannerChromeStore = create<PlannerChromeState>()((set, get) => ({
  left: null,
  right: null,
  figures: null,
  receipt: null,
  postReceipt: (text, { undo }) => {
    receipts += 1;
    set({ receipt: { id: receipts, text, undo } });
  },
  clearReceipt: () => { set({ receipt: null }); },
  setFigures: (figures) => {
    const was = get().figures;
    if (was?.guests === figures?.guests && was?.seats === figures?.seats && was?.limit === figures?.limit) return;
    set({ figures });
  },
  open: (zone: ChromeZone, panel: string): void => {
    if (zone === "left" && isLeftPanel(panel)) set({ left: panel });
    if (zone === "right" && isRightPanel(panel)) set({ right: panel });
  },
  close: (zone) => {
    if (zone === "left") set({ left: null });
    else set({ right: null });
  },
  closeAll: () => { set({ left: null, right: null }); },
}));
