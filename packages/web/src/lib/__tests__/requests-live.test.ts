import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  __handleFrameForTests,
  __resetConversationCursorForTests,
  conversationCursor,
  requestsLiveListenerCount,
  subscribeRequestsLive,
  type RequestsLiveEvent,
} from "../requests-live.js";
import { __resetClockForTests, clockSampleCount } from "../clock-offset.js";
import { hideTab } from "../../test/hidden-tab.js";

vi.mock("../../api/client.js", () => ({ getAuthToken: () => Promise.resolve("token-1") }));

// ---------------------------------------------------------------------------
// The requests live channel — when it may open a socket at all.
//
// Written after CI caught the answer being wrong. The provider mounts above
// the router, so this channel is asked for on EVERY signed-in page. Under the
// E2E harness there is no websocket server behind the mocked API, and a
// refused handshake is a console error the BROWSER writes — no `catch` can
// swallow it, and the accessibility audit rightly refuses to ignore it. It
// failed 29 tests across two shards, on surfaces with nothing to do with
// requests.
//
// So: listeners still register and the snapshot is still fetched, but no
// socket is opened under the harness. The live path is proved against a real
// server instead, which is the only place it means anything.
// ---------------------------------------------------------------------------

interface E2EWindow extends Window {
  __OMNITWIN_E2E__?: boolean;
  __OMNITWIN_E2E_LIVE__?: boolean;
}

/** A socket that never opens, connects or errors: we only count construction. */
class InertSocket {
  static instances = 0;
  readonly readyState = 0;
  onopen: (() => void) | null = null;
  onmessage: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    InertSocket.instances += 1;
  }
  addEventListener(): void { /* the channel uses handler properties */ }
  send(): void { /* never reached in these tests */ }
  close(): void { /* never reached in these tests */ }
}

beforeEach(() => {
  InertSocket.instances = 0;
  // `vi.stubGlobal` is the house way to swap a global in a test: it takes the
  // replacement as `unknown`, so no cast is needed, and `unstubAllGlobals`
  // puts the real constructor back.
  vi.stubGlobal("WebSocket", InertSocket);
});

afterEach(() => {
  vi.unstubAllGlobals();
  delete (window as E2EWindow).__OMNITWIN_E2E__;
  delete (window as E2EWindow).__OMNITWIN_E2E_LIVE__;
});

