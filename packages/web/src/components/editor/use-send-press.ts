import { useEffect, useRef, useState } from "react";
import { isLayoutTimelineMutationLocked } from "../../lib/layout-timeline-preview-lock.js";
import { captureEditorSession, isCurrentEditorSession, useEditorStore } from "../../stores/editor-store.js";
import { prepareLayoutForGuestEnquiry } from "./send-layout-flow.js";

// ---------------------------------------------------------------------------
// A press of Send, for each place a guest can press it: the desk's panel, the
// phone's top bar and the newer chrome's Send sheet.
//
// The events team works from the saved layout, so Send saves it first and then
// asks for the guest's details. When that save did not go through, the form
// stayed closed and the button went back to its first words, with nothing said
// about sending, as if the press had done nothing. What stopped it is now held
// for the button to say beside itself, until the next press.
// ---------------------------------------------------------------------------

export type SendReadiness =
  | { readonly ready: true }
  /** `because` is null when another layout is open by now: there is nothing to say about the one left. */
  | { readonly ready: false; readonly because: string | null };

export async function readyToSend(configId: string): Promise<SendReadiness> {
  const session = captureEditorSession();
  const ready = await prepareLayoutForGuestEnquiry(configId).catch(() => false);
  if (!isCurrentEditorSession(session)) return { ready: false, because: null };
  return ready ? { ready: true } : { ready: false, because: whyNotSent() };
}

/** What stands in the way, from the store as the save left it. */
function whyNotSent(): string {
  if (isLayoutTimelineMutationLocked()) return "Not sent yet: leave the preview first, then send again.";
  const { saveConflict, isOnline, keptOnDevice, saveError } = useEditorStore.getState();
  if (saveConflict !== null) {
    return "Not sent yet: someone else's change to this layout was saved first. Settle that, then send again.";
  }
  if (!isOnline) {
    return keptOnDevice
      ? "Not sent yet: you are offline. Your changes are kept on this device. Send again once you are back online."
      : "Not sent yet: you are offline. Keep this page open, and send again once you are back online.";
  }
  if (saveError !== null) return "Not sent yet: your last changes could not be saved. Send again once they are.";
  return "Not sent yet: your last changes are still being saved. Send again in a moment.";
}

export interface SendPress {
  /** The layout is being readied. */
  readonly preparing: boolean;
  /** What stopped the last press on the open layout, in words; null for nothing. */
  readonly stoppedBy: string | null;
  readonly press: (configId: string) => void;
}

/** `onReady` runs once the layout can go, while the button is still on the page. */
export function useSendPress(onReady: () => void): SendPress {
  const openLayout = useEditorStore((state) => state.configId);
  const [preparing, setPreparing] = useState(false);
  const [stopped, setStopped] = useState<{ readonly configId: string; readonly because: string } | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const press = (configId: string): void => {
    setPreparing(true);
    setStopped(null);
    void readyToSend(configId).then((send) => {
      if (!mounted.current) return;
      setPreparing(false);
      if (send.ready) onReady();
      else if (send.because !== null) setStopped({ configId, because: send.because });
    });
  };
  return { preparing, stoppedBy: stopped !== null && stopped.configId === openLayout ? stopped.because : null, press };
}
