import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  MESSAGE_BODY_MAX,
  describeRequestKind,
  type Message,
  type Thread,
  type ThreadAudience,
  type VenueRequest,
} from "@omnitwin/types";
import { listMessages, listThreads, markReceipt, openThread, sendMessage } from "../../api/conversations.js";
import { useConversationLive, type ConversationLiveEvent } from "../../hooks/use-conversation-live.js";
import { subscribeRequestsLive } from "../../lib/requests-live.js";
import { unsentWords, useUnsentWords, wordsStillUnsent } from "../../lib/unsent-words.js";
import { VENUE_TIME_ZONE, formatWallTime } from "../../pages/diary/lib/board-time.js";
import { useAuthStore } from "../../stores/auth-store.js";
import { mintRequestKey } from "../requests/requests-context.js";
import { ActivityIndicator, ActivityStatus } from "../shared/Activity.js";
import "./slot-conversation.css";

// ---------------------------------------------------------------------------
// The slot's conversation (goal 19 S4; D4, D5, D6).
//
// A tap on a slot opens its threads: the floor's own notes on the booking
// (staff-private, opened on the first note), the thread of every request made
// against the slot, and, for the office, the thread the client can read. One
// tab per thread, never a merged feed, because the AUDIENCE is the point: a
// client-facing thread wears the copper "Client can read this" badge on its
// tab, its header and its composer, so nobody types a private note into it.
//
// Honest, never fabricated: a tick on a message of your own comes from the
// receipts the server recorded ("Seen by Elaine 14:02"); everybody else's
// messages carry none. Live frames nudge the open thread to fetch forward from
// its cursor; a reconnect waits for caughtUp and then refetches, as every
// surface on the socket does. A read that failed says so, and an empty
// conversation is only ever called empty once it has been read.
//
// Words being written belong to the thread they were typed in and to the
// person who typed them (lib/unsent-words.ts): another tab opened never
// carries them along, so a private note cannot reach the thread a client
// reads. A send mints one key per draft, so pressing Send again after a
// failure replays the same message rather than making a second, and only the
// words that were sent leave the box when it lands.
// ---------------------------------------------------------------------------

export interface SlotConversationProps {
  readonly bookingId: string;
  readonly roomName: string;
  /** The slot's open requests, from the one provider snapshot: each names
   *  its thread and the words its tab reads. */
  readonly requests: readonly VenueRequest[];
}

interface ThreadPage {
  readonly messages: readonly Message[];
  /** How far the thread has been read with nothing missing (the API takes a
   *  thread's cursors in the order its messages commit). Only a read moves it. */
  readonly cursor: number;
}

interface Tab {
  readonly key: string;
  readonly label: string;
  readonly audience: ThreadAudience;
  /** Null for the floor's notes before the first one is written. */
  readonly thread: Thread | null;
}

/** What a person is writing in one thread, and what became of its last send. */
interface Draft {
  readonly words: string;
  /** One key per message: a resend after a failure is the same message. */
  readonly key: string;
  /** The words on their way, and whether the box has gone on carrying them
   *  unchanged at its start: once they are changed there, what it holds is a
   *  new message. */
  readonly sending: { readonly words: string; readonly intact: boolean } | null;
  readonly problem: string | null;
}

const EARLIER_MESSAGE_ARRIVED = "Your first message had already arrived: it is in the conversation above. The changed words here have not been sent. Press Send to send them as a second message.";

const drafts = unsentWords<Draft>((draft) => draft.words.trim() !== "");

/** What stays in the box once the server has answered with the message it
 *  holds under the draft's key. */
function afterSending(draft: Draft, sent: string, saved: string): Draft | null {
  if (saved !== sent) {
    // An earlier send had arrived and only its answer was lost: the server
    // still holds those words, and the ones changed since were not taken.
    return draft.words.trim() === saved
      ? null
      : { words: draft.words, key: mintRequestKey(), sending: null, problem: EARLIER_MESSAGE_ARRIVED };
  }
  const words = draft.sending?.intact === true ? wordsStillUnsent(draft.words, sent) : draft.words;
  return words.trim() === "" ? null : { words, key: mintRequestKey(), sending: null, problem: null };
}

