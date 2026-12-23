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
// owned by ShareLensPanel; what it has come to is parked here: a link being
// made, why one stopped, and the last one made. Another lens opened meanwhile
// takes the Share lens down, and someone who comes back to it must neither be
// offered a second press nor miss that a proposal was left. No money, no
// claims — the draft content is derived live by cockpit-share-model.
// ---------------------------------------------------------------------------

/** A client link being made: one press, from the press to its end. */
export interface SharePress {
  /** The button's name when it was pressed, which it keeps while it works. */
  readonly pressedAs: string;
}

/** A link that stopped: what to say, and whether a proposal now waits, or may wait, in Proposals. */
export interface ShareFailure {
  readonly words: string;
  /** A proposal is, or may be, in Proposals, left by this press or by one before it: the next step is there, and another press makes a new one. */
  readonly inProposals: boolean;
  readonly proposalId: string | null;
}

export interface ShareState {
  /** Planner-entered event title; blank → cockpit-share-model uses a default. */
  readonly eventTitle: string;
  /** Optional personal message shown to the client on the share link. */
  readonly clientMessage: string;
  /** Absolute URL of the most recently created client share link, or null. */
  readonly lastShareUrl: string | null;
  /** The proposal that link is for, to preview it as the client sees it. */
  readonly lastShareProposalId: string | null;
  /** The link being made now, or null. */
  readonly making: SharePress | null;
  /** Why the last press made no link, until the next press. */
  readonly failure: ShareFailure | null;
}

interface ShareActions {
  readonly setEventTitle: (title: string) => void;
  readonly setClientMessage: (message: string) => void;
  readonly setLastShareUrl: (url: string | null, proposalId?: string | null) => void;
  readonly startMaking: (press: SharePress) => void;
  /**
   * Ends this press with why it stopped, or null for a link made. A press can end after its layout was left and opened
   * again: while a newer one is being made it changes nothing, and a link it made leaves a newer one's stop said.
   */
  readonly endMaking: (press: SharePress, failure: ShareFailure | null) => void;
  readonly reset: () => void;
}

type ShareStore = ShareState & ShareActions;

const INITIAL_STATE: ShareState = {
  eventTitle: "",
  clientMessage: "",
  lastShareUrl: null,
  lastShareProposalId: null,
  making: null,
  failure: null,
};

export const useShareStore = create<ShareStore>((set) => ({
  ...INITIAL_STATE,
  setEventTitle: (eventTitle) => { set({ eventTitle }); },
  setClientMessage: (clientMessage) => { set({ clientMessage }); },
  setLastShareUrl: (lastShareUrl, proposalId = null) => { set({ lastShareUrl, lastShareProposalId: proposalId }); },
  startMaking: (making) => { set({ making, failure: null }); },
  endMaking: (press, failure) => {
    set((state) => (state.making !== null && state.making !== press ? state : { making: null, failure: failure ?? state.failure }));
  },
  reset: () => { set({ ...INITIAL_STATE }); },
}));
