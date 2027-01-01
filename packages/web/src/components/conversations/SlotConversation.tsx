import { useCallback, useEffect, useMemo, useRef, useState, type ReactElement } from "react";
import {
  MESSAGE_BODY_MAX,
  describeRequestKind,
  type Message,
  type Thread,
  type ThreadAudience,
  type VenueRequest,
} from "@omnitwin/types";
import { ApiError } from "../../api/client.js";
import { listMessages, listThreads, markReceipt, openThread, sendMessage } from "../../api/conversations.js";
import { useConversationLive, type ConversationLiveEvent } from "../../hooks/use-conversation-live.js";
import { correctedNowMs } from "../../lib/clock-offset.js";
import { subscribeRequestsLive } from "../../lib/requests-live.js";
import { unsentWords, useUnsentWords } from "../../lib/unsent-words.js";
import { VENUE_TIME_ZONE, formatInlineDay, formatWallTime } from "../../pages/diary/lib/board-time.js";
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
// Each tab has its own box. The words in it, the key they are sent with and
// what became of the last send belong to the tab they were typed in and to the
// person who typed them (lib/unsent-words.ts), and are there when that person
// comes back to it, the slot closed and opened again included. A send that
// lands takes out only what it carried, from the tab it was sent from.
//
// Honest, never fabricated: a tick on a message of your own comes from the
// receipts the server recorded ("Seen by Elaine 14:02"); everybody else's
// messages carry none. A key belongs to the words it was first sent with, so
// pressing Send again after a failure replays the same message rather than
// making a second, and other words are another message. "Not sent" is said only
// of what was refused: an answer that was lost says it cannot tell. Live
// frames nudge the open thread to fetch forward from its cursor; a reconnect
// waits for caughtUp and then refetches, as every surface on the socket does.
// A read that failed says so, and an empty conversation is only ever called
// empty once it has been read. What was read before stands while it cannot be
// read again: right under it, on the line that names the box, is from when it
// is, and it is asked for until it can. A notice above the messages came and
// went by itself, and moved the box somebody was typing in.
// ---------------------------------------------------------------------------

