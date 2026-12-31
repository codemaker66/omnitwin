import { useCallback, useEffect, useRef, useState } from "react";
import type { Message, Thread } from "@omnitwin/types";
import { ApiError } from "../api/client.js";
import { getEventConversation } from "../api/conversations.js";
import { observeServerNow } from "../lib/clock-offset.js";

// ---------------------------------------------------------------------------
// The client's side of a conversation (goal 19 D5, S2).
//
// A client cannot join the venue's socket, so their event page asks every
// five seconds while it is visible: "everything after the cursor I last
// saw". The answer is appended, never trusted as a replacement; a page that
// was hidden asks the moment it is shown again. Realtime for a client means
// seeing "Elaine has this" within five seconds, which this gives; S7 upgrades
// it to a token-authenticated socket if the measured experience needs it.
//
// A revoked link answers 403 the same instant and the poll stops: the page
// says so rather than asking forever.
// ---------------------------------------------------------------------------

export const EVENT_CONVERSATION_POLL_MS = 5_000;

export interface EventConversation {
  readonly status: "loading" | "ready" | "error";
  readonly threads: readonly Thread[];
  readonly messages: readonly Message[];
  /** The newest cursor seen; the next poll asks for everything after it. */
  readonly cursor: number;
  readonly error: string | null;
  /** True once the link has been refused: nothing more will be asked. */
  readonly closed: boolean;
  /** Ask now, regardless of the timer. */
  readonly refresh: () => void;
  /** A message this page has just sent: shown at once. The cursor stays where
   *  the last read left it, so what others wrote before it is still read. */
  readonly merge: (message: Message) => void;
}

/** Messages already shown with the ones just read: each once (by id), in
 *  cursor order, so one that arrives after a later one (a refresh racing the
 *  poll, say) takes its place rather than going to the end. */
export function mergeByCursor(current: readonly Message[], incoming: readonly Message[]): readonly Message[] {
  const known = new Set(current.map((message) => message.id));
  const fresh = incoming.filter((message) => !known.has(message.id));
  if (fresh.length === 0) return current;
  return [...current, ...fresh].sort((left, right) => left.cursor - right.cursor);
}

function visible(): boolean {
  return typeof document === "undefined" || document.visibilityState === "visible";
}

/** The timer waits for a read that is still on its way: on a slow line, asking again every
 *  five seconds would drop each answer just before it came. One this old is given up. */
export const UNANSWERED_READ_MS = 30_000;

export function useEventConversation(
  eventId: string | null,
  options: { readonly pollMs?: number } = {},
): EventConversation {
  const pollMs = options.pollMs ?? EVENT_CONVERSATION_POLL_MS;
  const [status, setStatus] = useState<EventConversation["status"]>("loading");
  const [threads, setThreads] = useState<readonly Thread[]>([]);
  const [messages, setMessages] = useState<readonly Message[]>([]);
  const [cursor, setCursor] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [closed, setClosed] = useState(false);
  const cursorRef = useRef(0);
  /** The event whose conversation is held here now. */
  const eventRef = useRef(eventId);
  const closedRef = useRef(false);
  const inFlight = useRef<AbortController | null>(null);
  /** When the read on its way was sent; null while there is none. */
  const sentAt = useRef<number | null>(null);
  const sequence = useRef(0);

  const ask = useCallback((): void => {
    if (eventId === null || closedRef.current) return;
    inFlight.current?.abort();
    const controller = new AbortController();
    inFlight.current = controller;
    sentAt.current = Date.now();
    sequence.current += 1;
    const mine = sequence.current;
    const after = cursorRef.current;
    void getEventConversation(eventId, after, controller.signal)
      .then((snapshot) => {
        if (controller.signal.aborted || mine !== sequence.current) return;
        observeServerNow(snapshot.serverNowMs);
        setThreads(snapshot.threads);
        if (snapshot.messages.length > 0) {
          setMessages((current) => mergeByCursor(current, snapshot.messages));
        }
        if (snapshot.cursor > cursorRef.current) {
          cursorRef.current = snapshot.cursor;
          setCursor(snapshot.cursor);
        }
        setStatus("ready");
        setError(null);
      })
      .catch((caught: unknown) => {
        if (controller.signal.aborted || mine !== sequence.current) return;
        if (caught instanceof ApiError && (caught.status === 403 || caught.status === 404)) {
          closedRef.current = true;
          setClosed(true);
          setStatus("error");
          setError(caught.status === 403
            ? "This event is no longer linked to your account."
            : "This event no longer exists.");
          return;
        }
        // A network wobble keeps what is on screen; the next tick asks again.
        setStatus((current) => (current === "loading" ? "error" : current));
        setError(caught instanceof Error && caught.message !== "" ? caught.message : "The conversation could not be read.");
      })
      .finally(() => { if (mine === sequence.current) sentAt.current = null; });
  }, [eventId]);

  // A new event starts from nothing.
  useEffect(() => {
    eventRef.current = eventId;
    cursorRef.current = 0;
    closedRef.current = false;
    setCursor(0);
    setClosed(false);
    setThreads([]);
    setMessages([]);
    setStatus("loading");
    setError(null);
    if (eventId === null) return;
    ask();
    return () => { inFlight.current?.abort(); };
  }, [eventId, ask]);

  // The five-second ask, only while the page is visible; and at once when it
  // becomes visible again.
  useEffect(() => {
    if (eventId === null) return;
    const timer = window.setInterval(() => {
      const waiting = sentAt.current !== null && Date.now() - sentAt.current < UNANSWERED_READ_MS;
      if (visible() && !waiting) ask();
    }, pollMs);
    const onVisible = (): void => { if (visible()) ask(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [eventId, pollMs, ask]);

  const merge = useCallback((message: Message): void => {
    // Sent from another event's page, it answers late: it is not this one's.
    if (eventRef.current === eventId) setMessages((current) => mergeByCursor(current, [message]));
  }, [eventId]);

  return { status, threads, messages, cursor, error, closed, refresh: ask, merge };
}
