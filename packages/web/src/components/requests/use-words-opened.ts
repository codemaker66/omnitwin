import { useCallback, useState } from "react";
import { markReceipt } from "../../api/conversations.js";
import { answeredWithin } from "../../lib/device-answer.js";

// ---------------------------------------------------------------------------
// "Seen", under words of a client's that nobody at the venue had opened
// (T-1117). It is the read mark of the message itself, the one that opening the
// conversation leaves, and no step of the request: the two cannot disagree
// about what has been read. The list is read again after it, and the request
// then leaves the board by itself, for every colleague.
// ---------------------------------------------------------------------------

/** As long as any press on a request waits for its answer. */
export const OPENED_ANSWER_MS = 25_000;

export interface WordsOpened {
  /** The press is on its way. */
  readonly noting: boolean;
  /** The last press may not have been saved: pressing again is safe. */
  readonly failed: boolean;
  /** These words, and every one before them, have been read. */
  readonly note: (messageId: string) => void;
}

export function useWordsOpened(readAgain: () => Promise<void>): WordsOpened {
  const [noting, setNoting] = useState(false);
  const [failed, setFailed] = useState(false);
  const note = useCallback((messageId: string): void => {
    setNoting(true);
    setFailed(false);
    void answeredWithin(markReceipt(messageId, { mark: "read" }), OPENED_ANSWER_MS)
      .then((answer) => {
        if (!answer.answered) throw new Error("No answer came.");
        return readAgain();
      })
      .catch(() => { setFailed(true); })
      .finally(() => { setNoting(false); });
  }, [readAgain]);
  return { noting, failed, note };
}
