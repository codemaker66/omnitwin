import { changedOnTheDay, type AnsweredSince, type SentEmail, type SentEnquiryReply } from "@omnitwin/types";
import { ApiError } from "../../../api/client.js";
import { replyHeldBack, sendEnquiryReply } from "../../../api/enquiries.js";
import { saveMayHaveLanded } from "../../../lib/may-have-landed.js";
import { keepWords, recallWords } from "../desk-words.js";
import { refusedSaid } from "./letters-said.js";
import { DAY_READ_AGAIN_MS, type DayReading } from "./reply-letter.js";
import { worthKeeping, type ReplyWords } from "./reply-words.js";

// ---------------------------------------------------------------------------
// One press of Send, from the press to what is known of it (T-1025).
//
// It goes by the kept words and by nothing on the page, so whoever goes on to
// the next enquiry leaves it to finish. A letter that speaks of the Diary has
// the day read once more when what it says is more than two minutes old: if
// that has changed, nothing is sent and the person is told what changed. Their
// words are theirs, and are never put right for them.
// ---------------------------------------------------------------------------

export interface LetterPress {
  /** Whose words they are. */
  readonly person: string;
  readonly letter: ReplyWords;
  /** The newest answer of the Diary that the page holds, for the day the letter speaks of. */
  readonly pageDay: DayReading | null;
  readonly askedRoomId: string | null;
  readonly readDay: (iso: string) => Promise<DayReading>;
}

export type PressEnd =
  /** The API has kept the letter. `email` is what is known of its going. */
  | { readonly kind: "kept"; readonly sent: SentEnquiryReply; readonly email: SentEmail }
  /** The Diary has changed since the letter was written. */
  | { readonly kind: "day_changed"; readonly changed: string; readonly latest: DayReading }
  | { readonly kind: "day_unread" }
  /** Somebody answered the enquiry in the meantime. `unsure`: an earlier press of this letter may have gone all the same. */
  | { readonly kind: "since"; readonly since: AnsweredSince; readonly unsure: boolean }
  | { readonly kind: "unanswered" }
  | { readonly kind: "refused"; readonly says: string };

export async function pressSend({ person, letter, pageDay, askedRoomId, readDay }: LetterPress): Promise<PressEnd> {
  const { enquiryId, said } = letter;
  const start = (words: ReplyWords): void => { keepWords(person, "reply", enquiryId, words); };
  /** Words let go meanwhile, by signing out, stay gone. */
  const settle = (words: ReplyWords | null): void => {
    if (recallWords(person, "reply", enquiryId) !== null) keepWords(person, "reply", enquiryId, words);
  };

  let going = { ...letter, step: null };
  if (said !== null) {
    let latest = pageDay !== null && pageDay.day.iso === said.day.iso && pageDay.readAtMs > said.readAtMs ? pageDay : said;
    if (Date.now() - Math.max(latest.readAtMs, letter.checkedAtMs ?? 0) > DAY_READ_AGAIN_MS) {
      start({ ...going, step: "diary" });
      try {
        latest = await readDay(said.day.iso);
      } catch {
        settle(worthKeeping({ ...going, checkedAtMs: Date.now() }));
        return { kind: "day_unread" };
      }
      // Signed out while it was read: nothing goes in their name.
      if (recallWords(person, "reply", enquiryId) === null) return { kind: "day_unread" };
    }
    const changed = changedOnTheDay(said.day, latest.day, askedRoomId);
    if (changed !== null) {
      settle(worthKeeping({ ...going, said: latest }));
      return { kind: "day_changed", changed, latest };
    }
    going = { ...going, said: latest };
  }

  // They were told who answered in the meantime, and pressed knowing it.
  const { since } = letter;
  going = { ...going, since: null };
  start({ ...going, step: "email" });
  try {
    const { clientKey, subject, body, seen } = going;
    const sent = await sendEnquiryReply(enquiryId, { clientKey, subject, body, seen });
    const { id: replyId, email } = sent.reply;
    settle(email.state === "sent" ? null : { ...going, earlier: { replyId, email } });
    return { kind: "kept", sent, email };
  } catch (error) {
    const held = replyHeldBack(error);
    if (held?.code === "ENQUIRY_ANSWERED_SINCE") {
      // The API knows what became of an earlier press of this letter, but for one that nobody can tell of.
      const { since: answered, seen: nowSeen, mayHaveGone: unsure } = held;
      settle({ ...going, earlier: unsure ? going.earlier ?? "unanswered" : null, since: answered, seen: nowSeen });
      return { kind: "since", since: answered, unsure };
    }
    if (held !== null) {
      settle({ ...going, earlier: null, clientKey: crypto.randomUUID() });
      return { kind: "refused", says: held.error };
    }
    if (!(error instanceof ApiError) || saveMayHaveLanded(error)) {
      settle({ ...going, earlier: "unanswered" });
      return { kind: "unanswered" };
    }
    settle(worthKeeping({ ...going, since }));
    return { kind: "refused", says: refusedSaid(error, letter.earlier) };
  }
}
