import { useId, useState, type ReactElement } from "react";
import { conflictNotice } from "../../lib/editor-save-status.js";
import { NOTE_HELD_CODE, pieceNamedForRefusedSave } from "../../lib/guest-plan-notes.js";
import { isLayoutTimelineMutationLocked } from "../../lib/layout-timeline-preview-lock.js";
import { SAVE_CLASH_ID } from "../../lib/save-clash.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";
import { ActivityIndicator } from "../shared/Activity.js";
import "./SaveClashNotice.css";

// ---------------------------------------------------------------------------
// SaveClashNotice: the choice a save clash leaves to the person, in today's
// planner. Someone else's change reached the server first, so nothing more is
// saved until they say which version goes on: that one, which opens in place
// with theirs one Undo away, or theirs, which then replaces it. The newer
// chrome asks the same on its slate, in the same words (conflictNotice).
//
// It can be put away to look at the room. The choice stays to be made, and
// the planner's save controls then say so and bring it back (lib/save-clash).
// ---------------------------------------------------------------------------

type Choice = "show-theirs" | "keep-mine";

/** What each button says while its choice is carried out. */
const UNDER_WAY: Readonly<Record<Choice, string>> = { "show-theirs": "Opening…", "keep-mine": "Saving…" };

export function SaveClashNotice(): ReactElement | null {
  const conflict = useEditorStore((state) => state.saveConflict);
  const putAway = useEditorStore((state) => state.putAwayConflict);
  // What stopped the last try, when one was made. The clash's own error is what the heading says.
  const problem = useEditorStore((state) => (state.saveErrorCode === "REVISION_CONFLICT" ? null : state.saveError));
  const refusedPiece = useEditorStore((state) => (state.saveErrorCode === NOTE_HELD_CODE ? pieceNamedForRefusedSave(state) : null));
  const signedIn = useAuthStore((state) => state.isAuthenticated);
  const previewing = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  const [choosing, setChoosing] = useState<Choice | null>(null);
  const headingId = useId();
  if (conflict === null || conflict === putAway) return null;

  const { heading, body, actions } = conflictNotice({
    changedByName: conflict.changedBy?.name ?? null,
    byYou: conflict.byYou,
    changedAt: conflict.changedAt,
    theirChange: conflict.theirChange,
  });
  const choose = (choice: Choice): void => {
    if (isLayoutTimelineMutationLocked()) return;
    const { keepMine, showTheirVersion } = useEditorStore.getState();
    setChoosing(choice);
    void (choice === "keep-mine" ? keepMine(signedIn) : showTheirVersion(signedIn)).finally(() => { setChoosing(null); });
  };

  return (
    <section id={SAVE_CLASH_ID} className="save-clash" aria-labelledby={headingId} tabIndex={-1}>
      <div role="status">
        <h2 id={headingId} className="save-clash__heading">{heading}</h2>
        <p className="save-clash__words">{body}</p>
      </div>
      {problem !== null && (
        <p className="save-clash__problem" role="alert">{refusedPiece === null ? problem : `${refusedPiece}: ${problem}`}</p>
      )}
      {previewing && <p className="save-clash__words">Close the preview of the event&apos;s phases first.</p>}
      <div className="save-clash__choices">
        {actions.map(({ id, label }) => {
          if (id !== "show-theirs" && id !== "keep-mine") return null;
          return (
            <button key={id} type="button" className={id === "show-theirs" ? "save-clash__choice is-first" : "save-clash__choice"}
              disabled={choosing !== null || previewing} aria-busy={choosing === id} onClick={() => { choose(id); }}>
              {choosing === id && <ActivityIndicator size={18} />}
              {choosing === id ? UNDER_WAY[id] : label}
            </button>
          );
        })}
        <button type="button" className="save-clash__choice" disabled={choosing !== null}
          onClick={() => { useEditorStore.getState().putConflictAway(); }}>
          Not now
        </button>
      </div>
    </section>
  );
}