const FLOOR_KEY = "floor";
const PAGE_LIMIT = 200;
/** Messages this device has already told the server it read or noted, so a
 *  thread reopened an hour later does not say so twice. */
const marked = new Set<string>();
const noted = new Set<string>();

function messageFor(cause: unknown): string {
  return cause instanceof Error && cause.message !== "" ? cause.message : "That could not be sent — try again in a moment.";
}

function whatWasAsked(request: VenueRequest): string {
  return request.quantity === null
    ? describeRequestKind(request.kind)
    : `${describeRequestKind(request.kind)} × ${String(request.quantity)}`;
}

/** The receipts of a message of your own, as words: who pressed, who has
 *  read it, who has it. Nothing for a message that is not yours. */
export function receiptLine(message: Message, meId: string | null): string | null {
  if (message.authorUserId === null || message.authorUserId !== meId || message.receipts.length === 0) return null;
  const acknowledged = message.receipts.filter((receipt) => receipt.acknowledgedAt !== null);
  if (acknowledged.length > 0) return `Noted by ${acknowledged.map((receipt) => receipt.recipientName).join(", ")}`;
  const read = message.receipts.filter((receipt) => receipt.readAt !== null);
  const first = read[0];
  if (first !== undefined && first.readAt !== null) {
    return `Seen by ${read.map((receipt) => receipt.recipientName).join(", ")} ${formatWallTime(Date.parse(first.readAt), VENUE_TIME_ZONE)}`;
  }
  return `Delivered to ${message.receipts.map((receipt) => receipt.recipientName).join(", ")}`;
}

function byCursor(left: Message, right: Message): number {
  return left.cursor - right.cursor;
}

/** A page read from the thread, forward from the cursor or whole (`replace`).
 *  A whole read stands for the thread up to its own cursor, so a message past
 *  that cursor stays: it reached this screen while the read was out (a send
 *  that answered first), and dropping it would hide a note that was saved. */
function mergePage(current: ThreadPage | undefined, fresh: ThreadPage, replace: boolean): ThreadPage {
  if (current === undefined) return fresh;
  const kept = replace ? current.messages.filter((message) => message.cursor > fresh.cursor) : current.messages;
  if (replace && kept.length === 0) return fresh;
  const known = new Set(kept.map((message) => message.id));
  const added = fresh.messages.filter((message) => !known.has(message.id));
  return {
    messages: added.length === 0 ? kept : [...kept, ...added].sort(byCursor),
    cursor: replace ? fresh.cursor : Math.max(current.cursor, fresh.cursor),
  };
}

/** A message this screen sent, shown at once. The cursor stays where reading
 *  reached, so the next read forward still fetches a colleague's message
 *  saved just before this one. */
function withSent(current: ThreadPage | undefined, message: Message): ThreadPage {
  if (current === undefined) return { messages: [message], cursor: 0 };
  if (current.messages.some((shown) => shown.id === message.id)) return current;
  return { messages: [...current.messages, message].sort(byCursor), cursor: current.cursor };
}

