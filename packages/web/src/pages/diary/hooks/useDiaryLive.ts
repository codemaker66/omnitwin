import { useEffect, useRef, useState } from "react";
import type { DiaryCommand, DiaryCommandAck } from "@omnitwin/types";
import { API_URL } from "../../../config/env.js";
import { getAuthToken } from "../../../api/client.js";
import { observeServerNow } from "../../../lib/clock-offset.js";
import { comeBack, isHidden } from "../../../lib/when-looked-at.js";
import {
  COMMAND_ACK_TIMEOUT_MS,
  parseLiveMessage,
  type LivePresenceUser,
} from "../lib/live-protocol.js";
import {
  ChannelDispatchError,
  releaseDiaryCommandChannel,
  setDiaryCommandChannel,
  type DiaryCommandSender,
} from "../lib/diary-command-channel.js";

// ---------------------------------------------------------------------------
// useDiaryLive (T-497; Canon §15) — the Board's live subscription.
//
// Connects to /ws/diary, authenticates auto-save-style with the first
// message, answers heartbeats, and:
//   - diary.event  → onEvent() (the page refetches; server truth wins)
//   - presence     → colleague chips
//   - hello        → a fresh snapshot is pulled on EVERY hello, the first
//                    included (hallkeeper-web-4): the server sends this
//                    socket changes only from its join, just before the
//                    hello, so whatever was committed after the page's own
//                    read and before then is read again, never trusted to
//                    deltas. When onEvent says when its read has ended (it
//                    returns a promise), `connected` waits for it, so the
//                    board never says Live on the strength of an older read.
//   - reconnect    → exponential backoff, spread (lib/when-looked-at.ts),
//                    then a hello as above.
//   - hidden page  → a change, and a hello after a drop, are owed: the page
//                    reads once when it is looked at, as after a drop, and
//                    does not say Live before that read is in. Its first
//                    hello it reads at once.
//   - commands     → T-537: while authenticated, the hook registers a sender
//                    with the command-channel registry; api/diary.ts routes
//                    mutations through it. Acks settle in-flight promises by
//                    commandId; a drop rejects every in-flight command with
//                    a ChannelDispatchError carrying sent=true/false so the
//                    api layer can apply the per-kind retry policy (an
//                    unconfirmed create is never blindly retried over REST).
//
// Presence is advisory display, never a correctness mechanism (Canon §9).
// ---------------------------------------------------------------------------

const CLIENT_PING_MS = 15_000;

export interface DiaryLive {
  readonly connected: boolean;
  /** The line was up and has gone since: it is being made again. False until
   *  it has been up once, when it is still being made for the first time. */
  readonly dropped: boolean;
  /** Who else is here, as last said over the line; nobody while it is down,
   *  since nothing says who has come or gone. */
  readonly presence: readonly LivePresenceUser[];
}

export interface DiaryLiveOptions {
  /** What kind of screen this is (goal 19 S7), told on the auth frame so
   *  the office can read "Wall display live · Elaine's phone live". */
  readonly device?: "wall" | "phone" | "desk";
}

/** Why the page is asked to read again: this socket's first hello, a hello
 *  after a drop (or the first look at a page that missed something while it
 *  was hidden), or a colleague's change. */
export type DiaryLiveRefresh = "joined" | "rejoined" | "changed";

/**
 * @param onEvent Reads the page's snapshot again. It is called on every
 *   hello and every diary.event, and once for all that came while the page
 *   was hidden. A page that returns a promise settling when
 *   that read has landed or failed keeps `connected` false until then.
 */
