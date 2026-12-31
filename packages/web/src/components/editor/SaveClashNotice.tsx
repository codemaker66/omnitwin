import { useId, useLayoutEffect, useRef, useState, type ReactElement } from "react";
import { CONFIG_LOCKED_CODE, conflictNotice, lockedLayoutLine } from "../../lib/editor-save-status.js";
import { NOTE_HELD_CODE, pieceNamedForRefusedSave } from "../../lib/guest-plan-notes.js";
import { isLayoutTimelineMutationLocked } from "../../lib/layout-timeline-preview-lock.js";
import { SAVE_CLASH_ID } from "../../lib/save-clash.js";
import { studioPlanAddress } from "../../lib/studio-open.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { useEditorStore } from "../../stores/editor-store.js";
import { useLayoutTimelinePreviewStore } from "../../stores/layout-timeline-preview-store.js";
import { ActivityIndicator } from "../shared/Activity.js";
import { handFocusToPlanner } from "./PlannerThreshold.js";
import "./SaveClashNotice.css";

// ---------------------------------------------------------------------------
// SaveClashNotice: the choice a save clash leaves to the person, in today's
// planner. Someone else's change reached the server first, so nothing more is
// saved until they say which version goes on: that one, which opens in place
// with theirs one Undo away, or theirs, which then replaces it. The newer
// chrome asks the same on its slate, in the same words (conflictNotice).
// Of a plan that Trades Hall Studio saved theirs can replace nothing: the
// notice leads there instead.
//
// It can be put away to look at the room. The choice stays to be made, and
// the planner's save controls then say so and bring it back (lib/save-clash);
// so does a choice that could not be carried out while it was away.
//
// While a choice is carried out its button keeps its name and the keyboard,
// and takes no second press; a polite line says what is being done. When the
// notice goes, by a press or by itself, a keyboard that was on it goes to the
// room, never to the bare page.
// ---------------------------------------------------------------------------

type Choice = "show-theirs" | "keep-mine";

/** What is said while a choice is carried out. */
const UNDER_WAY: Readonly<Record<Choice, string>> = { "show-theirs": "Opening the newer version…", "keep-mine": "Saving your version…" };

/** Stands in the notice for as long as it is on the page: a keyboard on the notice as it goes is handed to the room. */
function KeyboardGoesToTheRoom(): ReactElement {
  const inside = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const notice = inside.current?.closest("section") ?? null;
    return () => { if (notice?.contains(document.activeElement) === true) handFocusToPlanner(); };
  }, []);
  return <span ref={inside} hidden />;
}

export function SaveClashNotice(): ReactElement | null {
  const conflict = useEditorStore((state) => state.saveConflict);
  const putAway = useEditorStore((state) => state.putAwayConflict);
  // What stopped the last try, when one was made. The clash's own error is what the heading says.
  const problem = useEditorStore((state) => (state.saveErrorCode === "REVISION_CONFLICT" ? null
    : state.saveErrorCode === CONFIG_LOCKED_CODE ? lockedLayoutLine(state.keptOnDevice) : state.saveError));
  const refusedPiece = useEditorStore((state) => (state.saveErrorCode === NOTE_HELD_CODE ? pieceNamedForRefusedSave(state) : null));
  const signedIn = useAuthStore((state) => state.isAuthenticated);
  const configId = useEditorStore((state) => state.configId);
  const keptOnDevice = useEditorStore((state) => state.keptOnDevice);
  const previewing = useLayoutTimelinePreviewStore((state) => state.mode !== "inactive");
  const [choosing, setChoosing] = useState<Choice | null>(null);
  // Set at the press: a second one can come before the page has drawn the first.
  const going = useRef(false);
  const headingId = useId();
  if (conflict === null || conflict === putAway) return null;

  const { heading, body, actions } = conflictNotice({
    changedByName: conflict.changedBy?.name ?? null,
    byYou: conflict.byYou,
    changedAt: conflict.changedAt,
    theirChange: conflict.theirChange,
    savedInStudio: conflict.savedInStudio,
    keptOnDevice,
  });
  const choose = (choice: Choice): void => {
    if (going.current || isLayoutTimelineMutationLocked()) return;
    going.current = true;
    const { keepMine, showTheirVersion } = useEditorStore.getState();
    setChoosing(choice);
    void (choice === "keep-mine" ? keepMine(signedIn) : showTheirVersion(signedIn))
      // Not carried out: the choice is still to be made, and what stopped it is said here.
      .then((done) => { if (!done) useEditorStore.getState().askAboutConflict(); })
      .finally(() => {
        going.current = false;
        setChoosing(null);
      });
  };

  return (
    <section id={SAVE_CLASH_ID} className="save-clash" aria-labelledby={headingId} tabIndex={-1}>
      <KeyboardGoesToTheRoom />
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
          if (id === "open-there" && configId !== null) {
            return (
              <button key={id} type="button" className="save-clash__choice is-first" onClick={() => { window.location.assign(studioPlanAddress(configId)); }}>
                {label}
              </button>
            );
          }
          if (id !== "show-theirs" && id !== "keep-mine") return null;
          return (
            <button key={id} type="button" className={id === actions[0]?.id ? "save-clash__choice is-first" : "save-clash__choice"}
              aria-disabled={choosing !== null || previewing || undefined} aria-busy={choosing === id || undefined} onClick={() => { choose(id); }}>
              {choosing === id && <ActivityIndicator size={18} />}
              {label}
            </button>
          );
        })}
        <button type="button" className="save-clash__choice"
          onClick={() => { useEditorStore.getState().putConflictAway(); }}>
          Not now
        </button>
      </div>
      <span className="vv-sr-only" role="status">{choosing === null ? "" : UNDER_WAY[choosing]}</span>
    </section>
  );
}
