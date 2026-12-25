// ---------------------------------------------------------------------------
// Answers asked for as a link goes down, for the page that link opens.
//
// A page asks for its data once it is on the screen. On a phone that is a
// quarter of a second after the press, and the answer takes as long again.
// These are the page's own first questions, asked in that quarter of a second
// (lib/staff-questions-ahead.ts says which) and handed to the page as it asks
// the same thing (api/client.ts).
//
// Nothing here is a cache. An answer is handed over once, to the same signed-in
// person, within ANSWER_KEEPS_MS of its coming: long enough for the page's code
// to follow it on a slow line, and short, because the page writes down the time
// it was handed over as the time it read ("Updated 14:02"). Everything a press left is let go at the next press, at any
// change made here (through the client or over the Diary's own line), and
// whenever that line comes up or tells of a colleague's change: a page that
// listens takes its reading from then on as everything there is. A question
// that failed ahead is asked again by the page, which then says what went
// wrong itself. Only "too many requests" is handed over as it is: asking again
// at once would make it worse.
// ---------------------------------------------------------------------------

/** How long after it came an answer may still be handed over. */
export const ANSWER_KEEPS_MS = 4_000;
/** How long after the press its questions are still waited for. */
export const ANSWER_AHEAD_MS = 5_000;

/** An answer, and the sign-in it was given to. */
export interface Answered {
  readonly askedWith: string | null;
  readonly response: Response;
}
interface Kept extends Answered { readonly cameAtMs: number }

/** Asks more of the page being opened, once an answer has said what to ask. */
export type AskMore = (paths: readonly string[]) => void;

const isAnAnswer = ({ ok, status }: Response): boolean => ok || status === 429;

let ahead = new Map<string, Promise<Kept | null>>();
let lettingGo: ReturnType<typeof setTimeout> | undefined;

export function forgetAnswersAhead(): void {
  clearTimeout(lettingGo);
  ahead = new Map();
}

/** Asks these paths for the page being opened, in place of any asked before.
 *  What it hands back asks for more of the same page, and nothing once this
 *  press's answers have been let go: nothing would let go of those. */
export function askAhead(paths: readonly string[], send: (path: string) => Promise<Answered>): AskMore {
  forgetAnswersAhead();
  const forThisPress = ahead;
  const ask: AskMore = (more) => {
    if (ahead !== forThisPress) return;
    for (const path of more) {
      forThisPress.set(path, send(path).then((answered) => (isAnAnswer(answered.response) ? { ...answered, cameAtMs: Date.now() } : null), () => null));
    }
  };
  ask(paths);
  lettingGo = setTimeout(forgetAnswersAhead, ANSWER_AHEAD_MS);
  return ask;
}

/** A look at an answer that leaves it for the page: its body, or undefined for
 *  a refusal and when the answers have been let go in the meantime. */
export async function peekAhead(path: string): Promise<unknown> {
  const forThisPress = ahead;
  const answered = await forThisPress.get(path);
  if (ahead !== forThisPress || answered === undefined || answered === null || !answered.response.ok || answered.response.bodyUsed) return undefined;
  return answered.response.clone().json().catch(() => undefined);
}

/** Settles as the answer does, or fails as a stopped request does. */
function untilStopped<T>(answer: Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal === undefined) return answer;
  return new Promise((resolve, reject) => {
    const stop = (): void => { reject(signal.reason instanceof Error ? signal.reason : new DOMException("Stopped", "AbortError")); };
    if (signal.aborted) { stop(); return; }
    signal.addEventListener("abort", stop, { once: true });
    void answer.then(resolve, reject).finally(() => { signal.removeEventListener("abort", stop); });
  });
}

/** Whether an answer has only just come. One the device's clock puts in the
 *  future (the clock was set back since) has not. */
function isNew({ cameAtMs }: Kept): boolean {
  const age = Date.now() - cameAtMs;
  return age >= 0 && age <= ANSWER_KEEPS_MS;
}

/** The answer to this question if it was asked ahead by the same person and
 *  has only just come, or null: then the page asks it itself. */
export async function takeAhead(path: string, askingWith: string | null, signal?: AbortSignal): Promise<Response | null> {
  const asked = ahead.get(path);
  if (asked === undefined) return null;
  ahead.delete(path);
  const answered = await untilStopped(asked, signal);
  return answered !== null && answered.askedWith === askingWith && isNew(answered) ? answered.response : null;
}
