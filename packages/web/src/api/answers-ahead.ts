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
// person, within ANSWER_AHEAD_MS of the press; after that it is let go. So is
// whatever the last press left at the next one, and at any change sent through
// the client: what was read before a change is not shown after it. A question
// that failed ahead is asked again by the page, which then says what went
// wrong itself.
// ---------------------------------------------------------------------------

/** How long after the press its answers may still be handed over. */
export const ANSWER_AHEAD_MS = 5_000;

/** An answer, and the sign-in it was given to. */
export interface Answered {
  readonly askedWith: string | null;
  readonly response: Response;
}

const ahead = new Map<string, Promise<Answered | null>>();
let lettingGo: ReturnType<typeof setTimeout> | undefined;

export function forgetAnswersAhead(): void {
  clearTimeout(lettingGo);
  ahead.clear();
}

/** Asks these paths for the page being opened, in place of any asked before. */
export function askAhead(paths: readonly string[], send: (path: string) => Promise<Answered>): void {
  forgetAnswersAhead();
  addAhead(paths, send);
  lettingGo = setTimeout(forgetAnswersAhead, ANSWER_AHEAD_MS);
}

/** Asks these too, for the same page. */
export function addAhead(paths: readonly string[], send: (path: string) => Promise<Answered>): void {
  for (const path of paths) {
    ahead.set(path, send(path).then((answered) => (answered.response.ok ? answered : null), () => null));
  }
}

/** A look at an answer that leaves it for the page: its body, or undefined. */
export async function peekAhead(path: string): Promise<unknown> {
  const answered = await ahead.get(path);
  if (answered === undefined || answered === null || answered.response.bodyUsed) return undefined;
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

/** The answer to this question if it was asked ahead by the same person, or
 *  null: then the page asks it itself. */
export async function takeAhead(path: string, askingWith: string | null, signal?: AbortSignal): Promise<Response | null> {
  const asked = ahead.get(path);
  if (asked === undefined) return null;
  ahead.delete(path);
  const answered = await untilStopped(asked, signal);
  return answered !== null && answered.askedWith === askingWith ? answered.response : null;
}
