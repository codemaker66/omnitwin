import type { AnsweredSince, RepliesSeen, SentEmail } from "@omnitwin/types";
import type { DayReading } from "./reply-letter.js";

// ---------------------------------------------------------------------------
// A reply to an enquiry that has not gone yet, as desk-words.ts keeps it
// (T-1025). The letter an enquiry opens with is written by rules and is not
// kept: it is made again from what the venue holds each time. It is kept from
// the moment somebody changes a word of it, or presses Send.
//
// One letter has one key. The key stays while the words do, so that a press
// after an answer that never came is the same letter and never a second one;
// other words are another letter, with a key of their own.
// ---------------------------------------------------------------------------

/** What an earlier press of a letter came to. */
export type EarlierPress =
  | null
  /** No answer came, so nobody can tell yet whether it went. */
  | "unanswered"
  /** So it was, and the words have been changed since. */
  | "changed"
  /** It is kept with the enquiry, and this is what is known of its email. */
  | { readonly replyId: string; readonly email: SentEmail };

export interface ReplyWords {
  readonly enquiryId: string;
  /** Whose enquiry, as the list of replies not sent names it. */
  readonly title: string;
  readonly subject: string;
  readonly body: string;
  /** A person has changed the words: no rule writes over them. */
  readonly touched: boolean;
  /** The Diary's answer that the letter speaks of; null when it says nothing of the day. */
  readonly said: DayReading | null;
  /** When a press last asked the Diary again and got no answer: the next press sends the letter without. */
  readonly checkedAtMs: number | null;
  /** What this page knew of the enquiry's answers when the letter was made. */
  readonly seen: RepliesSeen;
  readonly clientKey: string;
  /** A press on its way: the Diary is read once more, or the letter is with the API. */
  readonly step: "diary" | "email" | null;
  readonly earlier: EarlierPress;
  /** What the last press was stopped for: the enquiry was answered in the meantime. */
  readonly since: AnsweredSince | null;
}

/** Whether these words would be lost with the page, or their letter may still not have gone. */
export function isReplyUnsent({ touched, step, earlier }: ReplyWords): boolean {
  if (step !== null) return true;
  // One whose email is on its way is with the venue's records, not on this page alone.
  if (earlier !== null && typeof earlier === "object") return earlier.email.state === "not_sent" || earlier.email.state === "unknown";
  return touched || earlier !== null;
}

/** What is left to keep once a press has sent nothing: a letter nobody touched is written again instead. */
export function worthKeeping(words: ReplyWords): ReplyWords | null {
  return words.touched || words.earlier !== null || words.since !== null ? words : null;
}

/** An earlier press, once the words are not what was pressed. */
function earlierOnceChanged(earlier: EarlierPress): EarlierPress {
  if (earlier === null) return null;
  return typeof earlier === "object" && earlier.email.state === "not_sent" ? null : "changed";
}

/** The letter with a person's words in it. `key` is its own from here on, if it has been pressed before. */
export function reworded(words: ReplyWords, change: { readonly subject?: string; readonly body?: string }, key: string): ReplyWords {
  // A subject is one line: what a paste brings besides is let go.
  const subject = (change.subject ?? words.subject).replace(/\p{Cc}+/gu, " ");
  const body = change.body ?? words.body;
  if (subject === words.subject && body === words.body) return words;
  return {
    ...words, subject, body, touched: true,
    clientKey: words.earlier === null ? words.clientKey : key,
    earlier: earlierOnceChanged(words.earlier),
  };
}
