import { create } from "zustand";
import type { LayoutSnapshotVenueRuntimeReference } from "@omnitwin/types";
import type { PlacedItem } from "../lib/placement.js";
import { setLayoutTimelineMutationLock } from "../lib/layout-timeline-preview-lock.js";
import {
  buildTimelineItemTransitionPlan,
  interpolateTimelineItemTransitionPlan,
  timelineTransitionUsesImperativeMorph,
  type TimelineItemTransitionPlan,
} from "../lib/layout-timeline.js";
import { frozenRoomEnvelopesMatch } from "../lib/frozen-layout-room.js";

/** The immutable phase identity needed by the read-only scene preview. */
export interface LayoutTimelinePreviewFrameMetadata {
  readonly id: string;
  readonly eventId: string;
  readonly eventName: string;
  readonly phaseId: string;
  readonly phaseName: string;
  readonly startsAt: string | null;
  readonly endsAt: string | null;
  /** Present only for a schema-valid immutable keyframe. */
  readonly venueRuntime: LayoutSnapshotVenueRuntimeReference | null;
}

export type LayoutTimelinePreviewTransitionMode =
  | "same-event-morph"
  | "cross-event-replace"
  | "reduced-motion-crossfade";

export type LayoutTimelinePreviewSessionMode =
  | "inactive"
  | "keyframe"
  | "transition"
  | "unavailable"
  | "schedule-gap";

export interface BeginLayoutTimelinePreviewTransitionInput {
  readonly fromFrame: LayoutTimelinePreviewFrameMetadata;
  readonly toFrame: LayoutTimelinePreviewFrameMetadata;
  /** Null means the phase has no trustworthy saved keyframe. An empty array is a valid empty layout. */
  readonly fromItems: readonly PlacedItem[] | null;
  readonly toItems: readonly PlacedItem[] | null;
  readonly reducedMotion: boolean;
  /** False forces a static endpoint replace instead of inventing spatial motion. */
  readonly spatialMorphAllowed: boolean;
}

export interface LayoutTimelinePreviewTransition {
  readonly fromFrame: LayoutTimelinePreviewFrameMetadata;
  readonly toFrame: LayoutTimelinePreviewFrameMetadata;
  readonly fromItems: readonly PlacedItem[];
  readonly toItems: readonly PlacedItem[];
  readonly reducedMotion: boolean;
  readonly mode: LayoutTimelinePreviewTransitionMode;
  readonly itemTransitionPlan: TimelineItemTransitionPlan | null;
  /** Different origins/bounds must hard-cut with their matching room shell. */
  readonly roomEnvelopeChanged: boolean;
  readonly progress: number;
}

export interface LayoutTimelinePreviewState {
  /**
   * Monotonic scene-tree revision. It advances only when the frozen renderer
   * must establish a new trustworthy frame, never for ordinary morph samples.
   */
  readonly renderRevision: number;
  readonly mode: LayoutTimelinePreviewSessionMode;
  /** Actual authoritative-range request activity, separate from unavailable content. */
  readonly isLoading: boolean;
  readonly activeFrame: LayoutTimelinePreviewFrameMetadata | null;
  /** Renderer-local frozen room authority selected with the nearest endpoint. */
  readonly activeVenueRuntime: LayoutSnapshotVenueRuntimeReference | null;
  readonly unavailableMessage: string | null;
  /**
   * The phase a link named that the range read does not hold (removed, moved,
   * or another room's). Nothing is shown in its place, and no phase is named
   * over the empty stage. Every other change of what is shown sets it back.
   */
  readonly missingPhaseId: string | null;
  readonly currentItems: readonly PlacedItem[];
  /** Nearest immutable endpoint, updated only when the scrub crosses its midpoint. */
  readonly captureItems: readonly PlacedItem[];
  readonly transition: LayoutTimelinePreviewTransition | null;
  readonly beginTransition: (input: BeginLayoutTimelinePreviewTransitionInput) => void;
  readonly setProgress: (progress: number) => void;
  readonly settle: (
    frame: LayoutTimelinePreviewFrameMetadata,
    items: readonly PlacedItem[] | null,
  ) => void;
  readonly showUnavailable: (
    frame: LayoutTimelinePreviewFrameMetadata | null,
    message: string,
  ) => void;
  /** A linked phase the range does not hold: the stage stays empty and locked, and says why. */
  readonly showMissingPhase: (phaseId: string, message: string) => void;
  /** Keeps the scene empty and mutation-locked while an authoritative range is loading. */
  readonly showPending: (message: string) => void;
  /** Represents a real empty schedule interval without borrowing a phase identity. */
  readonly showScheduleGap: (message: string) => void;
  readonly clear: () => void;
}

