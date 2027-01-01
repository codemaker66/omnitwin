import { useCallback, useEffect, useRef, useState } from "react";
import { isTheirs, personHere } from "../../../lib/kept-work.js";
import { listPendingProgress, QUEUE_RETRY_MS, type QueuedProgressOp } from "../../../lib/progress-sync-queue.js";
import { sendSheetTicks, tickName } from "../../../lib/sheet-tick-sender.js";
import { useAuthStore } from "../../../stores/auth-store.js";

// ---------------------------------------------------------------------------
// The setup sheets' checks go out from the Day Board too.
//
// A hallkeeper checks a room off in a dead spot, closes the sheet and stands
// at the board: until a sheet was opened again nothing would send what waits,
// and the board, and everybody else's, would read the room as rows short. So
// the board sends as an open sheet does and by the same sender
// (lib/sheet-tick-sender.ts): when it opens, when its author signs in, when the
// connection is back, when it is shown again, and every QUEUE_RETRY_MS while
// any of theirs waits. The line under a slot's sheet ("12 of 43 checked") is
// read again as they land (DayBoardSlotDetail.tsx).
//
// The board tells nobody of single checks. One that its author has to be asked
// about, or that can never go, stays in the queue as it was, for its own sheet,
// and is not tried again from here.
// ---------------------------------------------------------------------------

/** Sends what the person signed in has waiting for any setup sheet, for as
 *  long as the board is open. */
export function useSheetTickSending(): void {
  const personId = useAuthStore((state) => state.user?.id ?? null);
  const [waiting, setWaiting] = useState(false);
  // The sheets this board is sending now, and the checks that wait for their own sheet.
  const sending = useRef(new Set<string>());
  const forTheirSheet = useRef(new Set<string>());

  /** What waits and can go from here, by sheet. */
  const listed = useCallback(async (): Promise<ReadonlyMap<string, readonly QueuedProgressOp[]>> => {
    const sheets = new Map<string, QueuedProgressOp[]>();
    // A device that cannot say what it holds is asked again when the board next sends.
    for (const op of await listPendingProgress().catch(() => [])) {
      // A check from before checks kept their event is its own open sheet's.
      if (!isTheirs(op, personId) || op.eventId === undefined || forTheirSheet.current.has(tickName(op))) continue;
      sheets.set(op.configId, [...(sheets.get(op.configId) ?? []), op]);
    }
    if (personHere() === personId) setWaiting(sheets.size > 0);
    return sheets;
  }, [personId]);

  const send = useCallback((): void => {
    void listed().then((sheets) => {
      for (const [configId, ops] of sheets) {
        if (sending.current.has(configId)) continue;
        sending.current.add(configId);
        void sendSheetTicks(configId, ops, {
          untaggedEventId: null,
          stays: (op) => { forTheirSheet.current.add(tickName(op)); },
        }).then(() => {
          sending.current.delete(configId);
          return listed();
        });
      }
    });
  }, [listed]);

  useEffect(() => {
    send();
    const onShown = (): void => { if (document.visibilityState === "visible") send(); };
    window.addEventListener("online", send);
    document.addEventListener("visibilitychange", onShown);
    return () => {
      window.removeEventListener("online", send);
      document.removeEventListener("visibilitychange", onShown);
    };
  }, [send]);

  // A check queued on a server blip sees no connection come back: the beat is what sends it.
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(send, QUEUE_RETRY_MS);
    return () => { window.clearInterval(timer); };
  }, [waiting, send]);
}
