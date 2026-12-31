import { z } from "zod";
import {
  ConversationCaughtUpSchema,
  ConversationCommandAckSchema,
  ConversationEventSchema,
  DiaryCommandAckSchema,
} from "@omnitwin/types";

// ---------------------------------------------------------------------------
// Diary live protocol (T-497; goal 19 S2) — the client half of /ws/diary.
// Pure parsing and reconnect arithmetic; the socket lifecycle lives in
// useDiaryLive. Every server frame may carry `serverNowMs`, the one clock
// (D9); the hook feeds it to lib/clock-offset.ts.
// ---------------------------------------------------------------------------

/** Optional on the frames this client has always known, so an older server
 *  still parses; required on the conversation frames, which are new. */
const ServerClock = z.number().int().positive().optional();

export const LivePresenceUserSchema = z.object({
  userId: z.string(),
  name: z.string(),
  role: z.string(),
  /** Every kind of screen the person is on (goal 19 S7). An older server
   *  sends none, so the field stays optional. */
  devices: z.array(z.enum(["wall", "phone", "desk"])).optional(),
});
export type LivePresenceUser = z.infer<typeof LivePresenceUserSchema>;

const HelloMessage = z.object({
  type: z.literal("hello"),
  venueId: z.string(),
  presence: z.array(LivePresenceUserSchema),
  serverNowMs: ServerClock,
});

const PresenceMessage = z.object({
  type: z.literal("presence"),
  users: z.array(LivePresenceUserSchema),
  serverNowMs: ServerClock,
});

const DiaryEventMessage = z.object({
  type: z.literal("diary.event"),
  kind: z.string(),
  bookingId: z.string(),
  actorUserId: z.string().nullable(),
  at: z.string(),
  serverNowMs: ServerClock,
});

const PingMessage = z.object({ type: z.literal("ping"), serverNowMs: ServerClock });
const PongMessage = z.object({ type: z.literal("pong"), serverNowMs: ServerClock });
const ErrorMessage = z.object({
  type: z.literal("error"),
  code: z.string(),
  message: z.string(),
});

export const LiveServerMessageSchema = z.discriminatedUnion("type", [
  HelloMessage,
  PresenceMessage,
  DiaryEventMessage,
  // T-537: command outcomes ride the same stream — the SHARED ack schema
  // (booking embedded and validated here, once).
  DiaryCommandAckSchema,
  // Goal 19 S2: the conversation half of the same socket.
  ConversationEventSchema,
  ConversationCaughtUpSchema,
  ConversationCommandAckSchema,
  PingMessage,
  PongMessage,
  ErrorMessage,
]);
export type LiveServerMessage = z.infer<typeof LiveServerMessageSchema>;

/** Parse a raw socket frame; unknown or malformed messages become null and
 *  are ignored (a newer server may speak a superset). */
export function parseLiveMessage(raw: unknown): LiveServerMessage | null {
  if (typeof raw !== "string") return null;
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return null;
  }
  const parsed = LiveServerMessageSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

export const RECONNECT_BASE_MS = 1_000;
export const RECONNECT_MAX_MS = 30_000;

/** How long a command waits for its ack before the api layer falls back to
 *  REST (T-537). Generous versus the p99 mutation, small versus a human. */
export const COMMAND_ACK_TIMEOUT_MS = 10_000;

/** How often a page looks at its line and asks the server for a sign of life. */
export const CLIENT_PING_MS = 15_000;

/** A line that has brought nothing for this long, a question of the page's own
 *  included, is dead. The server answers each ping of the page's at once. It
 *  sends its own every 20 seconds, but only to those it has let in. */
export const LINE_DEAD_AFTER_MS = 45_000;

export interface LineWatch {
  /** Something came: the server answered, or sent anything at all. */
  readonly heard: () => void;
  /** Asked at each look. A look that finds the line alive is followed by a
   *  ping, and the next one judges by whether anything has come since. Before
   *  the sign-in no ping is sent: there the opening itself is the question. */
  readonly isDead: () => boolean;
}

/**
 * Watches one line, from the moment it is asked for. A browser says nothing of
 * a line that dies without a goodbye (the router behind the Wi-Fi stops, the
 * device sleeps through the server's close): the socket goes on reading as
 * open for minutes, and close() on it is answered as late. So the page judges
 * by what comes in, asked at each look, and lets a dead line go itself.
 *
 * It reads the clock and never counts looks: a browser runs a hidden page's
 * timers once a minute, and a sleeping device runs none. For the same reason
 * silence alone proves nothing. Where only the page's own pings are answered,
 * a line that works is silent from one late look to the next, so none is let
 * go before it was asked and did not answer.
 */
export function watchLine(): LineWatch {
  let heardAtMs = Date.now();
  let asked = false;
  return {
    heard: () => {
      heardAtMs = Date.now();
      asked = false;
    },
    isDead: () => {
      const nowMs = Date.now();
      // The device's clock was put back: the wait begins again from here.
      if (nowMs < heardAtMs) heardAtMs = nowMs;
      const unanswered = asked;
      asked = true;
      return unanswered && nowMs - heardAtMs >= LINE_DEAD_AFTER_MS;
    },
  };
}

/** Exponential backoff (Canon §15: client exponential-backoff reconnect). */
export function nextBackoffMs(attempt: number): number {
  const clampedAttempt = Math.max(0, Math.min(attempt, 30));
  return Math.min(RECONNECT_BASE_MS * 2 ** clampedAttempt, RECONNECT_MAX_MS);
}