const CLEARED_PREVIEW = {
  renderRevision: 0,
  mode: "inactive",
  isLoading: false,
  activeFrame: null,
  activeVenueRuntime: null,
  unavailableMessage: null,
  missingPhaseId: null,
  currentItems: [],
  captureItems: [],
  transition: null,
} as const;

function clampProgress(progress: number): number {
  if (!Number.isFinite(progress)) return 0;
  return Math.min(1, Math.max(0, progress));
}

function transitionMode(
  input: BeginLayoutTimelinePreviewTransitionInput,
): LayoutTimelinePreviewTransitionMode {
  if (input.reducedMotion) return "reduced-motion-crossfade";
  const matchingFrozenEnvelope = input.fromFrame.venueRuntime !== null
    && input.toFrame.venueRuntime !== null
    && frozenRoomEnvelopesMatch(
      input.fromFrame.venueRuntime,
      input.toFrame.venueRuntime,
    );
  return input.fromFrame.eventId === input.toFrame.eventId
    && input.spatialMorphAllowed
    && matchingFrozenEnvelope
    ? "same-event-morph"
    : "cross-event-replace";
}

let exitHandler: (() => void) | null = null;

/**
 * The room timeline owns how a preview ends: its motion stops and the phase
 * chosen before it is put back. It registers that way out here while mounted,
 * so a way out drawn elsewhere (the editing-paused panel, its Escape) ends the
 * preview exactly as the timeline's own Exit preview does.
 */
export function registerLayoutTimelinePreviewExit(handler: () => void): () => void {
  exitHandler = handler;
  return () => {
    if (exitHandler === handler) exitHandler = null;
  };
}

/** Ends the preview as the timeline's Exit preview does; with no timeline, clears it. */
export function exitLayoutTimelinePreview(): void {
  if (exitHandler !== null) exitHandler();
  else useLayoutTimelinePreviewStore.getState().clear();
}

/**
 * Ephemeral, presentation-only timeline state. This store deliberately has no
 * dependency on editor-store or placement-store, so scrubbing cannot enter the
 * autosave bridge or the editor undo history.
 */
