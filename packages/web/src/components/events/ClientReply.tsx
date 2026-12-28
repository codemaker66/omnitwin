import { useEffect, useId, useRef, type ReactElement } from "react";
import { MESSAGE_BODY_MAX, type Message } from "@omnitwin/types";
import { sendMessage } from "../../api/conversations.js";
import { unsentWords, useUnsentWords } from "../../lib/unsent-words.js";
import { mintRequestKey } from "../requests/requests-context.js";
import { ActivityIndicator } from "../shared/Activity.js";
import { refusalOf, thisTryOnly } from "./client-request-refusals.js";

// ---------------------------------------------------------------------------
// The client writes back on a request of their own, into the request's own
// thread, where the team that has it reads and answers.
//
// The words are kept for the person and the request while the page is open.
// Sent again unchanged after an answer that was lost, they go under the same
// key and arrive once; changed, they are a new message, and the page says
// that it cannot tell about the one before. Once that one shows in the
// conversation, there is nothing left to say about it.
//
// Writing changes nothing about where the request stands: one that is
// finished stays finished, and the page says so before anything is written.
// ---------------------------------------------------------------------------

export const REPLY_READERS = "Read by the venue’s team and by anyone else linked to this event.";
export const REPLY_FINISHED = "This request is finished: writing here does not open it again.";
export const REPLY_CLOSED_NOT_CONFIRMED = "This page cannot tell whether the house has your last message.";
export const REPLY_NOT_CONFIRMED = "No clear answer came back, so this page cannot tell whether the house has this. It is kept here; send it again as it is, and it arrives once.";

/** Where the field starts to say how much room is left. */
const NEARLY_FULL = 200;
/** How much of an earlier message is quoted to name it. */
const QUOTED = 80;

interface ReplyDraft {
  readonly words: string;
  /** What was last sent from here and is not known to have landed, the key it
   *  went under, and how far the conversation had been read by then. `unsure`
   *  once a try of it was left without a clear answer. */
  readonly tried: { readonly words: string; readonly key: string; readonly after: number; readonly unsure: boolean } | null;
  readonly sending: boolean;
  readonly refusal: string | null;
}

const replies = unsentWords<ReplyDraft>(
  (draft) => draft.sending || draft.tried?.unsure === true || draft.words.trim() !== "" ? 1 : 0,
  (count) => count === 1 ? "a message about a request" : `${String(count)} messages about requests`,
);

/** What is left to send once `sent` is known to be with the house: the words
 *  typed after it, or the new message begun in its place. */
function afterSending(draft: ReplyDraft, sent: string): ReplyDraft | null {
  const written = draft.words.trimStart();
  const after = written.startsWith(sent) ? written.slice(sent.length) : null;
  // Letters straight after them make another word of the last one, so the whole is new.
  const words = after === null || /^\S/u.test(after) ? draft.words : after.trimStart();
  return words.trim() === "" ? null : { words, tried: null, sending: false, refusal: null };
}

/** What the page says of the last try, beside the words it speaks of. Once the
 *  link is gone there is no conversation to look in, and nothing to send again. */
function troubleWith({ words, tried, sending, refusal }: ReplyDraft, closed: boolean): string | null {
  if (tried === null || sending) return null;
  if (closed) return tried.unsure ? REPLY_CLOSED_NOT_CONFIRMED : null;
  if (!tried.unsure) return refusal;
  if (words.trim() === tried.words) {
    return refusal === null ? REPLY_NOT_CONFIRMED : thisTryOnly(refusal, "This try was not sent; the house may have the one before it.");
  }
  const named = tried.words.length > QUOTED ? `${tried.words.slice(0, QUOTED).trimEnd()}…` : tried.words;
  const rest = words.trim() === "" ? "" : " What is written here now has not been sent.";
  return `This page cannot tell whether the house has “${named}”. If it does, it shows above.${rest}`;
}

