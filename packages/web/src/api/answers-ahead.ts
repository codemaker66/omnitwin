// ---------------------------------------------------------------------------
// Answers asked for as a link goes down, for the page that link opens.
//
// A page asks for its data once it is on the screen. On a phone that is a
// quarter of a second after the press, and the answer takes as long again.
// These are the page's own first questions, asked in that quarter of a second
// (lib/staff-questions-ahead.ts says which) and handed to the page as it asks
// the same thing (api/client.ts; an event's sheet asks by itself, with aheadOr).
//
// Nothing here is a cache. An answer is handed over once, to the same signed-in
// person, within ANSWER_KEEPS_MS of its coming: long enough for the page's code
// to follow it on a slow line, and short, because the page writes down the time
// it was handed over as the time it read ("Updated 14:02"). Everything a press
// left is let go at the next press, at any change made here (through the client
// or over the Diary's own line), and whenever that line comes up or tells of a
// colleague's change: a page that listens takes its reading from then on as
// everything there is. A question that failed ahead is asked again by the page,
// which then says what went wrong itself. Only "too many requests" is handed
// over as it is: asking again at once would make it worse.
// ---------------------------------------------------------------------------

import { untilStopped } from "./reading-limit.js";

/** How long after it came an answer may still be handed over. */
export const ANSWER_KEEPS_MS = 4_000;
/** How long after the press its questions are still waited for. */
export const ANSWER_AHEAD_MS = 5_000;

/** An answer, and the sign-in it was given to. */
export interface Answered {
  readonly askedWith: string | null;
  readonly response: Response;
}
interface Kept extends Answered {
  readonly cameAtMs: number;
  /** All that it says, once that is here. */
  words: string | null;
  /** Reads no further ahead. What is still to come is its page's to read, and
   *  the line is let go when the page lets go of it. */
  readonly readNoFurther: () => void;
}

/** Asks more of the page being opened, once an answer has said what to ask. */
export type AskMore = (paths: readonly string[]) => void;

const isAnAnswer = ({ ok, status }: Response): boolean => ok || status === 429;

/** Keeps an answer and reads what it says as that comes. A page that takes it
 *  then has it in the same breath, before the browser draws the page. Read
 *  from the line it comes a task or two later, and the browser first lays out
 *  and paints the page with nothing in it. */
function keep(answered: Answered): Kept {
  const pieces = answered.response.clone().body?.getReader();
  const kept: Kept = {
    ...answered, cameAtMs: Date.now(), words: null,
    readNoFurther: () => { pieces?.cancel().catch(() => undefined); },
  };
  if (pieces !== undefined) wordsOf(pieces).then((words) => { kept.words = words; }, () => undefined);
  return kept;
}
async function wordsOf(pieces: ReadableStreamDefaultReader<Uint8Array>): Promise<string> {
  const letters = new TextDecoder();
  let words = "";
  for (;;) {
    const { done, value } = await pieces.read();
    if (done) return words + letters.decode();
    words += letters.decode(value, { stream: true });
  }
}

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
      forThisPress.set(path, send(path).then((answered) => (isAnAnswer(answered.response) ? keep(answered) : null), () => null));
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
  if (answered === null || answered.askedWith !== askingWith || !isNew(answered)) return null;
  const { response, words } = answered;
  if (words !== null && words !== "") return new Response(words, response);
  answered.readNoFurther();
  return response;
}

/** The same for a page that asks by itself and not through the client: the
 *  answer that came ahead, or what `ask` brings, asked at once where nothing
 *  was asked ahead. */
export async function aheadOr(path: string, askingWith: string | null, signal: AbortSignal | undefined, ask: () => Promise<Response>): Promise<Response> {
  if (!ahead.has(path)) return ask();
  return await takeAhead(path, askingWith, signal) ?? ask();
}