export const useLayoutTimelinePreviewStore = create<LayoutTimelinePreviewState>()((set, get) => ({
  ...CLEARED_PREVIEW,

  beginTransition: (input) => {
    if (
      input.fromItems === null
      || input.toItems === null
      || input.fromFrame.venueRuntime === null
      || input.toFrame.venueRuntime === null
    ) {
      setLayoutTimelineMutationLock(true);
      set({
        mode: "unavailable",
        isLoading: false,
        activeFrame: input.toFrame,
        activeVenueRuntime: null,
        unavailableMessage: "No trustworthy frozen layout is available for this time.",
        missingPhaseId: null,
        currentItems: [],
        captureItems: [],
        transition: null,
      });
      return;
    }

    const mode = transitionMode(input);
    const transition: LayoutTimelinePreviewTransition = {
      fromFrame: input.fromFrame,
      toFrame: input.toFrame,
      fromItems: input.fromItems,
      toItems: input.toItems,
      reducedMotion: input.reducedMotion,
      mode,
      itemTransitionPlan: mode === "same-event-morph"
        ? buildTimelineItemTransitionPlan(input.fromItems, input.toItems)
        : null,
      roomEnvelopeChanged: !frozenRoomEnvelopesMatch(
        input.fromFrame.venueRuntime,
        input.toFrame.venueRuntime,
      ),
      progress: 0,
    };
    setLayoutTimelineMutationLock(true);
    set((state) => ({
      renderRevision: state.renderRevision + 1,
      mode: "transition",
      isLoading: false,
      activeFrame: input.fromFrame,
      activeVenueRuntime: input.fromFrame.venueRuntime,
      unavailableMessage: null,
      missingPhaseId: null,
      currentItems: transition.fromItems,
      captureItems: transition.fromItems,
      transition,
    }));
  },

  setProgress: (progress) => {
    const current = get().transition;
    if (current === null) return;
    const clamped = clampProgress(progress);
    const beforeMidpoint = clamped < 0.5;
    const staticEndpointChanged = current.itemTransitionPlan === null
      && beforeMidpoint !== (current.progress < 0.5);
    const activeFrame = beforeMidpoint ? current.fromFrame : current.toFrame;
    const captureItems = beforeMidpoint ? current.fromItems : current.toItems;
    const currentItems = current.itemTransitionPlan !== null
      && !timelineTransitionUsesImperativeMorph(current.itemTransitionPlan)
      ? interpolateTimelineItemTransitionPlan(current.itemTransitionPlan, clamped)
      : captureItems;
    set((state) => ({
      renderRevision: staticEndpointChanged
        ? state.renderRevision + 1
        : state.renderRevision,
      activeFrame,
      activeVenueRuntime: activeFrame.venueRuntime,
      currentItems,
      captureItems,
      transition: { ...current, progress: clamped },
    }));
  },

  settle: (frame, items) => {
    if (items === null || frame.venueRuntime === null) {
      setLayoutTimelineMutationLock(true);
      set({
        mode: "unavailable",
        isLoading: false,
        activeFrame: frame,
        activeVenueRuntime: null,
        unavailableMessage: "No trustworthy frozen layout is available for this time.",
        missingPhaseId: null,
        currentItems: [],
        captureItems: [],
        transition: null,
      });
      return;
    }
    setLayoutTimelineMutationLock(true);
    set((state) => ({
      renderRevision: state.renderRevision + 1,
      mode: "keyframe",
      isLoading: false,
      activeFrame: frame,
      activeVenueRuntime: frame.venueRuntime,
      unavailableMessage: null,
      missingPhaseId: null,
      currentItems: items,
      captureItems: items,
      transition: null,
    }));
  },

  showUnavailable: (frame, message) => {
    setLayoutTimelineMutationLock(true);
    set({
      mode: "unavailable",
      isLoading: false,
      activeFrame: frame,
      activeVenueRuntime: null,
      unavailableMessage: message,
      missingPhaseId: null,
      currentItems: [],
      captureItems: [],
      transition: null,
    });
  },

  showMissingPhase: (phaseId, message) => {
    setLayoutTimelineMutationLock(true);
    set({
      mode: "unavailable",
      isLoading: false,
      activeFrame: null,
      activeVenueRuntime: null,
      unavailableMessage: message,
      missingPhaseId: phaseId,
      currentItems: [],
      captureItems: [],
      transition: null,
    });
  },

  showPending: (message) => {
    setLayoutTimelineMutationLock(true);
    set({
      mode: "unavailable",
      isLoading: true,
      activeFrame: null,
      activeVenueRuntime: null,
      unavailableMessage: message,
      missingPhaseId: null,
      currentItems: [],
      captureItems: [],
      transition: null,
    });
  },

  showScheduleGap: (message) => {
    setLayoutTimelineMutationLock(true);
    set({
      mode: "schedule-gap",
      isLoading: false,
      activeFrame: null,
      activeVenueRuntime: null,
      unavailableMessage: message,
      missingPhaseId: null,
      currentItems: [],
      captureItems: [],
      transition: null,
    });
  },

  clear: () => {
    setLayoutTimelineMutationLock(false);
    set((state) => ({
      ...CLEARED_PREVIEW,
      renderRevision: state.renderRevision,
    }));
  },
}));
