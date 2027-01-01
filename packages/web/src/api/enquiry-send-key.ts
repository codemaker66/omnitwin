import { z } from "zod";
import { newOperationId } from "../lib/operation-id.js";

// ---------------------------------------------------------------------------
// The key a Send of a public enquiry carries (Idempotency-Key).
//
// An answer can be lost after the API has kept the enquiry. The person is told
// that nobody can say whether it arrived, and may send it again; the same
// words then carry the key they had, and the API answers with the enquiry it
// already has (packages/api services/enquiry-send-key.ts). Other words are
// another enquiry, with a key of their own, and so are the same words sent
// again once they have arrived.
//
// A Send with no answer is remembered for as long as the tab is open, so that
// a page loaded again still sends it once: its key and a digest of its words,
// never the words. Where the browser refuses its storage it is remembered
// until the page goes.
// ---------------------------------------------------------------------------

const STORE_KEY = "venviewer_enquiry_sends";
/** The most Sends remembered; the oldest goes first. */
const MOST_KEPT = 20;

const UnheardSchema = z.array(z.object({ of: z.string(), key: z.uuid() }));
type Unheard = z.infer<typeof UnheardSchema>;

/** Sends with no answer yet, newest first; null until first asked for. */
let unheard: Unheard | null = null;

function remembered(): Unheard {
  if (unheard !== null) return unheard;
  try {
    const stored = UnheardSchema.safeParse(JSON.parse(window.sessionStorage.getItem(STORE_KEY) ?? "[]"));
    unheard = stored.success ? stored.data : [];
  } catch {
    unheard = [];
  }
  return unheard;
}

function remember(sends: Unheard): void {
  unheard = sends.slice(0, MOST_KEPT);
  try {
    if (unheard.length === 0) window.sessionStorage.removeItem(STORE_KEY);
    else window.sessionStorage.setItem(STORE_KEY, JSON.stringify(unheard));
  } catch {
    // Best effort: this page still remembers it.
  }
}

/** What a page sends beside the person's words: it differs at every press. */
const NOT_THEIR_WORDS: ReadonlySet<string> = new Set(["trap", "openMs", "attribution", "engagement"]);

/** FNV-1a over the UTF-16 units, from two starts. It only tells one Send of
 *  this tab from another: the API compares the words themselves. */
function digestOf(words: string): string {
  let one = 0x811c9dc5;
  let two = 0x9dc5811c;
  for (let i = 0; i < words.length; i += 1) {
    const unit = words.charCodeAt(i);
    one = Math.imul(one ^ unit, 0x01000193);
    two = Math.imul(two ^ unit, 0x01000193);
  }
  return `${(one >>> 0).toString(16).padStart(8, "0")}${(two >>> 0).toString(16).padStart(8, "0")}`;
}

export interface EnquirySend {
  readonly key: string;
  /** The API has it: the same words sent again are another enquiry. */
  readonly arrived: () => void;
  /** The API refused this Send, and keeps nothing it refuses. */
  readonly refused: () => void;
  /** No answer: it may have arrived. */
  readonly unanswered: () => void;
}

/** The key for these words, as they are sent now, and what became of the Send. */
export function enquirySend(input: Readonly<Record<string, unknown>>): EnquirySend {
  const of = digestOf(JSON.stringify(input, (name, value: unknown) => NOT_THEIR_WORDS.has(name) ? undefined : value));
  const earlier = remembered().find((send) => send.of === of);
  const key = earlier?.key ?? newOperationId();
  const forget = (): void => { remember(remembered().filter((send) => send.key !== key)); };
  const keep = (): void => { remember([{ of, key }, ...remembered().filter((send) => send.key !== key)]); };
  // Before the answer: a page closed and opened now knows no more than that it may have arrived.
  keep();
  return {
    key,
    arrived: forget,
    // A refusal says nothing of the Send before it, which had no answer.
    refused: earlier === undefined ? forget : keep,
    unanswered: keep,
  };
}

/** Forgets every Send, as a page opened in a new tab does. */
export function _forgetEnquirySendsForTests(): void {
  unheard = null;
  window.sessionStorage.removeItem(STORE_KEY);
}

/** Forgets what this page holds and keeps what the tab stores, as a page loaded again does. */
export function _loadPageAgainForTests(): void {
  unheard = null;
}
