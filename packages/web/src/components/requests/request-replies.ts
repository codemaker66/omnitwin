import { summariseRequest, type VenueRequest } from "@omnitwin/types";
import { unsentWords } from "../../lib/unsent-words.js";
import { mintRequestKey, type ReplayNotice } from "./requests-context.js";

// ---------------------------------------------------------------------------
// What a person has written on a request's card and not yet sent with an
// outcome, and what they are still to be told of answers that did not go.
// Closing the slot, turning to another day and leaving the board all take the
// card away, and none of them may take the words, so they are kept under their
// person and the venue for as long as the page lives (lib/unsent-words.ts).
// They go when the house has them, or when the press that carries them is kept
// on this device to be sent.
//
// A request that has left the board has no card to give the words back on. So
// what it was about is kept beside them, and the notice that says that they
// were not sent, and gives them, is kept here too: it outlives the board, and
// where it holds the only copy it counts as words not sent, until it is put
// away.
// ---------------------------------------------------------------------------

/** What a request is called when it has no card any more, and its booking. */
export interface RequestAbout {
  readonly summary: string;
  readonly bookingId: string | null;
}

export interface KeptReply extends RequestAbout {
  readonly words: string;
}

export interface KeptAnswers {
  /** What is written on each card, by request id. */
  readonly replies: ReadonlyMap<string, KeptReply>;
  /** What the person is to be told, oldest first. */
  readonly notices: readonly ReplayNotice[];
}

const NOTHING_KEPT: KeptAnswers = { replies: new Map(), notices: [] };

/** By venue. */
export const requestAnswers = unsentWords<KeptAnswers>(
  ({ replies, notices }) => [...replies.values()].filter((reply) => reply.words.trim() !== "").length
    + notices.filter((notice) => notice.onlyCopy === true).length,
  (count) => (count === 1 ? "an answer to a request" : `${String(count)} answers to requests`),
);

function change(person: string, venueId: string, next: (kept: KeptAnswers) => KeptAnswers): void {
  requestAnswers.change(person, venueId, (current) => {
    const kept = next(current ?? NOTHING_KEPT);
    return kept.replies.size === 0 && kept.notices.length === 0 ? null : kept;
  });
}

function without(replies: KeptAnswers["replies"], requestId: string): KeptAnswers["replies"] {
  return new Map([...replies].filter(([id]) => id !== requestId));
}

export function aboutRequest(request: Pick<VenueRequest, "kind" | "quantity" | "bookingId">): RequestAbout {
  return { summary: summariseRequest({ kind: request.kind, quantity: request.quantity }), bookingId: request.bookingId };
}

/** Keeps what is written on a request's card, as it is typed. */
export function keepReply(person: string, request: VenueRequest, words: string): void {
  change(person, request.venueId, ({ replies, notices }) => ({
    replies: words === "" ? without(replies, request.id) : new Map(replies).set(request.id, { ...aboutRequest(request), words }),
    notices,
  }));
}

export function forgetReply(person: string, venueId: string, requestId: string): void {
  change(person, venueId, (kept) => (kept.replies.has(requestId) ? { ...kept, replies: without(kept.replies, requestId) } : kept));
}

/** What was written, for a person who can no longer send it from its card. */
function wroteWords(words: string): string {
  return `What you wrote: “${words.trim()}”`;
}

/** An answer is being pressed again: what was said of the one before it on this
 *  request is over. Words that only a notice holds are kept until it is put away. */
export function answerAgain(person: string, venueId: string, requestId: string): void {
  change(person, venueId, (kept) => ({
    ...kept,
    notices: kept.notices.filter((notice) => notice.requestId !== requestId || notice.onlyCopy === true),
  }));
}

/** Says that a step was not sent. The words that went with it are given, and
 *  put back on its card too, unless something else has been written there
 *  since: then the notice holds the only copy of them. */
export function sayNotSent(person: string, venueId: string, said: ReplayNotice, reply: KeptReply | null): void {
  change(person, venueId, ({ replies, notices }) => {
    const others = notices.filter((notice) => notice.id !== said.id);
    if (reply === null) return { replies, notices: [...others, said] };
    const onCard = replies.get(said.requestId) ?? reply;
    const notice: ReplayNotice = { ...said, message: `${said.message} ${wroteWords(reply.words)}` };
    return {
      replies: new Map(replies).set(said.requestId, onCard),
      notices: [...others, onCard.words.trim() === reply.words.trim() ? notice : { ...notice, onlyCopy: true }],
    };
  });
}

/** For a request that has no card any more: what was written on it and not
 *  sent is said, and so is a step of theirs that was refused meanwhile, in the
 *  words of `refusal`. */
export function sayWithoutCard(person: string, venueId: string, requestId: string, about: RequestAbout, refusal: string | null): void {
  change(person, venueId, (kept) => {
    const reply = kept.replies.get(requestId);
    if (reply === undefined && refusal === null) return kept;
    const replies = without(kept.replies, requestId);
    const words = reply?.words.trim() ?? "";
    if (words === "" && refusal === null) return { ...kept, replies };
    const wrote = wroteWords(words);
    // A step refused a moment ago may have given these very words already.
    const said = words === "" ? undefined : kept.notices.find((notice) => notice.requestId === requestId && notice.message.includes(wrote));
    if (said !== undefined) {
      return { replies, notices: kept.notices.map((notice): ReplayNotice => (notice === said ? { ...notice, onlyCopy: true } : notice)) };
    }
    const message = refusal ?? `${about.summary} is no longer on the board, so what you had written was not sent.`;
    const notice: ReplayNotice = { id: mintRequestKey(), bookingId: about.bookingId, requestId, message };
    return { replies, notices: [...kept.notices, words === "" ? notice : { ...notice, message: `${message} ${wrote}`, onlyCopy: true }] };
  });
}

/** The person has read it and put it away. */
export function putAwayNotice(person: string, venueId: string, noticeId: string): void {
  change(person, venueId, (kept) => ({ ...kept, notices: kept.notices.filter((notice) => notice.id !== noticeId) }));
}
