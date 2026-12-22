import { useCallback, useRef, useState } from "react";
import type {
  FreezePhaseLayoutSnapshotBody,
  FreezePhaseLayoutSnapshotParams,
  FreezePhaseLayoutSnapshotResponse,
} from "../api/room-layout-timeline.js";
import { freezePhaseLayoutSnapshot } from "../api/room-layout-timeline.js";
import { ApiError } from "../api/client.js";
import { isLayoutTimelineMutationLocked } from "../lib/layout-timeline-preview-lock.js";

export type FreezePhaseLayoutSnapshotStatus = "idle" | "saving" | "success" | "error";

export interface FreezePhaseLayoutSnapshotState {
  readonly status: FreezePhaseLayoutSnapshotStatus;
  readonly result: FreezePhaseLayoutSnapshotResponse | null;
  readonly error: string | null;
  readonly errorCode: string | null;
}

/** An answer that may have come after the freeze was saved: no connection, an answer that could not be read, a server fault. */
const NOT_CONFIRMED = "The freeze was not confirmed. Reload the planner to see whether it was saved.";

/** A preview holds the planner's editing lock, so a freeze not yet sent is not sent. */
const PREVIEW_OPENED = "A preview opened before the freeze was sent, so nothing was frozen. Exit the preview and freeze again.";

/** Refusals of a freeze, each given before anything is saved, by their code, in the planner's words. */
const REFUSED: Readonly<Record<string, string>> = {
  UNAUTHORIZED: "Sign in again to freeze this layout. Nothing was frozen.",
  FORBIDDEN: "Your account cannot freeze layouts for this venue. Nothing was frozen.",
  NOT_FOUND: "This phase, its event or this layout is no longer there, so nothing was frozen.",
  VALIDATION_ERROR: "The freeze was not accepted as sent, so nothing was frozen. Reload the planner and try again.",
  CONFIGURATION_CHANGED_DURING_FREEZE: "The layout changed while it was being frozen, so nothing was frozen. Try again.",
  PHASE_EVENT_MISMATCH: "This phase is not part of this event, so nothing was frozen.",
  ROOM_FLIP_NOT_LAYOUT_PHASE: "A room turnaround holds no layout, so nothing was frozen.",
  PHASE_ROOM_UNSCOPED: "This phase has no room yet, so nothing was frozen.",
  CONFIGURATION_VENUE_MISMATCH: "This layout belongs to another venue, so nothing was frozen.",
  CONFIGURATION_SPACE_MISMATCH: "This layout is for another room, so nothing was frozen.",
  // The house's limit is a number of requests a minute.
  RATE_LIMITED: "Venviewer has had too many requests this minute, so nothing was frozen. Try again in a minute.",
};

/** The route's other refusals of the saved layout itself (its record and the checks on it). */
const FAILED_CHECKS = "This layout did not pass the checks a frozen layout needs, so nothing was frozen.";

/**
 * Why a freeze did not happen, in the planner's own words, chosen by the
 * route's code and status: never the route's own sentence, which speaks of
 * canonical snapshots, digests and proof. A refusal (4xx: the route refuses
 * before it saves, and a refusal inside its transaction undoes it) says
 * nothing was frozen; an answer that may have come after the save says the
 * freeze was not confirmed.
 */
export function freezeRefusalWords(error: unknown): string {
  if (!(error instanceof ApiError) || error.status < 400 || error.status >= 500) return NOT_CONFIRMED;
  return REFUSED[error.code]
    ?? (error.status === 409 ? FAILED_CHECKS : "Venviewer did not accept the freeze, so nothing was frozen. Try again.");
}

const INITIAL_STATE: FreezePhaseLayoutSnapshotState = {
  status: "idle",
  result: null,
  error: null,
  errorCode: null,
};

export interface UseFreezePhaseLayoutSnapshotResult extends FreezePhaseLayoutSnapshotState {
  readonly freeze: (
    params: FreezePhaseLayoutSnapshotParams,
    body: FreezePhaseLayoutSnapshotBody,
  ) => Promise<FreezePhaseLayoutSnapshotResponse | null>;
  /** Why the last freeze gave no result, for whoever pressed it to read once it has answered: `error` goes with the
   *  component it was pressed on, and the answer can come after that has gone. */
  readonly refusalRef: { readonly current: string | null };
}

export function useFreezePhaseLayoutSnapshot(): UseFreezePhaseLayoutSnapshotResult {
  const [state, setState] = useState<FreezePhaseLayoutSnapshotState>(INITIAL_STATE);
  const refusalRef = useRef<string | null>(null);

  const freeze = useCallback(async (
    params: FreezePhaseLayoutSnapshotParams,
    body: FreezePhaseLayoutSnapshotBody,
  ): Promise<FreezePhaseLayoutSnapshotResponse | null> => {
    if (isLayoutTimelineMutationLocked()) {
      refusalRef.current = PREVIEW_OPENED;
      return null;
    }
    refusalRef.current = null;
    setState({ status: "saving", result: null, error: null, errorCode: null });
    try {
      const result = await freezePhaseLayoutSnapshot(params, body);
      setState({ status: "success", result, error: null, errorCode: null });
      return result;
    } catch (error) {
      const errorCode = error instanceof ApiError ? error.code : "UNKNOWN";
      refusalRef.current = freezeRefusalWords(error);
      setState({ status: "error", result: null, error: refusalRef.current, errorCode });
      return null;
    }
  }, []);

  return { ...state, freeze, refusalRef };
}