/** A socket that opens when told to and records what it was sent. */
class RecordingSocket {
  static latest: RecordingSocket | null = null;
  static readonly OPEN = 1;
  readyState = 0;
  readonly sent: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: (() => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {
    RecordingSocket.latest = this;
  }
  open(): void {
    this.readyState = 1;
    this.onopen?.();
  }
  send(text: string): void { this.sent.push(text); }
  close(): void { this.readyState = 3; }
}

describe("the requests live channel", () => {
  it("authenticates as a listener, so its person is not counted on the Diary", async () => {
    vi.stubGlobal("WebSocket", RecordingSocket);
    const unsubscribe = subscribeRequestsLive(vi.fn());
    try {
      const socket = RecordingSocket.latest;
      if (socket === null) throw new Error("The channel should have opened a socket");
      socket.open();
      await vi.waitFor(() => { expect(socket.sent.length).toBeGreaterThan(0); });
      expect(JSON.parse(socket.sent[0] ?? "{}")).toEqual({ type: "auth", token: "token-1", presence: false });
    } finally {
      // The channel is module state: close it even when the case fails, so
      // the next case starts with no listener and no socket.
      unsubscribe();
    }
  });

  it("opens no socket under the E2E harness, and still accepts listeners", () => {
    (window as E2EWindow).__OMNITWIN_E2E__ = true;
    const unsubscribe = subscribeRequestsLive(vi.fn());
    expect(requestsLiveListenerCount()).toBe(1);
    expect(InertSocket.instances).toBe(0);
    unsubscribe();
    expect(requestsLiveListenerCount()).toBe(0);
  });

  it("opens its socket under the harness when the harness says a real server is behind it (goal 19 S4)", () => {
    (window as E2EWindow).__OMNITWIN_E2E__ = true;
    (window as E2EWindow).__OMNITWIN_E2E_LIVE__ = true;
    const unsubscribe = subscribeRequestsLive(vi.fn());
    expect(InertSocket.instances).toBe(1);
    unsubscribe();
    expect(requestsLiveListenerCount()).toBe(0);
  });

  it("announces a conversation frame, feeds the clock, and resumes from the last cursor on the next auth", async () => {
    vi.stubGlobal("WebSocket", RecordingSocket);
    __resetConversationCursorForTests();
    __resetClockForTests();
    const UUID = "00000000-0000-4000-8000-00000000f001";
    const heard: RequestsLiveEvent[] = [];
    const unsubscribe = subscribeRequestsLive((event) => { heard.push(event); });
    try {
      const socket = RecordingSocket.latest;
      if (socket === null) throw new Error("The channel should have opened a socket");
      socket.open();
      await vi.waitFor(() => { expect(socket.sent.length).toBeGreaterThan(0); });
      // A fresh app asks for no replay: it has no cursor yet.
      expect(JSON.parse(socket.sent[0] ?? "{}")).toEqual({ type: "auth", token: "token-1", presence: false });

      __handleFrameForTests(JSON.stringify({
        type: "conversation.event", venueId: UUID, kind: "message.sent", threadId: UUID, audience: "staff-private",
        subject: "booking", bookingId: UUID, eventId: null, requestId: null, messageId: UUID, cursor: 42,
        actorUserId: null, at: "2026-10-08T15:00:00.000Z", serverNowMs: Date.now() + 5_000,
      }));
      expect(heard.some((event) => event.kind === "conversation" && event.event.cursor === 42)).toBe(true);
      expect(conversationCursor()).toBe(42);
      expect(clockSampleCount()).toBe(1);

      __handleFrameForTests(JSON.stringify({ type: "conversation.caughtUp", cursor: 50, serverNowMs: Date.now() }));
      expect(heard.some((event) => event.kind === "caughtUp" && event.cursor === 50)).toBe(true);
      expect(conversationCursor()).toBe(50);
      expect(clockSampleCount()).toBe(2);
    } finally {
      unsubscribe();
    }

    // The next socket asks the server to replay everything after 50.
    const again = subscribeRequestsLive(vi.fn());
    try {
      const socket = RecordingSocket.latest;
      if (socket === null) throw new Error("The channel should have opened a second socket");
      socket.open();
      await vi.waitFor(() => { expect(socket.sent.length).toBeGreaterThan(0); });
      expect(JSON.parse(socket.sent[0] ?? "{}")).toEqual({ type: "auth", token: "token-1", presence: false, afterCursor: 50 });
    } finally {
      again();
      __resetConversationCursorForTests();
      __resetClockForTests();
    }
  });

  it("tells every surface to read again when it opens, the first time as after a drop: what came before was not heard", () => {
    const heard: RequestsLiveEvent[] = [];
    const unsubscribe = subscribeRequestsLive((event) => { heard.push(event); });
    try {
      __handleFrameForTests(JSON.stringify({ type: "hello", venueId: "venue-1", presence: [] }));
      expect(heard).toEqual([{ kind: "connection", connected: true }, { kind: "reconnected" }]);
      __handleFrameForTests(JSON.stringify({ type: "hello", venueId: "venue-1", presence: [] }));
      expect(heard.filter((event) => event.kind === "reconnected")).toHaveLength(2);
    } finally {
      unsubscribe();
    }
  });

  it("announces a fact about a room as an observation event (goal 19 S5)", () => {
    const heard: RequestsLiveEvent[] = [];
    const unsubscribe = subscribeRequestsLive((event) => { heard.push(event); });
    try {
      __handleFrameForTests(JSON.stringify({
        type: "observation.event",
        venueId: "venue-1",
        bookingId: "booking-1",
        spaceId: null,
        kind: "doors-open",
        observationId: "fact-1",
        observedAt: "2026-10-10T18:52:00.000Z",
        at: "2026-10-10T18:52:01.000Z",
      }));
      expect(heard).toContainEqual({ kind: "observation", venueId: "venue-1", bookingId: "booking-1" });
    } finally {
      unsubscribe();
    }
  });

  it("opens exactly one socket for any number of surfaces, outside the harness", () => {
    const first = subscribeRequestsLive(vi.fn());
    const second = subscribeRequestsLive(vi.fn());
    expect(requestsLiveListenerCount()).toBe(2);
    // One socket for the venue, however many slabs and counters are on screen.
    expect(InertSocket.instances).toBe(1);
    first();
    second();
    expect(requestsLiveListenerCount()).toBe(0);
  });
});

/** A line the test holds: it can go dead, as when the router behind the Wi-Fi
 *  stops passing anything on. A browser says nothing of that: the socket stays
 *  open, takes what is sent, and answers close() only much later. */
class HeldLine {
  static lines: HeldLine[] = [];
  static readonly OPEN = 1;
  readyState = 0;
  /** Whether what the page asks is answered, as the server answers a ping. */
  answers = false;
  readonly sent: { readonly type: string }[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((frame: { readonly data: string }) => void) | null = null;
  onclose: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) { HeldLine.lines.push(this); }
  send(text: string): void {
    const frame = JSON.parse(text) as { type: string };
    this.sent.push(frame);
    if (this.answers && frame.type === "ping") queueMicrotask(() => { this.receive({ type: "pong" }); });
  }
  close(): void { this.readyState = 2; }
  receive(frame: object): void { this.onmessage?.({ data: JSON.stringify(frame) }); }
  /** Accepted by the server, signed in and greeted. */
  async up(): Promise<void> {
    this.readyState = HeldLine.OPEN;
    this.onopen?.();
    await vi.advanceTimersByTimeAsync(0);
    this.receive({ type: "hello", venueId: "venue-1", presence: [] });
  }
}

describe("a live line that goes dead without a word", () => {
  const SECOND = 1_000;
  const MINUTE = 60 * SECOND;
  let heard: RequestsLiveEvent[] = [];
  let leave: () => void = () => undefined;

  function line(index: number): HeldLine {
    const found = HeldLine.lines[index];
    if (found === undefined) throw new Error(`no line ${String(index)}`);
    return found;
  }
  /** Time passes on a line that works: the server's ping comes every 20 seconds. */
  async function works(on: HeldLine, forMs: number): Promise<void> {
    for (let passed = 0; passed < forMs; passed += 20 * SECOND) {
      await vi.advanceTimersByTimeAsync(20 * SECOND);
      on.receive({ type: "ping", serverNowMs: Date.now() });
    }
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("WebSocket", HeldLine);
    HeldLine.lines = [];
    heard = [];
    leave = subscribeRequestsLive((event) => { heard.push(event); });
  });
  afterEach(() => {
    leave();
    vi.useRealTimers();
    __resetClockForTests();
  });

  it("is noticed within a minute and made again, and every list is read again once the new one is up", async () => {
    await line(0).up();
    await works(line(0), 2 * MINUTE);
    expect(heard).toEqual([{ kind: "connection", connected: true }, { kind: "reconnected" }]);
    heard = [];

    // The router dies. Nothing says so: the socket still reads as open.
    await vi.advanceTimersByTimeAsync(MINUTE);
    expect(heard).toEqual([{ kind: "connection", connected: false }]);
    expect(line(0).readyState).not.toBe(HeldLine.OPEN);

    await vi.advanceTimersByTimeAsync(2 * SECOND);
    expect(HeldLine.lines).toHaveLength(2);
    heard = [];
    await line(1).up();
    expect(heard).toEqual([{ kind: "connection", connected: true }, { kind: "reconnected" }]);

    // The browser gives the dead one up at last: that is nothing to the new one.
    heard = [];
    line(0).readyState = 3;
    line(0).onclose?.();
    await works(line(1), 2 * MINUTE);
    expect(heard).toEqual([]);
    expect(HeldLine.lines).toHaveLength(2);
  });

  it("keeps a line that works for as long as it works, and asks the server no more than before", async () => {
    await line(0).up();
    await works(line(0), 10 * MINUTE);
    expect(HeldLine.lines).toHaveLength(1);
    expect(heard).toEqual([{ kind: "connection", connected: true }, { kind: "reconnected" }]);
    // The sign-in, one ping of its own every 15 seconds, and one for each of the server's 30.
    expect(line(0).sent.map((frame) => frame.type)).toEqual(["auth", ...Array<string>(40 + 30).fill("ping")]);
  });

  it("is asked at the first look after the device has slept, and let go at the next, by the clock and not by counted looks", async () => {
    await line(0).up();
    await works(line(0), MINUTE);
    heard = [];
    vi.setSystemTime(Date.now() + 3 * 60 * MINUTE);
    await vi.advanceTimersByTimeAsync(30 * SECOND);
    expect(heard).toEqual([{ kind: "connection", connected: false }]);
  });

  it("is kept when it has outlived the sleep and answers", async () => {
    await line(0).up();
    line(0).answers = true;
    await works(line(0), MINUTE);
    heard = [];
    vi.setSystemTime(Date.now() + 50 * SECOND);
    await vi.advanceTimersByTimeAsync(2 * MINUTE);
    expect(heard).toEqual([]);
    expect(HeldLine.lines).toHaveLength(1);
  });

  it("is kept in a tab nobody looks at for as long as it answers, and let go within two minutes once it does not", async () => {
    const tab = hideTab();
    try {
      await line(0).up();
      line(0).answers = true;
      heard = [];
      await vi.advanceTimersByTimeAsync(30 * MINUTE);
      expect(heard).toEqual([]);
      expect(HeldLine.lines).toHaveLength(1);
      line(0).answers = false;
      await vi.advanceTimersByTimeAsync(2 * MINUTE);
      expect(heard).toEqual([{ kind: "connection", connected: false }]);
    } finally {
      tab.show();
    }
  });

  it("is noticed as soon when the device's clock was put back meanwhile", async () => {
    await line(0).up();
    vi.setSystemTime(Date.now() - 60 * MINUTE);
    await vi.advanceTimersByTimeAsync(MINUTE + 15 * SECOND);
    expect(heard.at(-1)).toEqual({ kind: "connection", connected: false });
  });

  it("is let go when nobody ever answers on it, before or after the sign-in, and tried again", async () => {
    // Never let in: the first line stays "connecting".
    await vi.advanceTimersByTimeAsync(MINUTE + 2 * SECOND);
    expect(HeldLine.lines).toHaveLength(2);
    // Let in, and the sign-in never answered.
    line(1).readyState = HeldLine.OPEN;
    line(1).onopen?.();
    await vi.advanceTimersByTimeAsync(MINUTE + 5 * SECOND);
    expect(line(1).sent[0]).toMatchObject({ type: "auth" });
    expect(HeldLine.lines).toHaveLength(3);
    expect(heard).toEqual([{ kind: "connection", connected: false }, { kind: "connection", connected: false }]);
  });

  it("is said to be down to a surface that opens while it is, and not once it is up again", async () => {
    await line(0).up();
    await vi.advanceTimersByTimeAsync(MINUTE);
    const late: RequestsLiveEvent[] = [];
    const leaveLate = subscribeRequestsLive((event) => { late.push(event); });
    expect(late).toEqual([{ kind: "connection", connected: false }]);
    await vi.advanceTimersByTimeAsync(2 * SECOND);
    await line(1).up();
    const later: RequestsLiveEvent[] = [];
    const leaveLater = subscribeRequestsLive((event) => { later.push(event); });
    expect(later).toEqual([]);
    leaveLate();
    leaveLater();
  });

  it("stops looking once nobody listens any more", async () => {
    await line(0).up();
    leave();
    heard = [];
    await vi.advanceTimersByTimeAsync(5 * MINUTE);
    expect(HeldLine.lines).toHaveLength(1);
    expect(heard).toEqual([]);
    expect(vi.getTimerCount()).toBe(0);
  });
});
