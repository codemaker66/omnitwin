import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { refusedOverHeldNote } from "../../lib/guest-plan-notes.js";
import { isLayoutTimelineMutationLocked, onLayoutTimelineMutationLockChange } from "../../lib/layout-timeline-preview-lock.js";
import { browserSaysOnline } from "../../lib/online-status.js";
import { captureEditorSession, isCurrentEditorSession, useEditorStore, type EditorSession } from "../../stores/editor-store.js";
import { prepareLayoutForGuestEnquiry } from "./send-layout-flow.js";

// ---------------------------------------------------------------------------
// A press of Send, for each place a guest can press it: the desk's panel, the
// phone's top bar and the heads-up chrome's Send sheet.
//
// The events team works from the saved layout, so Send saves it first and then
// asks for the guest's details. When that save did not go through, the form
// stayed closed and the button went back to its first words, with nothing said
// about sending, as if the press had done nothing. What stopped it is now held
// for the button to say beside itself: until the next press, and only while it
// still stands.
// ---------------------------------------------------------------------------

/** What stood in the way of a press. The words follow from it, and so does when it has passed. */
export type SendStop = "preview" | "offline" | "clash" | "held-note" | "locked" | "failed" | "threw" | "unsaved";

export type SendReadiness =
  | { readonly ready: true }
  /** Both are null when another layout is open by now: there is nothing to say about the one left. */
  | { readonly ready: false; readonly stop: SendStop | null; readonly because: string | null };

type Store = ReturnType<typeof useEditorStore.getState>;

export async function readyToSend(configId: string): Promise<SendReadiness> {
  const session = captureEditorSession();
  const outcome = await prepareLayoutForGuestEnquiry(configId).then(
    (ready) => (ready ? "ready" as const : "stopped" as const),
    () => "threw" as const,
  );
  if (!isCurrentEditorSession(session)) return { ready: false, stop: null, because: null };
  if (outcome === "ready") return { ready: true };
  const state = useEditorStore.getState();
  const stop = whatStopped(state, outcome === "threw");
  return { ready: false, stop, because: wordsFor(stop, state) };
}

/**
 * What stands in the way, from the store as the save left it, in the order a
 * person can act on them: a preview can be left with or without a connection,
 * and nothing after it can be settled without one.
 */
function whatStopped(state: Store, threw: boolean): SendStop {
  if (isLayoutTimelineMutationLocked()) return "preview";
  // The browser's own answer as well: a save can fail before the page has heard that it is offline.
  if (!state.isOnline || !browserSaysOnline()) return "offline";
  if (state.saveConflict !== null) return "clash";
  if (refusedOverHeldNote(state.saveErrorCode)) return "held-note";
  if (state.reviewLockRefused) return "locked";
  if (state.saveError !== null) return "failed";
  // A throw is not a save still on its way, whatever the store was left saying.
  return threw ? "threw" : "unsaved";
}

function wordsFor(stop: SendStop, state: Store): string {
  switch (stop) {
    case "preview":
      return "Not sent: leave the preview first, then send again.";
    // The save line says where the work is only when it knows; so does this.
    case "offline":
      return state.keptOnDevice
        ? "Not sent: you are offline. Your changes are kept on this device. Send again when you are back online."
        : "Not sent: you are offline. Keep this page open, and send again when you are back online.";
    // The planner's own words for a clash. It cannot know whose change it was: a guest's own other tab is the likeliest.
    // Reloading the page is the one way to that version every place has: the desk and the phone offer a Reload of their
    // own beside this, and the heads-up chrome offers a guest none.
    case "clash":
      return "Not sent: this layout was changed in another tab. Reload the page to see that version, then send again.";
    // Every save surface says this refusal in the API's own words and offers no retry: the same save meets it again.
    case "held-note":
      return `Not sent. ${state.saveError ?? "A note on this layout is keeping it from being saved."}`;
    case "locked":
      return "Not sent: this layout is locked while the venue reviews it.";
    // Nothing saves the changes again by itself until the next one is made: sending again is the next try.
    case "failed":
      return "Not sent: your latest changes did not save. Send again to try once more.";
    case "threw":
      return "Not sent: something went wrong on this page. Send again to try once more.";
    case "unsaved":
      return "Not sent: your latest changes are not saved yet. Send again in a moment.";
    default: {
      const unhandled: never = stop;
      throw new Error(`Unhandled stop ${String(unhandled)}`);
    }
  }
}

/** Whether what stopped a press still stands, from the store as it is now. */
function stillStands(stop: SendStop, state: Store, previewShowing: boolean): boolean {
  switch (stop) {
    case "preview":
      return previewShowing;
    case "offline":
      return !state.isOnline || !browserSaysOnline();
    case "clash":
      return state.saveConflict !== null;
    case "held-note":
      return refusedOverHeldNote(state.saveErrorCode);
    case "locked":
      return state.reviewLockRefused;
    // The notice of a failed save can be put away with the changes still unsaved.
    case "failed":
      return state.saveError !== null || state.isDirty;
    // Nothing in the store answers for a throw: it stands until the next press.
    case "threw":
      return true;
    case "unsaved":
      return state.isDirty || state.isSaving;
    default: {
      const unhandled: never = stop;
      throw new Error(`Unhandled stop ${String(unhandled)}`);
    }
  }
}

export interface SendPress {
  /** The layout is being readied. */
  readonly preparing: boolean;
  /** What stopped the last press on the open layout, in words, while it still stands; null for nothing. */
  readonly stoppedBy: string | null;
  readonly press: (configId: string) => void;
}

interface Stopped {
  readonly session: EditorSession;
  readonly stop: SendStop;
  readonly because: string;
}

/** `onReady` runs once the layout can go, while the button is still on the page. */
export function useSendPress(onReady: () => void): SendPress {
  const [preparing, setPreparing] = useState(false);
  const [stopped, setStopped] = useState<Stopped | null>(null);
  const previewShowing = useSyncExternalStore(onLayoutTimelineMutationLockChange, isLayoutTimelineMutationLocked, isLayoutTimelineMutationLocked);
  // Said only of the layout it was pressed for, as it was open then, and only while it still stands.
  const stands = useEditorStore((state) => stopped !== null
    && isCurrentEditorSession(stopped.session) && stillStands(stopped.stop, state, previewShowing));
  // Once it has passed it is let go: the same thing happening later, with no press, is not a layout that was not sent.
  useEffect(() => {
    if (stopped !== null && !stands) setStopped(null);
  }, [stands, stopped]);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  // One press at a time, whatever its button shows.
  const going = useRef(false);
  const press = (configId: string): void => {
    if (going.current) return;
    going.current = true;
    const session = captureEditorSession();
    setPreparing(true);
    setStopped(null);
    void readyToSend(configId).then((send) => {
      going.current = false;
      if (!mounted.current) return;
      setPreparing(false);
      if (send.ready) onReady();
      else if (send.stop !== null && send.because !== null) setStopped({ session, stop: send.stop, because: send.because });
    });
  };
  return { preparing, stoppedBy: stopped !== null && stands ? stopped.because : null, press };
}