export interface SlotConversationProps {
  readonly bookingId: string;
  readonly roomName: string;
  /** The slot's open requests, from the one provider snapshot: each names
   *  its thread and the words its tab reads. */
  readonly requests: readonly VenueRequest[];
  /** The time now, moving on while the slot is open: a message of another day says which. */
  readonly nowMs: number;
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

/** What one tab's box holds. */
interface Box {
  readonly words: string;
  /** What was last sent from here and has not landed, with the key it went
   *  under: the same words sent again are the same message. `unsure` once a
   *  try of it was left without an answer, so it may have arrived. */
  readonly tried: { readonly words: string; readonly key: string; readonly unsure: boolean } | null;
  /** The words on their way, and whether the box still begins with them: once
   *  they are changed there, it holds a new message. */
  readonly sending: { readonly words: string; readonly intact: boolean } | null;
  readonly failure: SendFailure | null;
}

/** A send that did not land: refused, so it was not sent, or without an answer
 *  that says. `sent` is the message it speaks of, which the box may no longer
 *  hold. */
type SendFailure =
  | { readonly mark: "Not sent"; readonly sent: string; readonly refusal: string }
  | { readonly mark: "Not confirmed"; readonly sent: string; readonly refusal: string | null };

const EMPTY_BOX: Box = { words: "", tried: null, sending: null, failure: null };
/** The boxes of one slot, by tab, kept for the person who writes in them. A
 *  message on its way counts as written: if it fails its words are put back. */
const slotBoxes = unsentWords<ReadonlyMap<string, Box>>(
  (boxes) => [...boxes.values()].filter((box) => box.words.trim() !== "" || box.sending !== null).length,
  (count) => count === 1 ? "a message about a slot" : `${String(count)} messages about slots`,
);
const NO_BOXES: ReadonlyMap<string, Box> = new Map();
const FLOOR_KEY = "floor";
const PAGE_LIMIT = 200;
/** How often an open thread asks who has seen or noted your messages: a
 *  receipt is announced by nothing, unlike a new message. */
export const RECEIPTS_READ_EVERY_MS = 15_000;
/** The end of the thread this is asked for: what became of older messages
 *  comes with the next opening. */
const RECEIPTS_FOLLOWED = 20;
/** How long such a read is waited for before the next one is sent beside it:
 *  a read that is never answered must not end the asking. */
const RECEIPTS_READ_GIVEN_MS = 60_000;
/** How soon what could not be read again is asked for again. */
export const CONVERSATION_AGAIN_MS = 30_000;
/** Messages this device has already told the server it read or noted, so a
 *  thread reopened an hour later does not say so twice. */
const marked = new Set<string>();
const noted = new Set<string>();

function messageFor(cause: unknown): string {
  return cause instanceof Error && cause.message !== "" ? cause.message : "That could not be sent — try again in a moment.";
}

/** What a failed send may say. `asked` is whether the message itself had gone
 *  to the server: before that nothing can have been sent, and after it only a
 *  refusal says so. A dropped connection, an answer that cannot be read and a
 *  fault of the server's leave it open, and so does a refusal that follows a
 *  try left open (`unsure`): it speaks of itself alone. */
function failureOf(cause: unknown, asked: boolean, { words: sent, unsure }: { readonly words: string; readonly unsure: boolean }): SendFailure {
  const refused = cause instanceof ApiError && cause.status >= 400 && cause.status < 500;
  if (asked && !refused) return { mark: "Not confirmed", sent, refusal: null };
  return { mark: unsure ? "Not confirmed" : "Not sent", sent, refusal: messageFor(cause) };
}

function fullStop(words: string): string {
  return `${words.replace(/[\s.]+$/u, "")}.`;
}

/** The sentence beside the box. The message that failed is "this" only while
 *  the box holds it and nothing else. Once another is typed over it, or it is
 *  changed, the sentence names it by its words, which may stand nowhere else
 *  by then, and says that what the box holds has not been sent. */
function failureSentence(failure: SendFailure, box: string): string {
  const { sent } = failure;
  if (box.trim() === sent) {
    if (failure.refusal === null) return "We could not confirm that this was sent. Send it again: unchanged, it goes once.";
    return failure.mark === "Not sent"
      ? failure.refusal
      : `${fullStop(failure.refusal)} This try was not sent; the one before it may have arrived.`;
  }
  if (failure.mark === "Not sent") {
    return `This message was not sent:\n“${sent}”\n${fullStop(failure.refusal)} What you have written since has not been sent either.`;
  }
  const whether = failure.refusal === null
    ? "If it arrived, it will show in this conversation."
    : `The last try was refused: ${fullStop(failure.refusal)} If the one before it arrived, it will show in this conversation.`;
  return `We could not confirm that this message was sent:\n“${sent}”\n${whether} What you have written since has not been sent.`;
}

/** The box as it is once its words are typed in. Emptied, with nothing on its
 *  way, it is a new one. */
function typed(box: Box, words: string): Box {
  const { sending } = box;
  if (sending === null && words.trim() === "") return { ...EMPTY_BOX, words };
  return { ...box, words, sending: sending === null ? null : { ...sending, intact: sending.intact && words.trimStart().startsWith(sending.words) } };
}

/** The box once what was sent has landed: the words typed after it stay, and
 *  so does a new message begun in its place. */
function landed({ words, sending }: Box): Box {
  if (sending === null || !sending.intact) return { ...EMPTY_BOX, words };
  const after = words.trimStart().slice(sending.words.length);
  // Letters straight after them make another word of the last one, so the whole is new.
  return { ...EMPTY_BOX, words: /^\S/u.test(after) ? words : after.trimStart() };
}

/** The box once what was sent has failed. Words taken out of it meanwhile are
 *  put back, unless others were begun. */
function failed({ words, tried, sending }: Box, failure: SendFailure): Box {
  return {
    words: words.trim() === "" && sending !== null ? sending.words : words,
    tried: tried === null ? null : { ...tried, unsure: failure.mark === "Not confirmed" },
    sending: null, failure,
  };
}

function whatWasAsked(request: VenueRequest): string {
  return request.quantity === null
    ? describeRequestKind(request.kind)
    : `${describeRequestKind(request.kind)} × ${String(request.quantity)}`;
}

/** When something was said or read: the time, and the day before it when that
 *  is not today, as the client's own page writes it. Its spaces do not break:
 *  a slot is narrow, and a date over two lines is hard to read. */
export function whenSaid(iso: string, nowMs: number): string {
  const at = Date.parse(iso);
  const time = formatWallTime(at, VENUE_TIME_ZONE);
  const day = formatInlineDay(at, nowMs, VENUE_TIME_ZONE);
  return day === formatInlineDay(nowMs, nowMs, VENUE_TIME_ZONE) ? time : `${day} · ${time}`.replace(/ /gu, "\u00a0");
}

/** The receipts of a message of your own, as words: who pressed, who has
 *  read it, who has it. Nothing for a message that is not yours. */
export function receiptLine(message: Message, meId: string | null, nowMs: number): string | null {
  if (message.authorUserId === null || message.authorUserId !== meId || message.receipts.length === 0) return null;
  const acknowledged = message.receipts.filter((receipt) => receipt.acknowledgedAt !== null);
  if (acknowledged.length > 0) return `Noted by ${acknowledged.map((receipt) => receipt.recipientName).join(", ")}`;
  const read = message.receipts.filter((receipt) => receipt.readAt !== null);
  const first = read[0];
  if (first !== undefined && first.readAt !== null) {
    return `Seen by ${read.map((receipt) => receipt.recipientName).join(", ")} ${whenSaid(first.readAt, nowMs)}`;
  }
  return `Delivered to ${message.receipts.map((receipt) => receipt.recipientName).join(", ")}`;
}

function byCursor(left: Message, right: Message): number {
  return left.cursor - right.cursor;
}

/** A message as it was read again, with every receipt at its furthest. Two
 *  reads can be out at once, and the older answer may come last: who has seen
 *  a message never becomes who has not. */
function withLaterStamps(shown: Message, again: Message | undefined): Message {
  if (again === undefined) return shown;
  const known = new Map(shown.receipts.map((receipt) => [receipt.recipientUserId, receipt]));
  const now = again.receipts.map((receipt) => {
    const before = known.get(receipt.recipientUserId);
    known.delete(receipt.recipientUserId);
    return { ...receipt, readAt: receipt.readAt ?? before?.readAt ?? null, acknowledgedAt: receipt.acknowledgedAt ?? before?.acknowledgedAt ?? null };
  });
  return { ...again, receipts: [...now, ...known.values()] };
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
  // A message read again is shown as it now stands: who has it moves on.
  const again = new Map(fresh.messages.map((message) => [message.id, message]));
  const asItStands = kept.map((message) => withLaterStamps(message, again.get(message.id)));
  return {
    messages: added.length === 0 ? asItStands : [...asItStands, ...added].sort(byCursor),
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

/** What the reads of a thread came to. They are counted as they are asked for:
 *  two can be out at once, and the older one's answer may come last. */
interface ThreadReads {
  /** The newest that landed, and the newest that failed; 0 where none has. */
  readonly landed: number;
  readonly failed: number;
  /** When the one that landed was asked for (device clock). */
  readonly readAtMs: number | null;
}

const NO_READS: ThreadReads = { landed: 0, failed: 0, readAtMs: null };

export function SlotConversation({ bookingId, roomName, requests, nowMs }: SlotConversationProps): ReactElement | null {
  const user = useAuthStore((state) => state.user);
  const venueId = user?.venueId ?? null;
  const meId = user?.id ?? null;

  const [threads, setThreads] = useState<readonly Thread[] | null>(null);
  const [threadsNotRead, setThreadsNotRead] = useState(false);
  /** When the last read of the slot's threads that landed was asked for (device clock). */
  const [threadsReadAtMs, setThreadsReadAtMs] = useState<number | null>(null);
  const [selectedKey, setSelectedKey] = useState(FLOOR_KEY);
  const [pages, setPages] = useState<ReadonlyMap<string, ThreadPage>>(() => new Map());
  /** The reads of each thread, as far as its end. */
  const [reads, setReads] = useState<ReadonlyMap<string, ThreadReads>>(() => new Map());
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
    const askedAtMs = Date.now();
    try {
      const rows = await listThreads(venueId, { bookingId });
      if (mine !== latestList.current) return;
      setThreads(rows);
      setThreadsReadAtMs(askedAtMs);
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
  // The box goes with the tab SHOWN, which is the floor's when the thread that
  // was chosen has left the list.
  const shownKey = selected?.key ?? FLOOR_KEY;
  const person = meId ?? "";
  const boxes = useUnsentWords(slotBoxes, person, bookingId) ?? NO_BOXES;
  const box = boxes.get(shownKey) ?? EMPTY_BOX;
  /** Changes a box of this person's in this slot, whatever the page shows by then. */
  const changeBox = useCallback((tabKey: string, next: (current: Box) => Box): void => {
    slotBoxes.change(person, bookingId, (current) => new Map(current ?? NO_BOXES).set(tabKey, next(current?.get(tabKey) ?? EMPTY_BOX)));
  }, [person, bookingId]);
  /** Whose box is on the page, and which tab's. */
  const shown = useRef({ person, shownKey });
  shown.current = { person, shownKey };
  const selectedThreadId = selected?.thread?.id ?? null;
  const page = selectedThreadId === null ? undefined : pages.get(selectedThreadId);

  // --- messages, from the cursor -------------------------------------------
  /** A thread a live message has just told this screen of. */
  const arrivedThread = useRef<string | null>(null);
  /** The reads for receipts that failed one after another. */
  const failedPasses = useRef(0);
  const readsAsked = useRef(0);
  /** `from`: read again from this cursor, for what has changed on messages
   *  already here, and on to the end of the thread. */
  const fetchThread = useCallback(async (threadId: string, replace: boolean, from?: number): Promise<void> => {
    // What was already written when a thread is opened is there to read, not news.
    const history = pagesRef.current.get(threadId) === undefined && arrivedThread.current !== threadId;
    if (arrivedThread.current === threadId) arrivedThread.current = null;
    let after = replace ? 0 : from ?? pagesRef.current.get(threadId)?.cursor ?? 0;
    let whole = replace;
    let more: boolean;
    const askedAtMs = Date.now();
    readsAsked.current += 1;
    const mine = readsAsked.current;
    const cameTo = (next: (before: ThreadReads) => ThreadReads): void => {
      setReads((current) => new Map(current).set(threadId, next(current.get(threadId) ?? NO_READS)));
    };
    try {
      do {
        const fresh = await listMessages(threadId, { after, limit: PAGE_LIMIT });
        const known = new Set(pagesRef.current.get(threadId)?.messages.map((message) => message.id) ?? []);
        const newcomer = fresh.messages.find((message) => !known.has(message.id) && message.authorUserId !== meId && message.kind !== "system");
        if (newcomer !== undefined && !history) setAnnouncement(`New message from ${newcomer.authorName}`);
        const replacing = whole;
        setPages((current) => new Map(current).set(threadId, mergePage(current.get(threadId), { messages: fresh.messages, cursor: fresh.cursor }, replacing)));
        // Out of sight nothing is marked as read, so the screen lets it be known
        // that a message has arrived by asking for what comes after it: that is
        // what the API records as delivered.
        const arrivedUnseen = document.visibilityState !== "visible"
          && fresh.messages.some((message) => !known.has(message.id) && message.authorUserId !== meId);
        // A full page is not the end of the thread: its newest is further on.
        more = (fresh.messages.length >= PAGE_LIMIT || arrivedUnseen) && fresh.cursor > after;
        after = fresh.cursor;
        whole = false;
      } while (more);
      failedPasses.current = 0;
      cameTo((before) => (mine < before.landed ? before : { ...before, landed: mine, readAtMs: askedAtMs }));
    } catch {
      // A read nobody asked for that fails once says nothing: the next is on
      // its way, and a notice that comes and goes moves the box being typed in.
      if (from !== undefined) {
        failedPasses.current += 1;
        if (failedPasses.current < 2) return;
      }
      // The thread keeps what it had, and says that it may be behind.
      cameTo((before) => ({ ...before, failed: Math.max(before.failed, mine) }));
    }
  }, [meId]);

  useEffect(() => {
    if (selectedThreadId === null) return;
    void fetchThread(selectedThreadId, pagesRef.current.get(selectedThreadId) === undefined);
  }, [selectedThreadId, fetchThread]);

  // What could not be read when it was last asked for. What never was is said
  // in its own place, with a button; what was is asked for again by itself.
  const threadReads = selectedThreadId === null ? NO_READS : reads.get(selectedThreadId) ?? NO_READS;
  const threadNotRead = threadReads.failed > threadReads.landed;
  const neverRead = (threadsNotRead && threadsReadAtMs === null) || (threadNotRead && threadReads.readAtMs === null);
  const askAgain = (threadsNotRead || threadNotRead) && !neverRead;
  // The messages are as old as their own thread is, however the list of the
  // threads fares. Without one, it is the list that says there are none.
  const messagesNotRead = selectedThreadId === null ? threadsNotRead : threadNotRead;
  const messagesReadAtMs = selectedThreadId === null ? threadsReadAtMs : threadReads.readAtMs;
  const asReadAtMs = messagesNotRead && !neverRead ? messagesReadAtMs : null;
  useEffect(() => {
    if (!askAgain) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (threadsNotRead) void loadThreads();
      if (threadNotRead && selectedThreadId !== null) void fetchThread(selectedThreadId, true);
    }, CONVERSATION_AGAIN_MS);
    return () => { window.clearInterval(timer); };
  }, [askAgain, threadsNotRead, threadNotRead, selectedThreadId, loadThreads, fetchThread]);

  // A message of your own among the last: the thread is read again from there,
  // so "Delivered", "Seen" and "Noted" follow what others do. One that nobody
  // has opened has no receipt to go by, and one that a colleague has noted may
  // be noted by the next, so neither ends the asking.
  // Never from further on than reading has reached: a colleague's message saved
  // just before yours may still be unread here, and would be passed over.
  const askReceiptsFrom = useMemo<number | null>(() => {
    const own = (page?.messages ?? []).slice(-RECEIPTS_FOLLOWED).find((message) =>
      message.authorUserId !== null && message.authorUserId === meId);
    return page === undefined || own === undefined ? null : Math.min(page.cursor, own.cursor - 1);
  }, [page, meId]);
  useEffect(() => {
    if (selectedThreadId === null || askReceiptsFrom === null) return;
    // Counted in passes, not by the clock: a tablet asleep waits for nobody.
    let waited: number | null = null;
    let latest = 0;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      if (waited !== null) {
        waited += RECEIPTS_READ_EVERY_MS;
        if (waited < RECEIPTS_READ_GIVEN_MS) return;
      }
      waited = 0;
      latest += 1;
      const mine = latest;
      void fetchThread(selectedThreadId, false, askReceiptsFrom).finally(() => { if (mine === latest) waited = null; });
    }, RECEIPTS_READ_EVERY_MS);
    return () => { window.clearInterval(timer); };
  }, [selectedThreadId, askReceiptsFrom, fetchThread]);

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
  // What came while it was out of sight is read once it is looked at again.
  useEffect(() => {
    if (page === undefined || typeof document === "undefined") return;
    const markWhatIsSeen = (): void => {
      if (document.visibilityState !== "visible") return;
      for (const message of page.messages) {
        if (message.authorUserId === null || message.authorUserId === meId || marked.has(message.id)) continue;
        marked.add(message.id);
        void markReceipt(message.id, { mark: "read" }).catch(() => { marked.delete(message.id); });
      }
    };
    markWhatIsSeen();
    document.addEventListener("visibilitychange", markWhatIsSeen);
    return () => { document.removeEventListener("visibilitychange", markWhatIsSeen); };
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

  // --- sending ------------------------------------------------------------
  const submit = useCallback((): void => {
    if (selected === null || venueId === null || box.sending !== null) return;
    const body = box.words.trim();
    if (body === "") return;
    const { key: tabKey, label } = selected;
    const tried = box.tried?.words === body ? box.tried : { words: body, key: mintRequestKey(), unsure: false };
    changeBox(tabKey, (current) => ({ ...current, tried, sending: { words: body, intact: true }, failure: null }));
    void (async () => {
      let asked = false;
      try {
        let thread = selected.thread;
        if (thread === null) {
          // The floor's first note opens the floor's thread; get-or-create on
          // the server, so two phones writing at once share one thread.
          thread = await openThread(venueId, { audience: "staff-private", subject: "booking", bookingId });
          const opened = thread;
          setThreads((current) => (current ?? []).some((row) => row.id === opened.id) ? current : [...(current ?? []), opened]);
        }
        asked = true;
        const message = await sendMessage(thread.id, { body, idempotencyKey: tried.key });
        const threadId = thread.id;
        setPages((current) => {
          const next = new Map(current);
          next.set(threadId, withSent(current.get(threadId), message));
          return next;
        });
        changeBox(tabKey, landed);
      } catch (cause: unknown) {
        const failure = failureOf(cause, asked, tried);
        changeBox(tabKey, (current) => failed(current, failure));
        // Said only to the person who sent it, not to the next one signed in on the page.
        if (shown.current.person === person && shown.current.shownKey !== tabKey) setAnnouncement(`${failure.mark}: your message in “${label}”`);
      }
    })();
  }, [selected, venueId, box, changeBox, bookingId, person]);

  if (venueId === null || selected === null) return null;
  const clientFacing = selected.audience === "client-facing";
  const composerLabel = clientFacing ? "Reply to the client" : "Note to the floor";
  const loading = threads === null || (selectedThreadId !== null && page === undefined && !threadNotRead);
  const panelId = `vv-conversation-panel-${bookingId}`;

  return (
    <div className="vv-conversation" data-audience={selected.audience}>
      <div className="vv-conversation-tabs" role="tablist" aria-label={`Conversations for ${roomName}`}>
        {tabs.map((tab) => {
          const failure = tab.key === selected.key ? null : boxes.get(tab.key)?.failure ?? null;
          return <button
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
            {failure !== null && <span className="vv-conversation-tab-unsent">{failure.mark}</span>}
            {tab.audience === "client-facing" && <span className="vv-thread-badge">Client can read this</span>}
          </button>;
        })}
      </div>

      <div id={panelId} role="tabpanel" aria-labelledby={`vv-conversation-tab-${bookingId}-${selected.key}`} className="vv-conversation-panel">
        {neverRead && (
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
        ) : page === undefined || page.messages.length === 0 ? !neverRead && (
          <p className="vv-conversation-note">
            {selected.thread === null
              ? "No notes yet. The first one opens the floor’s thread for this slot."
              : "Nothing said here yet."}
          </p>
        ) : (
          <ol className="vv-messages" aria-label="Messages">
            {page.messages.map((message) => {
              const mine = message.authorUserId !== null && message.authorUserId === meId;
              const receipt = receiptLine(message, meId, nowMs);
              const canNote = !mine && message.kind !== "system" && !clientFacing;
              return (
                <li key={message.id} className="vv-message" data-kind={message.kind} data-mine={mine ? "true" : "false"}>
                  <p className="vv-message-who">
                    <span className="vv-message-author">{message.kind === "system" ? "Venviewer" : message.authorName}</span>
                    <time className="vv-message-when" dateTime={message.createdAt}>{whenSaid(message.createdAt, nowMs)}</time>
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
          <div className="vv-conversation-writing">
            <label className="vv-conversation-field">
              {composerLabel}
              <textarea
                // A box of its own for each tab and person: undo never brings back another's words.
                key={`${person}/${selected.key}`}
                value={box.words}
                maxLength={MESSAGE_BODY_MAX}
                rows={2}
                onChange={(event) => {
                  const words = event.target.value;
                  changeBox(selected.key, (current) => typed(current, words));
                  // Writing here chooses this tab, so a thread that comes back to the list never takes its place.
                  setSelectedKey(selected.key);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) { event.preventDefault(); submit(); }
                }}
              />
            </label>
            <p className="vv-conversation-as-read" aria-live="polite">
              {asReadAtMs !== null && <><span>Messages </span>as read at {formatWallTime(correctedNowMs(asReadAtMs), VENUE_TIME_ZONE)}</>}
            </p>
          </div>
          <div className="vv-conversation-actions">
            <button type="submit" className="vv-request-action vv-request-action--take" disabled={box.sending !== null || box.words.trim() === ""} aria-busy={box.sending !== null}>
              {box.sending !== null ? <ActivityIndicator size={16} /> : null}
              {box.sending !== null ? "Sending…" : "Send"}
            </button>
          </div>
          {box.failure !== null && <p className="vv-conversation-failure" role="alert">{failureSentence(box.failure, box.words)}</p>}
        </form>
      </div>
      <span className="vv-conversation-announcer" role="status" aria-live="polite">{announcement}</span>
    </div>
  );
}

export default SlotConversation;
