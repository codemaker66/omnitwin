import { useEffect, useRef, useState, type ReactElement } from "react";
import { Check, Link2 } from "lucide-react";
import { ActivityIndicator } from "../../shared/Activity.js";
import type { FreezePhaseLayoutSnapshotResponse } from "../../../api/room-layout-timeline.js";
import type { AuthUser } from "../../../stores/auth-store.js";
import { useEditorStore } from "../../../stores/editor-store.js";
import { useFreezePhaseLayoutSnapshot } from "../../../hooks/use-freeze-phase-layout-snapshot.js";
import { useLayoutTimelinePreviewStore } from "../../../stores/layout-timeline-preview-store.js";
import { isLayoutTimelineMutationLocked } from "../../../lib/layout-timeline-preview-lock.js";
import { EVENT_WRITE_ROLES, hasRole } from "../../../lib/role-capabilities.js";
import { flushAutoSave } from "../EditorBridge.js";
import "./PhaseLayoutSnapshotAction.css";

interface PhaseLayoutSnapshotActionProps {
  readonly eventId: string;
  readonly phaseId: string;
  readonly configurationId: string;
  /** The timeline is being read again to show a freeze: no press is taken until it has landed. */
  readonly readingBack: boolean;
  readonly onPressed: () => void;
  readonly onFrozen: (result: FreezePhaseLayoutSnapshotResponse) => void;
  /** What came of a freeze this action was no longer there to say. */
  readonly onAnswerUnseen: (words: string, failed: boolean) => void;
}

/** Said of a save refused, never sent, or sent and not answered, which may have been stored all the same. */
const NOT_SAVED = "Your latest changes are not confirmed as saved yet, so nothing was frozen. Try again.";

/** The plan here is no longer the one that was sent to be frozen, and the answer does not say which of the two is held. */
const CHANGED_MEANWHILE = "The plan changed while it was being frozen. Freeze again to be sure the frozen layout holds the change.";

/** What the last freeze came to, said while the plan is still the one it was said of. */
interface FreezeDone {
  readonly words: string;
  readonly changedMeanwhile: boolean;
  readonly configRevision: number | null;
}

/** Server policy mirror used only to hide an impossible action; the endpoint
 * remains authoritative. Hallkeeper/planner/client/public contexts fail closed. */
export function canFreezePhaseLayoutForVenue(
  user: AuthUser | null,
  venueId: string | null,
): boolean {
  if (user === null || venueId === null) return false;
  if (user.platformRole === "admin") return true;
  return user.venueId === venueId && hasRole(EVENT_WRITE_ROLES, user.role);
}

/** Explicit server-backed action. Eligibility is fail-closed at the dock. */
export function PhaseLayoutSnapshotAction({
  eventId,
  phaseId,
  configurationId,
  readingBack,
  onPressed,
  onFrozen,
  onAnswerUnseen,
}: PhaseLayoutSnapshotActionProps): ReactElement {
  const freeze = useFreezePhaseLayoutSnapshot();
  const { refusalRef } = freeze;
  const configRevision = useEditorStore((state) => state.configRevision);
  const previewActive = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  const [done, setDone] = useState<FreezeDone | null>(null);
  const [flushing, setFlushing] = useState(false);
  const [notSaved, setNotSaved] = useState(false);
  // A preview, a change to the plan or another day takes this action off the
  // bar while a freeze is out. Its answer is then the bar's to say.
  const onScreenRef = useRef(true);
  useEffect(() => {
    onScreenRef.current = true;
    return () => { onScreenRef.current = false; };
  }, []);
  const tellIfGone = (words: string, failed: boolean): void => {
    if (!onScreenRef.current) onAnswerUnseen(words, failed);
  };

  const freezeSavedPlan = async (): Promise<void> => {
    if (
      previewActive
      || flushing
      || isLayoutTimelineMutationLocked()
      || freeze.status === "saving"
      || readingBack
    ) return;
    onPressed();
    setDone(null);
    setNotSaved(false);
    // The freeze copies the server's saved layout, so the latest edits must
    // reach the server first, or the act's frozen layout (and the hallkeeper's
    // sheet) silently misses them (QoL D-15).
    setFlushing(true);
    let saved = false;
    try {
      saved = await flushAutoSave();
    } catch {
      saved = false;
    }
    setFlushing(false);
    if (!saved) {
      setNotSaved(true);
      tellIfGone(NOT_SAVED, true);
      return;
    }
    const sent = useEditorStore.getState().configRevision;
    const result = await freeze.freeze({ eventId, phaseId }, { configurationId });
    if (result === null) {
      if (refusalRef.current !== null) tellIfGone(refusalRef.current, true);
      return;
    }
    const now = useEditorStore.getState().configRevision;
    const changedMeanwhile = now !== sent;
    const words = changedMeanwhile
      ? CHANGED_MEANWHILE
      : result.outcome === "created"
        ? "Frozen layout saved."
        : "This frozen layout is already current.";
    setDone({ words, changedMeanwhile, configRevision: now });
    tellIfGone(words, changedMeanwhile);
    onFrozen(result);
  };

  // While it saves and freezes, and while the timeline is read back to show
  // it, the button takes no press (the press above returns at once) but is not
  // switched off: a switched-off button that has the keyboard drops it to the
  // page. A preview still switches it off, and says why. After that it can be
  // pressed again: the server answers a layout it already holds as current.
  const working = flushing || freeze.status === "saving";
  // A colleague's save can change the plan here without a change of this
  // planner's own. What was said of the plan before it is then no longer said.
  const stands = done !== null && done.configRevision === configRevision ? done : null;
  return (
    <div className="phase-layout-freeze-action">
      <button
        type="button"
        className="phase-layout-freeze-action__button"
        disabled={previewActive}
        aria-disabled={working || readingBack || undefined}
        aria-busy={working}
        title={previewActive ? "Exit the room timeline preview before freezing a layout." : undefined}
        onClick={() => { void freezeSavedPlan(); }}
      >
        {previewActive
          ? <><Link2 size={13} aria-hidden="true" />Exit preview to freeze</>
          : flushing
            ? <><ActivityIndicator size={18} />Saving your changes…</>
            : freeze.status === "saving"
              ? <><ActivityIndicator size={18} />Freezing saved plan…</>
              : stands !== null && !stands.changedMeanwhile
                ? <><Check size={13} aria-hidden="true" />Freeze current saved plan</>
                : <><Link2 size={13} aria-hidden="true" />Freeze current saved plan</>}
      </button>
      <span
        className={`phase-layout-freeze-action__status${notSaved || freeze.status === "error" ? " is-error" : ""}`}
        role={notSaved || freeze.status === "error" ? "alert" : "status"}
        aria-live="polite"
      >
        {notSaved
          ? NOT_SAVED
          : freeze.error ?? stands?.words ?? ""}
      </span>
    </div>
  );
}