export function useDiaryLive(
  enabled: boolean,
  onEvent: (why: DiaryLiveRefresh) => void | Promise<void>,
  options: DiaryLiveOptions = {},
): DiaryLive {
  const [connected, setConnected] = useState(false);
  const [dropped, setDropped] = useState(false);
  const [presence, setPresence] = useState<readonly LivePresenceUser[]>([]);
  const onEventRef = useRef(onEvent);
  onEventRef.current = onEvent;
  const device = options.device;

  useEffect(() => {
    if (!enabled || typeof WebSocket === "undefined") return;

    let disposed = false;
    let socket: WebSocket | null = null;
    let attempt = 0;
    let hadConnection = false;
    let callOffReturn: (() => void) | null = null;
    let pingTimer: number | null = null;

    // T-537: commands awaiting their ack, keyed by commandId.
    const inFlight = new Map<
      string,
      { resolve: (ack: DiaryCommandAck) => void; reject: (reason: Error) => void; timer: number }
    >();

    // Whatever sender THIS effect registered — released with an identity
    // check so a stale cleanup never tears down a successor's registration
    // (reviewer P2, T-537).
    let activeSender: DiaryCommandSender | null = null;

    const releaseChannel = (): void => {
      if (activeSender !== null) {
        releaseDiaryCommandChannel(activeSender);
        activeSender = null;
      }
    };

    const rejectAllInFlight = (reason: string): void => {
      for (const [, pending] of inFlight) {
        window.clearTimeout(pending.timer);
        // Everything in this map got past the pre-send guard and was handed
        // to ws.send — the server MAY have executed it (sent: true), so the
        // channel layer refuses a blind REST retry for creates.
        pending.reject(new ChannelDispatchError(true, reason));
      }
      inFlight.clear();
    };

    // The socket that has said hello; null while the line is down or being made.
    let greeted: WebSocket | null = null;
    // Something came while the page was hidden that it has not read.
    let owed = false;

    const readThenLive = (why: "joined" | "rejoined"): void => {
      const ws = greeted;
      const markLive = (): void => {
        if (disposed || ws === null || greeted !== ws) return;
        setConnected(true);
        setDropped(false);
      };
      const refreshed = onEventRef.current(why);
      if (refreshed instanceof Promise) void refreshed.then(markLive, markLive);
      else markLive();
    };

    const onShown = (): void => {
      if (!owed || isHidden()) return;
      owed = false;
      // What it shows may be hours old: Live waits for the read.
      setConnected(false);
      readThenLive("rejoined");
    };
    document.addEventListener("visibilitychange", onShown);

    const wsUrl = `${API_URL.replace(/^http/u, "ws")}/ws/diary`;

    const stopPing = (): void => {
      if (pingTimer !== null) {
        window.clearInterval(pingTimer);
        pingTimer = null;
      }
    };

    const scheduleReconnect = (): void => {
      if (disposed) return;
      setConnected(false);
      if (hadConnection) setDropped(true);
      setPresence([]);
      callOffReturn = comeBack(attempt, connect);
      attempt += 1;
    };

    function connect(): void {
      if (disposed) return;
      const ws = new WebSocket(wsUrl);
      socket = ws;

      ws.onopen = () => {
        void (async () => {
          const token = await getAuthToken();
          if (token === null || disposed) {
            ws.close();
            return;
          }
          ws.send(JSON.stringify(device === undefined ? { type: "auth", token } : { type: "auth", token, device }));
          stopPing();
          pingTimer = window.setInterval(() => {
            if (ws.readyState === WebSocket.OPEN) {
              ws.send(JSON.stringify({ type: "ping" }));
            }
          }, CLIENT_PING_MS);
        })();
      };

      ws.onmessage = (frame: MessageEvent) => {
        // A frame can already be queued when cleanup runs — never let it
        // resurrect state on an unmounted hook (review P2).
        if (disposed || socket !== ws) return;
        const message = parseLiveMessage(frame.data);
        if (message === null) return;
        // D9: every hello and every frame carries the server's clock.
        const clock = (message as { readonly serverNowMs?: number }).serverNowMs;
        if (clock !== undefined) observeServerNow(clock);
        if (message.type === "hello") {
          const why: DiaryLiveRefresh = hadConnection ? "rejoined" : "joined";
          hadConnection = true;
          greeted = ws;
          attempt = 0;
          setPresence(message.presence);
          // T-537: the channel is open for commands — register the sender.
          const sender: DiaryCommandSender = (command: DiaryCommand) => {
            return new Promise<DiaryCommandAck>((resolve, reject) => {
              if (socket !== ws || ws.readyState !== WebSocket.OPEN) {
                // Provably never dispatched — REST retry is safe (sent: false).
                reject(new ChannelDispatchError(false, "command channel closed"));
                return;
              }
              const timer = window.setTimeout(() => {
                inFlight.delete(command.commandId);
                // Sent but unacknowledged — the server may have executed it.
                reject(new ChannelDispatchError(true, "command ack timed out"));
              }, COMMAND_ACK_TIMEOUT_MS);
              inFlight.set(command.commandId, { resolve, reject, timer });
              try {
                ws.send(JSON.stringify({ type: "diary.command", command }));
              } catch {
                // A synchronous send throw means the frame never left.
                inFlight.delete(command.commandId);
                window.clearTimeout(timer);
                reject(new ChannelDispatchError(false, "command channel closed"));
              }
            });
          };
          activeSender = sender;
          setDiaryCommandChannel(sender);
          // Snapshot/delta doctrine: every hello, the first included, reads
          // again — never trust whatever was committed before this socket
          // joined, while it was offline or between the page's own read and
          // the join. Live waits for that read; one that fails ends the wait
          // too, because the socket is up and the page says its read failed.
          // A socket that has since dropped never says Live. On a hidden page
          // the read is owed: the line is up, and nobody reads what it says.
          if (why === "rejoined" && isHidden()) {
            owed = true;
            setConnected(true);
            setDropped(false);
          } else {
            readThenLive(why);
          }
          return;
        }
        if (message.type === "diary.ack") {
          const pending = inFlight.get(message.commandId);
          if (pending !== undefined) {
            inFlight.delete(message.commandId);
            window.clearTimeout(pending.timer);
            pending.resolve(message);
          }
          return;
        }
        if (message.type === "presence") {
          setPresence(message.users);
          return;
        }
        if (message.type === "diary.event") {
          if (isHidden()) owed = true;
          else void onEventRef.current("changed");
          return;
        }
        if (message.type === "ping") {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: "ping" }));
          }
          return;
        }
        if (message.type === "error") {
          ws.close();
        }
      };

      ws.onclose = () => {
        if (socket !== ws) return;
        socket = null;
        greeted = null;
        stopPing();
        // T-537: the channel died — unregister (identity-checked) and fail
        // every in-flight command; the api layer rules on each per its
        // retry policy (in-flight = sent, so creates refuse a blind retry).
        releaseChannel();
        rejectAllInFlight("command channel closed");
        scheduleReconnect();
      };

      ws.onerror = () => {
        ws.close();
      };
    }

    connect();

    return () => {
      disposed = true;
      document.removeEventListener("visibilitychange", onShown);
      callOffReturn?.();
      stopPing();
      releaseChannel();
      rejectAllInFlight("diary live unmounted");
      socket?.close();
      socket = null;
      setConnected(false);
      setDropped(false);
      setPresence([]);
    };
    // The screen's kind is told in the auth frame, so a change reconnects.
  }, [enabled, device]);

  return { connected, dropped, presence };
}