export interface ClientReplyProps {
  readonly eventId: string;
  readonly requestId: string;
  readonly threadId: string;
  /** The ask, as its line above says it: "Chairs × 10". */
  readonly about: string;
  readonly person: string;
  /** What this page has read of the event's conversations, and how far. */
  readonly messages: readonly Message[];
  readonly cursor: number;
  readonly finished: boolean;
  /** The link to the event has been refused: only words not yet sent stay. */
  readonly closed: boolean;
  readonly onSent: (message: Message) => void;
  readonly onFailed: () => void;
  /** Opens the form for a new request; null where none can be made. */
  readonly onAskAgain: (() => void) | null;
}

export function ClientReply({
  eventId, requestId, threadId, about, person, messages, cursor, finished, closed, onSent, onFailed, onAskAgain,
}: ClientReplyProps): ReactElement | null {
  const place = `${eventId}/${requestId}`;
  const draft = useUnsentWords(replies, person, place);
  const field = useRef<HTMLTextAreaElement | null>(null);
  const readersId = useId();
  const words = draft?.words ?? "";
  const body = words.trim();
  const sending = draft?.sending === true;
  const tried = draft?.tried ?? null;
  const arrived = tried !== null && tried.unsure && !sending && messages.some((message) =>
    message.threadId === threadId && message.authorUserId === person && message.cursor > tried.after && message.body === tried.words);
  useEffect(() => {
    if (!arrived) return;
    replies.change(person, place, (current) => (current === null || current.tried === null ? current : afterSending(current, current.tried.words)));
  }, [arrived, person, place]);

  if (closed && body === "") return null;
  const trouble = draft === null || arrived ? null : troubleWith(draft, closed);
  const left = MESSAGE_BODY_MAX - words.length;

  const send = (): void => {
    if (sending || closed) return;
    if (body === "") {
      field.current?.focus();
      return;
    }
    const going = tried?.words === body ? tried : { words: body, key: mintRequestKey(), after: cursor, unsure: false };
    replies.change(person, place, () => ({ words, tried: going, sending: true, refusal: null }));
    void sendMessage(threadId, { body, idempotencyKey: going.key })
      .then((message) => {
        replies.change(person, place, (current) => (current === null ? null : afterSending(current, body)));
        onSent(message);
      })
      .catch((cause: unknown) => {
        const refusal = refusalOf(cause);
        // Gone from here altogether, their writer signed out and left them.
        replies.change(person, place, (current) => (current === null ? null : {
          // Taken out of the field meanwhile, they are put back unless others were begun.
          words: current.words.trim() === "" ? body : current.words,
          tried: { ...going, unsure: going.unsure || refusal === null },
          sending: false,
          refusal,
        }));
        // It may have landed, or the link may have gone: the conversation knows.
        onFailed();
      });
  };

  return (
    <form
      className="client-request-reply"
      aria-label={`Write back about ${about}`}
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <label className="client-request-field">
        Write back
        <textarea
          ref={field}
          rows={2}
          maxLength={MESSAGE_BODY_MAX}
          value={words}
          aria-label={`Write back about ${about}`}
          aria-describedby={readersId}
          onChange={(event) => {
            const next = event.target.value;
            replies.change(person, place, (current) => {
              // Emptied, with nothing on its way or in doubt, nothing is kept.
              if (next === "" && (current === null || (!current.sending && current.tried?.unsure !== true))) return null;
              return { ...(current ?? { tried: null, sending: false, refusal: null }), words: next };
            });
          }}
        />
      </label>
      <p id={readersId} className="client-request-detail">
        {REPLY_READERS}
        {finished ? ` ${REPLY_FINISHED}` : null}
        {left < NEARLY_FULL ? ` Room for ${String(left)} more characters.` : null}
      </p>
      <div className="client-request-actions">
        <button
          type="submit"
          className="client-event-button client-request-send"
          disabled={closed}
          aria-disabled={sending || body === ""}
          aria-busy={sending}
        >
          {sending ? <ActivityIndicator size={16} /> : null}
          {sending ? "Sending…" : tried?.unsure === true && tried.words === body ? "Send again" : "Send"}
        </button>
        {finished && onAskAgain !== null && (
          <button type="button" className="client-event-button" onClick={onAskAgain}>Ask for something else</button>
        )}
      </div>
      {trouble !== null && <p className="client-request-error" role="alert">{trouble}</p>}
    </form>
  );
}
