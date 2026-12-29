import { useCallback, useEffect, useRef, useState, type ReactElement } from "react";
import { isClientSideRole, type Message } from "@omnitwin/types";
import { listMessages } from "../../api/conversations.js";
import { useConversationLive, type ConversationLiveEvent } from "../../hooks/use-conversation-live.js";
import { mergeByCursor } from "../../hooks/use-event-conversation.js";
import { whenSaid } from "../conversations/SlotConversation.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import { writtenDownBy } from "./written-down-by.js";

// ---------------------------------------------------------------------------
// What people have written about one request, on the request's own card: the
// client who asked, and the team. Whoever answers reads it above the field
// they answer in, also where a request stands on the panel by itself, with no
// conversation under it.
//
// Words only. The steps a request took are the card's own line, and the ask
// is the request itself, so neither is repeated; but where the client asked by
// phone, the card says so and names whoever wrote it down. A message that arrives while
// the card is open joins them at once. Reading them here notes nothing as
// seen: that stays with the conversation, where a message is opened.
// ---------------------------------------------------------------------------

const PAGE_LIMIT = 200;
/** The newest this many stand on the card; the ones before them, on a press. */
const NEWEST_SHOWN = 3;

export function RequestWords({ threadId, about, fromClient, meId, nowMs, unheard = 0 }: {
  readonly threadId: string;
  /** The ask, as the card says it: "Chairs × 10". */
  readonly about: string;
  /** The request is a client's: theirs to have typed, or to have phoned in. */
  readonly fromClient: boolean;
  readonly meId: string | null;
  readonly nowMs: number;
  /** How many of the newest nobody at the venue has opened: none of them is
   *  left behind a press. */
  readonly unheard?: number;
}): ReactElement | null {
  /** Null until the thread has been read once. */
  const [messages, setMessages] = useState<readonly Message[] | null>(null);
  const [notRead, setNotRead] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [all, setAll] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const cursor = useRef(0);
  const latest = useRef(0);

  const read = useCallback(async (): Promise<void> => {
    latest.current += 1;
    const mine = latest.current;
    // What was already written when the card opened is there to read, not news.
    const history = cursor.current === 0;
    try {
      let more: boolean;
      do {
        const after = cursor.current;
        const page = await listMessages(threadId, { after, limit: PAGE_LIMIT });
        if (mine !== latest.current) return;
        setMessages((current) => mergeByCursor(current ?? [], page.messages));
        cursor.current = Math.max(after, page.cursor);
        const news = page.messages.find((message) => message.kind === "text" && message.authorUserId !== meId);
        if (!history && news !== undefined) setAnnouncement(`${about}: new message from ${news.authorName}`);
        more = page.messages.length >= PAGE_LIMIT && page.cursor > after;
      } while (more);
      setNotRead(false);
    } catch {
      if (mine === latest.current) setNotRead(true);
    }
  }, [threadId, about, meId]);

  useEffect(() => {
    void read();
    // The card is gone: an answer still on its way is for nobody.
    return () => { latest.current += 1; };
  }, [read]);

  useConversationLive(true, (event: ConversationLiveEvent): void => {
    if (event.kind === "caughtUp" || (event.kind === "message" && event.event.threadId === threadId)) void read();
  });

  const written = (messages ?? []).filter((message) => message.kind === "text");
  const shown = all ? written : written.slice(-Math.max(NEWEST_SHOWN, unheard));
  const before = written.length - shown.length;
  const writer = fromClient ? writtenDownBy(messages ?? [], threadId) : null;

  return (
    <>
      {writer !== null && (
        <p className="vv-request-asked-by">
          Asked by phone, written down by {writer.authorUserId !== null && writer.authorUserId === meId ? "you" : writer.authorName}.
        </p>
      )}
      {messages === null && !notRead && <ActivityStatus>Reading what was written…</ActivityStatus>}
      {before > 0 && (
        <button type="button" className="vv-request-more" onClick={() => { setAll(true); }}>
          {before === 1 ? "Show the message before these" : `Show the ${String(before)} messages before these`}
        </button>
      )}
      {shown.length > 0 && (
        <ol className="vv-request-words" aria-label={`Messages about ${about}`}>
          {shown.map((message) => (
            <li key={message.id} data-client={isClientSideRole(message.authorRole)}>
              <p className="vv-request-words-who">
                {message.authorUserId !== null && message.authorUserId === meId ? "You" : message.authorName}
                {isClientSideRole(message.authorRole) ? " (client)" : null}
                {" · "}
                <time dateTime={message.createdAt}>{whenSaid(message.createdAt, nowMs)}</time>
              </p>
              <p className="vv-request-words-body">{message.body}</p>
            </li>
          ))}
        </ol>
      )}
      {notRead && (
        <p className="vv-request-unread">
          {messages === null ? "What has been written about this could not be read." : "There may be newer messages about this: they could not be read."}{" "}
          <button
            type="button"
            className="vv-request-more"
            aria-disabled={retrying}
            aria-busy={retrying}
            onClick={() => {
              if (retrying) return;
              setRetrying(true);
              void read().finally(() => { setRetrying(false); });
            }}
          >
            {retrying ? <ActivityIndicator size={16} /> : null}
            {retrying ? "Reading…" : "Try again"}
          </button>
        </p>
      )}
      <span className="vv-conversation-announcer" role="status" aria-live="polite">{announcement}</span>
    </>
  );
}
