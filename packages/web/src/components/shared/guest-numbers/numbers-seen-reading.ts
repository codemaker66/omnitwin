import type { NumbersSeen } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { getNumbersSeen } from "../../../api/numbers-seen.js";
import { answeredWithin } from "../../../lib/device-answer.js";

// ---------------------------------------------------------------------------
// The reading of who knows an event's guest numbers: as its day opens, again
// each minute, and after a press that had no answer (T-1160).
// ---------------------------------------------------------------------------

export interface Shown {
  readonly seen: NumbersSeen;
  /** The numbers were changed here since it was read: the floor is asked anew, and no more is known of it. */
  readonly moved: boolean;
}
/** An account that reads nothing of it, or an API from before it: the form stands alone. */
export const NOT_THERE_FOR_THEM = "not there";
export type Read = Shown | typeof NOT_THERE_FOR_THEM;

export async function readSeen(eventId: string, signal?: AbortSignal): Promise<Read> {
  try {
    return { seen: await getNumbersSeen(eventId, signal), moved: false };
  } catch (failure) {
    if (failure instanceof ApiError && (failure.status === 403 || failure.status === 404)) return NOT_THERE_FOR_THEM;
    throw failure;
  }
}

const READ_LIMIT_MS = 15_000;

/** As it stands, or null when it cannot be read in time. */
export async function readNow(eventId: string): Promise<NumbersSeen | null> {
  const now = await answeredWithin(readSeen(eventId).catch(() => null), READ_LIMIT_MS);
  return now.answered && now.value !== null && now.value !== NOT_THERE_FOR_THEM ? now.value.seen : null;
}
