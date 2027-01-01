import type { SentEmail } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { WATCH_AGAIN_MS, WATCH_AT_MOST } from "./use-watched-read.js";

// ---------------------------------------------------------------------------
// What becomes of an email that was still on its way when its press was
// answered (T-1025). While its enquiry is open the panel reads it and says it.
// Once the person has gone on to something else nobody would: this waits for
// it then, for as long as the API needs to know, and says it by a notice.
// ---------------------------------------------------------------------------

/** The waits of this page, by what each waits for: one for each letter or decision, the latest press's. */
const waits = new Map<string, object>();

export interface EmailWait {
  /** The letter, or the decision. */
  readonly of: string;
  /** Whether its enquiry is open on the desk, where the panel says what became of it. */
  readonly isOpen: () => boolean;
  /** What is known of it now; null when nothing is left to say of it. */
  readonly read: () => Promise<SentEmail | null>;
  /** What became of it, for somebody whose panel does not say so; null when that is not known after all that time. */
  readonly tell: (email: SentEmail | null) => void;
}

const passed = (ms: number): Promise<void> => new Promise((resolve) => { window.setTimeout(resolve, ms); });

/** Waits for an email that is on its way, and tells what became of it, once, where no panel has said it. */
export async function waitForEmail({ of, isOpen, read, tell }: EmailWait): Promise<void> {
  const mine = {};
  waits.set(of, mine);
  const over = (): boolean => waits.get(of) !== mine;
  // One turn more than the panel takes: by then the API knows what became of it.
  for (let turn = 0; turn <= WATCH_AT_MOST; turn += 1) {
    await passed(WATCH_AGAIN_MS);
    if (over()) return;
    if (isOpen()) continue;
    try {
      const email = await read();
      if (over()) return;
      if (email !== null && email.state === "going") continue;
      // Opened while it was read: the panel says it.
      if (email !== null && isOpen()) continue;
      waits.delete(of);
      if (email !== null) tell(email);
      return;
    } catch (error) {
      if (over()) return;
      // Not theirs to read any more, or gone with its enquiry: there is nothing to tell them of.
      if (error instanceof ApiError && (error.status === 403 || error.status === 404)) {
        waits.delete(of);
        return;
      }
    }
  }
  if (over()) return;
  waits.delete(of);
  if (!isOpen()) tell(null);
}

/** What became of it is said where the person is: nobody waits for it any more. */
export function emailSaid(of: string): void {
  waits.delete(of);
}

/** For tests: the waits of a page that has gone. */
export function forgetEmailWaits(): void {
  waits.clear();
}
