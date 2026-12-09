import { create } from "zustand";

// ---------------------------------------------------------------------------
// share-store — editable inputs + last result for the cockpit Share lens.
//
// Holds only the planner's editable handoff fields (event title, optional
// message to the client) plus the most recently created share URL, so they
// survive switching between lenses. They belong to the open layout: the editor
// store resets them whenever another layout opens in the tab, so one client's
// title, message or link never reaches the next client's proposal (audit
// editor-cockpit-2-1). The proposal-creation orchestration itself
// (createProposal → version → send → share-token) is a transient async action
// owned by ShareLensPanel; only its successful result is parked here. No money,
// no claims — the draft content is derived live by cockpit-share-model.
// ---------------------------------------------------------------------------

export interface ShareState {
  /** Planner-entered event title; blank → cockpit-share-model uses a default. */
  readonly eventTitle: string;
  /** Optional personal message shown to the client on the share link. */
  readonly clientMessage: string;
  /** Absolute URL of the most recently created client share link, or null. */
  readonly lastShareUrl: string | null;
  /** The proposal that link is for, to preview it as the client sees it. */
  readonly lastShareProposalId: string | null;
}

interface ShareActions {
  readonly setEventTitle: (title: string) => void;
  readonly setClientMessage: (message: string) => void;
  readonly setLastShareUrl: (url: string | null, proposalId?: string | null) => void;
  readonly reset: () => void;
}

type ShareStore = ShareState & ShareActions;

const INITIAL_STATE: ShareState = {
  eventTitle: "",
  clientMessage: "",
  lastShareUrl: null,
  lastShareProposalId: null,
};

export const useShareStore = create<ShareStore>((set) => ({
  ...INITIAL_STATE,
  setEventTitle: (eventTitle) => { set({ eventTitle }); },
  setClientMessage: (clientMessage) => { set({ clientMessage }); },
  setLastShareUrl: (lastShareUrl, proposalId = null) => { set({ lastShareUrl, lastShareProposalId: proposalId }); },
  reset: () => { set({ ...INITIAL_STATE }); },
}));