export function SlotConversation({ bookingId, roomName, requests }: SlotConversationProps): ReactElement | null {
  const user = useAuthStore((state) => state.user);
  const venueId = user?.venueId ?? null;
  const meId = user?.id ?? null;

  const [threads, setThreads] = useState<readonly Thread[] | null>(null);
  const [threadsNotRead, setThreadsNotRead] = useState(false);
  const [selectedKey, setSelectedKey] = useState(FLOOR_KEY);
  const [pages, setPages] = useState<ReadonlyMap<string, ThreadPage>>(() => new Map());
  /** Threads whose last read failed: what is shown of them may be behind. */
  const [notRead, setNotRead] = useState<ReadonlySet<string>>(() => new Set());
  const [retrying, setRetrying] = useState(false);
  const [announcement, setAnnouncement] = useState("");
  const [notedIds, setNotedIds] = useState<ReadonlySet<string>>(() => new Set(noted));
  const pagesRef = useRef(pages);
  pagesRef.current = pages;

  // --- the threads of this slot -------------------------------------------
  const requestKey = requests.map((request) => request.threadId ?? "").join("|");
  const latestList = useRef(0);
  const loadThreads = useCallback(async (): Promise<void> => {
    if (venueId === null) return;
    latestList.current += 1;
    const mine = latestList.current;
    try {
      const rows = await listThreads(venueId, { bookingId });
      if (mine !== latestList.current) return;
      setThreads(rows);
      setThreadsNotRead(false);
    } catch {
      if (mine !== latestList.current) return;
      setThreadsNotRead(true);
      setThreads((current) => current ?? []);
    }
  }, [venueId, bookingId]);
  useEffect(() => { void loadThreads(); }, [loadThreads, requestKey]);

  const tabs = useMemo<readonly Tab[]>(() => {
    const rows = threads ?? [];
    const floor = rows.find((thread) => thread.subject === "booking" && thread.audience === "staff-private") ?? null;
    const withClient = rows.find((thread) => thread.subject === "booking" && thread.audience === "client-facing") ?? null;
    const byThreadId = new Map(requests.filter((request) => request.threadId !== null).map((request) => [request.threadId ?? "", request]));
    const requestTabs = rows
      .filter((thread) => thread.subject === "request")
      .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt))
      .map((thread): Tab => {
        const request = byThreadId.get(thread.id);
        return { key: thread.id, label: request === undefined ? thread.title ?? "Request" : whatWasAsked(request), audience: thread.audience, thread };
      });
    return [
      { key: FLOOR_KEY, label: "Floor notes", audience: "staff-private", thread: floor },
      ...(withClient === null ? [] : [{ key: withClient.id, label: "With the client", audience: "client-facing" as const, thread: withClient }]),
      ...requestTabs,
    ];
  }, [threads, requests]);

  const selected = tabs.find((tab) => tab.key === selectedKey) ?? tabs[0] ?? null;
  const selectedThreadId = selected?.thread?.id ?? null;
  const page = selectedThreadId === null ? undefined : pages.get(selectedThreadId);

  // --- messages, from the cursor -------------------------------------------
  /** A thread a live message has just told this screen of. */
  const arrivedThread = useRef<string | null>(null);
  const fetchThread = useCallback(async (threadId: string, replace: boolean): Promise<void> => {
    // What was already written when a thread is opened is there to read, not news.
    const history = pagesRef.current.get(threadId) === undefined && arrivedThread.current !== threadId;
    arrivedThread.current = null;
    let after = replace ? 0 : pagesRef.current.get(threadId)?.cursor ?? 0;
    let whole = replace;
    let more: boolean;
    try {
      do {
        const fresh = await listMessages(threadId, { after, limit: PAGE_LIMIT });
        const known = new Set(pagesRef.current.get(threadId)?.messages.map((message) => message.id) ?? []);
        const newcomer = fresh.messages.find((message) => !known.has(message.id) && message.authorUserId !== meId && message.kind !== "system");
        if (newcomer !== undefined && !history) setAnnouncement(`New message from ${newcomer.authorName}`);
        const replacing = whole;
        setPages((current) => new Map(current).set(threadId, mergePage(current.get(threadId), { messages: fresh.messages, cursor: fresh.cursor }, replacing)));
        // A full page is not the end of the thread: its newest is further on.
        more = fresh.messages.length >= PAGE_LIMIT && fresh.cursor > after;
        after = fresh.cursor;
        whole = false;
      } while (more);
      setNotRead((current) => new Set([...current].filter((id) => id !== threadId)));
    } catch {
      // The thread keeps what it had, and says that it may be behind.
      setNotRead((current) => new Set(current).add(threadId));
    }
  }, [meId]);

  useEffect(() => {
    if (selectedThreadId === null) return;
    void fetchThread(selectedThreadId, pagesRef.current.get(selectedThreadId) === undefined);
  }, [selectedThreadId, fetchThread]);

  // Live: a message in the open thread fetches forward, and one in a thread of
  // this slot that is not here yet (a colleague's first note, a conversation
  // the office has just opened) reads the slot's threads; caughtUp after a
  // reconnect refetches it and the thread list; a request step (a system
  // line the request wrote) nudges the request's own thread.
  const selectedRequestId = selected?.thread?.requestId ?? null;
  const onLive = useCallback((event: ConversationLiveEvent): void => {
    if (event.kind === "message") {
      const { threadId, bookingId: about } = event.event;
      if (threadId === selectedThreadId) void fetchThread(threadId, false);
      else if (about === bookingId && !(threads ?? []).some((row) => row.id === threadId)) {
        arrivedThread.current = threadId;
        void loadThreads();
      }
      return;
    }
    if (event.kind === "caughtUp") {
      void loadThreads();
      if (selectedThreadId !== null) void fetchThread(selectedThreadId, true);
    }
  }, [selectedThreadId, fetchThread, loadThreads, bookingId, threads]);
  useConversationLive(venueId !== null, onLive);
  useEffect(() => {
    if (venueId === null) return;
    return subscribeRequestsLive((event) => {
      if (event.kind !== "request" || event.venueId !== venueId) return;
      if (selectedThreadId !== null && selectedRequestId !== null && event.requestId === selectedRequestId) void fetchThread(selectedThreadId, false);
    });
  }, [venueId, selectedThreadId, selectedRequestId, fetchThread]);

  // Read, as a fact: this screen has the thread open and the page is visible.
  useEffect(() => {
    if (page === undefined || typeof document === "undefined" || document.visibilityState !== "visible") return;
    for (const message of page.messages) {
      if (message.authorUserId === null || message.authorUserId === meId || marked.has(message.id)) continue;
      marked.add(message.id);
      void markReceipt(message.id, { mark: "read" }).catch(() => { marked.delete(message.id); });
    }
  }, [page, meId]);

  const note = useCallback((message: Message): void => {
    if (noted.has(message.id)) return;
    noted.add(message.id);
    setNotedIds(new Set(noted));
    void markReceipt(message.id, { mark: "acknowledged" }).catch(() => {
      noted.delete(message.id);
      setNotedIds(new Set(noted));
    });
  }, []);

  // --- writing and sending -------------------------------------------------
  const person = meId ?? "";
  const place = `${bookingId}/${selected?.key ?? FLOOR_KEY}`;
  const draft = useUnsentWords(drafts, person, place);
  const sending = draft !== null && draft.sending !== null;

  const write = (words: string): void => {
    drafts.change(person, place, (current) => {
      if (current === null) return words === "" ? null : { words, key: mintRequestKey(), sending: null, problem: null };
      const { sending: going } = current;
      return { ...current, words, sending: going === null ? null : { ...going, intact: going.intact && words.trimStart().startsWith(going.words) } };
    });
  };

  const submit = (): void => {
    const current = drafts.recall(person, place);
    const sent = current?.words.trim() ?? "";
    if (selected === null || venueId === null || current === null || current.sending !== null || sent === "") return;
    // Whatever this screen shows by then, the answer settles the thread the
    // words were sent to, and the person who sent them.
    const settle = (next: (now: Draft) => Draft | null): void => {
      drafts.change(person, place, (now) => (now === null ? null : next(now)));
    };
    settle((now) => ({ ...now, sending: { words: sent, intact: true }, problem: null }));
    void (async () => {
      try {
        let thread = selected.thread;
        if (thread === null) {
          // The floor's first note opens the floor's thread; get-or-create on
          // the server, so two phones writing at once share one thread.
          thread = await openThread(venueId, { audience: "staff-private", subject: "booking", bookingId });
          const opened = thread;
          setThreads((rows) => (rows ?? []).some((row) => row.id === opened.id) ? rows : [...(rows ?? []), opened]);
        }
        const message = await sendMessage(thread.id, { body: sent, idempotencyKey: current.key });
        const threadId = thread.id;
        setPages((shown) => {
          const next = new Map(shown);
          next.set(threadId, withSent(shown.get(threadId), message));
          return next;
        });
        settle((now) => afterSending(now, sent, message.body));
      } catch (cause: unknown) {
        settle((now) => ({ ...now, sending: null, problem: messageFor(cause) }));
      }
    })();
  };

  if (venueId === null || selected === null) return null;
  const clientFacing = selected.audience === "client-facing";
  const composerLabel = clientFacing ? "Reply to the client" : "Note to the floor";
  const behind = threadsNotRead || (selectedThreadId !== null && notRead.has(selectedThreadId));
  const loading = threads === null || (selectedThreadId !== null && page === undefined && !behind);
  const panelId = `vv-conversation-panel-${bookingId}`;

  return (
    <div className="vv-conversation" data-audience={selected.audience}>
      <div className="vv-conversation-tabs" role="tablist" aria-label={`Conversations for ${roomName}`}>
        {tabs.map((tab) => (
          <button
            key={tab.key}
            type="button"
            role="tab"
            id={`vv-conversation-tab-${bookingId}-${tab.key}`}
            className="vv-conversation-tab"
            aria-selected={tab.key === selected.key}
            aria-controls={panelId}
            data-audience={tab.audience}
            onClick={() => { setSelectedKey(tab.key); }}
          >
            {tab.label}
            {tab.audience === "client-facing" && <span className="vv-thread-badge">Client can read this</span>}
          </button>
        ))}
      </div>

      <div id={panelId} role="tabpanel" aria-labelledby={`vv-conversation-tab-${bookingId}-${selected.key}`} className="vv-conversation-panel">
        {behind && (
          <div className="vv-conversation-actions">
            <p className="vv-conversation-note" role="alert">
              {page === undefined || page.messages.length === 0
                ? "This conversation could not be read just now."
                : "This conversation could not be read just now, so what is here may be out of date."}
            </p>
            <button
              type="button"
              className="vv-request-action"
              disabled={retrying}
              aria-busy={retrying}
              onClick={() => {
                setRetrying(true);
                void Promise.all([
                  threadsNotRead ? loadThreads() : undefined,
                  selectedThreadId === null ? undefined : fetchThread(selectedThreadId, page === undefined),
                ]).finally(() => { setRetrying(false); });
              }}
            >
              {retrying ? <ActivityIndicator size={16} /> : null}
              {retrying ? "Reading…" : "Try again"}
            </button>
          </div>
        )}
        {loading ? (
          <ActivityStatus>Opening the conversation…</ActivityStatus>
        ) : page === undefined || page.messages.length === 0 ? !behind && (
          <p className="vv-conversation-note">
            {selected.thread === null
              ? "No notes yet. The first one opens the floor’s thread for this slot."
              : "Nothing said here yet."}
          </p>
        ) : (
          <ol className="vv-messages" aria-label="Messages">
            {page.messages.map((message) => {
              const mine = message.authorUserId !== null && message.authorUserId === meId;
              const receipt = receiptLine(message, meId);
              const canNote = !mine && message.kind !== "system" && !clientFacing;
              return (
                <li key={message.id} className="vv-message" data-kind={message.kind} data-mine={mine ? "true" : "false"}>
                  <p className="vv-message-who">
                    <span className="vv-message-author">{message.kind === "system" ? "Venviewer" : message.authorName}</span>
                    <span className="vv-message-when">{formatWallTime(Date.parse(message.createdAt), VENUE_TIME_ZONE)}</span>
                  </p>
                  <p className="vv-message-body">{message.body}</p>
                  {receipt !== null && <p className="vv-message-receipt">{receipt}</p>}
                  {canNote && (
                    notedIds.has(message.id)
                      ? <p className="vv-message-receipt">Noted</p>
                      : <button type="button" className="vv-message-note" onClick={() => { note(message); }}>Noted</button>
                  )}
                </li>
              );
            })}
          </ol>
        )}

        <form
          className="vv-conversation-composer"
          onSubmit={(event) => { event.preventDefault(); submit(); }}
        >
          {clientFacing && <p className="vv-thread-badge vv-thread-badge--composer">Client can read this</p>}
          <label className="vv-conversation-field">
            {composerLabel}
            <textarea
              // A box of its own for each thread: undo never brings back another's words.
              key={selected.key}
              value={draft?.words ?? ""}
              maxLength={MESSAGE_BODY_MAX}
              rows={2}
              onChange={(event) => { write(event.target.value); }}
              onKeyDown={(event) => {
                if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); submit(); }
              }}
            />
          </label>
          <div className="vv-conversation-actions">
            <button type="submit" className="vv-request-action vv-request-action--take" disabled={sending || (draft?.words ?? "").trim() === ""} aria-busy={sending}>
              {sending ? <ActivityIndicator size={16} /> : null}
              {sending ? "Sending…" : "Send"}
            </button>
          </div>
          {draft !== null && draft.problem !== null && <p className="vv-request-error" role="alert">{draft.problem}</p>}
        </form>
      </div>
      <span className="vv-conversation-announcer" role="status" aria-live="polite">{announcement}</span>
    </div>
  );
}

export default SlotConversation;
