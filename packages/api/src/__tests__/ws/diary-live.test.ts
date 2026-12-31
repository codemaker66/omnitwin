import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import Fastify, { type FastifyInstance } from "fastify";
import websocket from "@fastify/websocket";
import { afterEach, describe, expect, it, vi } from "vitest";
import { STAFF_AUDIENCE_ROLES, USER_ROLES } from "@omnitwin/types";
import type { Database } from "../../db/client.js";
import { diaryCommands, users } from "../../db/schema.js";
import { __resetRegistryForTests, emit } from "../../observability/event-bus.js";
import { API_LOG_SERIALIZERS } from "../../observability/health-redaction.js";
import {
  DIARY_READ_ROLES, DiaryAuthMessage, DiaryLiveHub, registerDiaryLive, subscribeConversationFrames, subscribeRequestFrames,
  type DiaryLiveSocket,
} from "../../ws/diary-live.js";
import { DIARY_WRITE_ROLES } from "../../services/booking-mutations.js";
import { DiaryAccess, type ListeningPerson } from "../../ws/diary-access.js";
import { EscalationScheduler } from "../../services/escalation-scheduler.js";
import { openSocket } from "../helpers/open-socket.js";

const { reported } = vi.hoisted(() => ({ reported: vi.fn() }));
vi.mock("../../observability/sentry.js", async (importOriginal) => ({
  ...await importOriginal<typeof import("../../observability/sentry.js")>(),
  captureBackgroundError: reported,
}));

// ---------------------------------------------------------------------------
// Diary live hub (T-497; Canon §9/§15) — per-venue connection registry:
// presence (deduped by user), venue-scoped event fanout, heartbeat staleness
// sweep. Pure of timers: every method takes the clock as an argument.
// ---------------------------------------------------------------------------

const VENUE_A = "00000000-0000-4000-8000-0000000000a1";
const VENUE_B = "00000000-0000-4000-8000-0000000000b2";

interface FakeSocket extends DiaryLiveSocket {
  readonly sent: string[];
  closed: boolean;
}

function fakeSocket(): FakeSocket {
  const sent: string[] = [];
  const socket: FakeSocket = {
    sent,
    closed: false,
    send(text: string) {
      sent.push(text);
    },
    close() {
      socket.closed = true;
    },
  };
  return socket;
}

function messagesOf(socket: FakeSocket): { type: string }[] {
  return socket.sent.map((raw) => JSON.parse(raw) as { type: string });
}

describe("DiaryLiveHub", () => {
  // Goal 19 S7: the office reads which screens are on. One person on the
  // wall and on a phone is one entry with both devices, in a fixed order.
  it("names every kind of screen a person is on, once each, wall first", () => {
    const hub = new DiaryLiveHub();
    const wall = fakeSocket();
    const phone = fakeSocket();
    const phoneAgain = fakeSocket();
    const older = fakeSocket();
    hub.join(VENUE_A, phone, { userId: "u1", name: "Elaine", role: "hallkeeper" }, 1_000, { device: "phone" });
    hub.join(VENUE_A, wall, { userId: "u1", name: "Elaine", role: "hallkeeper" }, 2_000, { device: "wall" });
    hub.join(VENUE_A, phoneAgain, { userId: "u1", name: "Elaine", role: "hallkeeper" }, 3_000, { device: "phone" });
    hub.join(VENUE_A, older, { userId: "u2", name: "Fiona", role: "staff" }, 4_000);
    expect(hub.presenceFor(VENUE_A)).toEqual([
      { userId: "u1", name: "Elaine", role: "hallkeeper", devices: ["wall", "phone"] },
      { userId: "u2", name: "Fiona", role: "staff", devices: [] },
    ]);
    const lastPresence = messagesOf(older).filter((message) => message.type === "presence").at(-1);
    expect(lastPresence).toEqual(expect.objectContaining({ type: "presence", users: hub.presenceFor(VENUE_A) }));
  });

  it("joins a venue, broadcasts presence, and dedupes the same user twice", () => {
    const hub = new DiaryLiveHub();
    const first = fakeSocket();
    const second = fakeSocket();
    hub.join(VENUE_A, first, { userId: "u1", name: "Elaine", role: "hallkeeper" }, 1_000);
    hub.join(VENUE_A, second, { userId: "u1", name: "Elaine", role: "hallkeeper" }, 2_000);

    expect(hub.connectionCount(VENUE_A)).toBe(2);
    expect(hub.presenceFor(VENUE_A)).toEqual([
      { userId: "u1", name: "Elaine", role: "hallkeeper", devices: [] },
    ]);
    // Both sockets heard the presence broadcast triggered by the second join.
    expect(messagesOf(first).some((message) => message.type === "presence")).toBe(true);
  });

  it("fans events out only to the event's venue", () => {
    const hub = new DiaryLiveHub();
    const inVenue = fakeSocket();
    const otherVenue = fakeSocket();
    hub.join(VENUE_A, inVenue, { userId: "u1", name: "A", role: "staff" }, 1_000);
    hub.join(VENUE_B, otherVenue, { userId: "u2", name: "B", role: "staff" }, 1_000);

    hub.broadcast(VENUE_A, { type: "diary.event", kind: "booking.created" });

    expect(messagesOf(inVenue).some((message) => message.type === "diary.event")).toBe(true);
    expect(messagesOf(otherVenue).some((message) => message.type === "diary.event")).toBe(false);
  });

  it("leave removes the connection and re-broadcasts presence", () => {
    const hub = new DiaryLiveHub();
    const staying = fakeSocket();
    const leaving = fakeSocket();
    hub.join(VENUE_A, staying, { userId: "u1", name: "A", role: "staff" }, 1_000);
    const connection = hub.join(VENUE_A, leaving, { userId: "u2", name: "B", role: "staff" }, 1_000);

    hub.leave(VENUE_A, connection);

    expect(hub.connectionCount(VENUE_A)).toBe(1);
    expect(hub.presenceFor(VENUE_A)).toEqual([{ userId: "u1", name: "A", role: "staff", devices: [] }]);
  });

  it("sweeps connections with no inbound activity past the threshold and closes them", () => {
    const hub = new DiaryLiveHub();
    const fresh = fakeSocket();
    const stale = fakeSocket();
    const freshConnection = hub.join(VENUE_A, fresh, { userId: "u1", name: "A", role: "staff" }, 0);
    hub.join(VENUE_A, stale, { userId: "u2", name: "B", role: "staff" }, 0);

    hub.touch(freshConnection, 60_000);
    const swept = hub.sweepStale(80_000, 65_000);

    expect(swept).toBe(1);
    expect(stale.closed).toBe(true);
    expect(fresh.closed).toBe(false);
    expect(hub.presenceFor(VENUE_A)).toEqual([{ userId: "u1", name: "A", role: "staff", devices: [] }]);
  });

  // The requests channel rides this door from every floor page. T-619 made
  // the Diary's count name only colleagues who are there; a page that only
  // listens must not put its person "here".
  it("hears a listening connection's frames but never counts it as presence", () => {
    const hub = new DiaryLiveHub();
    const onDiary = fakeSocket();
    const listening = fakeSocket();
    hub.join(VENUE_A, onDiary, { userId: "u1", name: "Elaine", role: "hallkeeper" }, 0);
    const presenceFrames = (): number => messagesOf(onDiary).filter((message) => message.type === "presence").length;
    const before = presenceFrames();

    const listener = hub.join(VENUE_A, listening, { userId: "u2", name: "Fiona", role: "staff" }, 0, { present: false });

    expect(hub.presenceFor(VENUE_A)).toEqual([{ userId: "u1", name: "Elaine", role: "hallkeeper", devices: [] }]);
    expect(presenceFrames()).toBe(before);
    hub.broadcastToRoles(VENUE_A, ["staff"], { type: "request.event" });
    expect(messagesOf(listening).some((message) => message.type === "request.event")).toBe(true);

    hub.leave(VENUE_A, listener);
    expect(presenceFrames()).toBe(before);
    expect(hub.connectionCount(VENUE_A)).toBe(1);
  });

  it("takes a person's presence only from where they are, not from their listening page", () => {
    const hub = new DiaryLiveHub();
    const watcher = fakeSocket();
    hub.join(VENUE_A, watcher, { userId: "u9", name: "Watcher", role: "admin" }, 0);
    const diaryTab = hub.join(VENUE_A, fakeSocket(), { userId: "u1", name: "Elaine", role: "hallkeeper" }, 0);
    hub.join(VENUE_A, fakeSocket(), { userId: "u1", name: "Elaine", role: "hallkeeper" }, 0, { present: false });
    expect(hub.presenceFor(VENUE_A).map((person) => person.userId).sort()).toEqual(["u1", "u9"]);

    // Elaine closes the Diary; her other page still listens, but she has gone.
    hub.leave(VENUE_A, diaryTab);
    expect(hub.presenceFor(VENUE_A).map((person) => person.userId)).toEqual(["u9"]);
    const last = messagesOf(watcher).filter((message) => message.type === "presence").at(-1) as
      { type: string; users: readonly { userId: string }[] } | undefined;
    expect(last?.users.map((person) => person.userId)).toEqual(["u9"]);
  });

  it("send failures never break the fanout loop", () => {
    const hub = new DiaryLiveHub();
    const broken = fakeSocket();
    const healthy = fakeSocket();
    vi.spyOn(broken, "send").mockImplementation(() => {
      throw new Error("socket gone");
    });
    hub.join(VENUE_A, broken, { userId: "u1", name: "A", role: "staff" }, 0);
    hub.join(VENUE_A, healthy, { userId: "u2", name: "B", role: "staff" }, 0);

    expect(() => {
      hub.broadcast(VENUE_A, { type: "diary.event" });
    }).not.toThrow();
    expect(messagesOf(healthy).some((message) => message.type === "diary.event")).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Requests on the diary channel (Ship Friday slice 10). The guarantee: a frame
// reaches only the connections whose role is in the request's OWN stored
// audience, or the people an inbox copy names, in that venue and no other.
// Driven through the real event bus and a real hub, so the wiring is proved,
// not only the targeting.
// ---------------------------------------------------------------------------

describe("request frames reach only the request's own audience", () => {
  afterEach(() => { __resetRegistryForTests(); });

  const log = Fastify({ logger: false }).log;

  function floorAndBeyond(hub: DiaryLiveHub): Record<string, FakeSocket> {
    const people: Record<string, FakeSocket> = {};
    for (const role of ["hallkeeper", "staff", "manager", "admin", "sales"] as const) {
      people[role] = fakeSocket();
      hub.join(VENUE_A, people[role], { userId: `${role}-a`, name: role, role }, 0);
    }
    people["elsewhere"] = fakeSocket();
    hub.join(VENUE_B, people["elsewhere"], { userId: "hallkeeper-b", name: "B", role: "hallkeeper" }, 0);
    return people;
  }

  function framesOf(socket: FakeSocket, type: string): Record<string, unknown>[] {
    return socket.sent
      .map((raw) => JSON.parse(raw) as Record<string, unknown>)
      .filter((message) => message["type"] === type);
  }

  it("targets roles within the venue, and nobody beyond them", () => {
    const hub = new DiaryLiveHub();
    const people = floorAndBeyond(hub);
    hub.broadcastToRoles(VENUE_A, ["hallkeeper", "staff"], { type: "probe" });
    expect(framesOf(people["hallkeeper"] as FakeSocket, "probe")).toHaveLength(1);
    expect(framesOf(people["staff"] as FakeSocket, "probe")).toHaveLength(1);
    for (const outside of ["manager", "admin", "sales", "elsewhere"]) {
      expect(framesOf(people[outside] as FakeSocket, "probe"), outside).toHaveLength(0);
    }
  });

  it("targets named people within the venue, and nobody when nobody is named", () => {
    const hub = new DiaryLiveHub();
    const people = floorAndBeyond(hub);
    hub.broadcastToUsers(VENUE_A, ["admin-a"], { type: "probe" });
    hub.broadcastToUsers(VENUE_A, [], { type: "nobody" });
    expect(framesOf(people["admin"] as FakeSocket, "probe")).toHaveLength(1);
    for (const other of ["hallkeeper", "staff", "manager", "sales", "elsewhere"]) {
      expect(framesOf(people[other] as FakeSocket, "probe"), other).toHaveLength(0);
    }
    for (const socket of Object.values(people)) expect(framesOf(socket, "nobody")).toHaveLength(0);
  });

  it("routes a request change to its stored audience, and says only that something changed", () => {
    const hub = new DiaryLiveHub();
    const people = floorAndBeyond(hub);
    subscribeRequestFrames(hub);
    emit(log, "request.changed", {
      venueId: VENUE_A, kind: "request.created", requestId: "r-1", bookingId: "b-1", roomId: "room-1",
      state: "sent", audienceRoles: [...STAFF_AUDIENCE_ROLES], actorUserId: "hallkeeper-a",
      at: "2026-09-26T10:00:00.000Z",
    });
    for (const role of ["hallkeeper", "staff", "manager", "admin"]) {
      const frames = framesOf(people[role] as FakeSocket, "request.event");
      expect(frames, role).toHaveLength(1);
      // Goal 19 D5/D9: every frame also carries the server's clock.
      expect(Object.keys(frames[0] ?? {}).sort()).toEqual(
        ["at", "bookingId", "kind", "requestId", "roomId", "serverNowMs", "state", "type", "venueId"],
      );
    }
    expect(framesOf(people["sales"] as FakeSocket, "request.event")).toHaveLength(0);
    expect(framesOf(people["elsewhere"] as FakeSocket, "request.event")).toHaveLength(0);
  });

  it("delivers an escalation's inbox frame to the administrators it names, and no one else", () => {
    const hub = new DiaryLiveHub();
    const people = floorAndBeyond(hub);
    subscribeRequestFrames(hub);
    emit(log, "notification.created", {
      venueId: VENUE_A, audienceRoles: [], recipientUserIds: ["admin-a"], notificationIds: ["n-1"],
      title: "A request in Grand Hall is still waiting", severity: "urgent", at: "2026-09-26T10:03:00.000Z",
    });
    expect(framesOf(people["admin"] as FakeSocket, "notification.event")).toHaveLength(1);
    for (const other of ["hallkeeper", "staff", "manager", "sales", "elsewhere"]) {
      expect(framesOf(people[other] as FakeSocket, "notification.event"), other).toHaveLength(0);
    }
  });

  it("stops routing once the server has closed", () => {
    const hub = new DiaryLiveHub();
    const people = floorAndBeyond(hub);
    const unsubscribe = subscribeRequestFrames(hub);
    unsubscribe();
    emit(log, "request.changed", {
      venueId: VENUE_A, kind: "request.updated", requestId: "r-1", bookingId: null, roomId: "room-1",
      state: "accepted", audienceRoles: ["hallkeeper"], actorUserId: null, at: "2026-09-26T10:05:00.000Z",
    });
    expect(framesOf(people["hallkeeper"] as FakeSocket, "request.event")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// Conversation frames (goal 19 S2). A message landed: the frame reaches only
// the connections the thread's stored audience admits, decided per connection
// by the one arbiter; it says where and carries the cursor, never the words;
// and every frame the hub sends carries the server's clock.
// ---------------------------------------------------------------------------

describe("conversation frames reach only the connections the thread's audience admits", () => {
  afterEach(() => { __resetRegistryForTests(); });

  const log = Fastify({ logger: false }).log;

  function venueFloor(hub: DiaryLiveHub): Record<string, FakeSocket> {
    const people: Record<string, FakeSocket> = {};
    for (const role of ["hallkeeper", "staff", "manager", "admin", "sales"] as const) {
      people[role] = fakeSocket();
      hub.join(VENUE_A, people[role], { userId: `${role}-a`, name: role, role }, 0);
    }
    people["elsewhere"] = fakeSocket();
    hub.join(VENUE_B, people["elsewhere"], { userId: "admin-b", name: "B", role: "admin" }, 0);
    return people;
  }

  function frames(socket: FakeSocket, type: string): Record<string, unknown>[] {
    return socket.sent
      .map((raw) => JSON.parse(raw) as Record<string, unknown>)
      .filter((message) => message["type"] === type);
  }

  function landed(audience: "staff-private" | "client-facing", subject: "booking" | "request") {
    return {
      venueId: VENUE_A, kind: "message.sent" as const, threadId: "t-1", audience, subject,
      bookingId: "b-1", eventId: null, requestId: subject === "request" ? "r-1" : null,
      messageId: "m-1", cursor: 7, actorUserId: "staff-a", at: "2026-10-08T15:00:00.000Z",
    };
  }

  it("stamps every frame it sends with the server's clock", () => {
    const hub = new DiaryLiveHub(() => 1_234);
    const socket = fakeSocket();
    hub.join(VENUE_A, socket, { userId: "u1", name: "A", role: "staff" }, 0);
    hub.broadcast(VENUE_A, { type: "diary.event", kind: "booking.created" });
    hub.pingAll();
    const sent = socket.sent.map((raw) => JSON.parse(raw) as { serverNowMs?: number });
    expect(sent.length).toBeGreaterThanOrEqual(3);
    expect(sent.every((frame) => frame.serverNowMs === 1_234)).toBe(true);
  });

  it("sends a client-facing booking thread to the office and never to a hallkeeper or sales", () => {
    const hub = new DiaryLiveHub(() => 1);
    const people = venueFloor(hub);
    subscribeConversationFrames(hub, log);
    emit(log, "conversation.changed", landed("client-facing", "booking"));
    for (const role of ["staff", "manager", "admin"]) {
      expect(frames(people[role] as FakeSocket, "conversation.event"), role).toHaveLength(1);
    }
    for (const outside of ["hallkeeper", "sales", "elsewhere"]) {
      expect(frames(people[outside] as FakeSocket, "conversation.event"), outside).toHaveLength(0);
    }
  });

  it("sends a client-facing request thread to the hallkeeper too", () => {
    const hub = new DiaryLiveHub(() => 1);
    const people = venueFloor(hub);
    subscribeConversationFrames(hub, log);
    emit(log, "conversation.changed", landed("client-facing", "request"));
    for (const role of ["hallkeeper", "staff", "manager", "admin"]) {
      expect(frames(people[role] as FakeSocket, "conversation.event"), role).toHaveLength(1);
    }
    expect(frames(people["sales"] as FakeSocket, "conversation.event")).toHaveLength(0);
    expect(frames(people["elsewhere"] as FakeSocket, "conversation.event")).toHaveLength(0);
  });

  it("sends a staff-private thread to the whole floor and says where, never the words", () => {
    const hub = new DiaryLiveHub(() => 1);
    const people = venueFloor(hub);
    subscribeConversationFrames(hub, log);
    emit(log, "conversation.changed", landed("staff-private", "booking"));
    for (const role of ["hallkeeper", "staff", "manager", "admin"]) {
      const [frame] = frames(people[role] as FakeSocket, "conversation.event");
      expect(frame, role).toBeDefined();
      expect(Object.keys(frame ?? {}).sort()).toEqual([
        "actorUserId", "at", "audience", "bookingId", "cursor", "eventId", "kind", "messageId",
        "requestId", "serverNowMs", "subject", "threadId", "type", "venueId",
      ]);
      expect(frame?.["cursor"]).toBe(7);
    }
    expect(frames(people["sales"] as FakeSocket, "conversation.event")).toHaveLength(0);
    expect(frames(people["elsewhere"] as FakeSocket, "conversation.event")).toHaveLength(0);
  });

  it("stops routing once the server has closed", () => {
    const hub = new DiaryLiveHub(() => 1);
    const people = venueFloor(hub);
    const unsubscribe = subscribeConversationFrames(hub, log);
    unsubscribe();
    emit(log, "conversation.changed", landed("staff-private", "booking"));
    expect(frames(people["staff"] as FakeSocket, "conversation.event")).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// A real socket (Fastify injectWS) over a stub database, for the cases below.
// ---------------------------------------------------------------------------

const PERSON = { id: "00000000-0000-4000-8000-0000000000f1", name: "Fiona", role: "staff", venueId: VENUE_A, platformRole: "none", clerkId: null };

/** A read of any shape, answered with what its table holds. */
function selecting(answer: (table: unknown) => Promise<readonly unknown[]>): () => { from: (table: unknown) => unknown } {
  return () => ({
    from: (table) => {
      const query: unknown = new Proxy({}, {
        get: (_target, key) => key === "then"
          ? (...settle: Parameters<Promise<readonly unknown[]>["then"]>) => answer(table).then(...settle)
          : () => query,
      });
      return query;
    },
  });
}

const opened: { terminate(): void }[] = [];
let server: FastifyInstance | null = null;

afterEach(async () => {
  for (const socket of opened.splice(0)) socket.terminate();
  await server?.close();
  server = null;
  vi.useRealTimers();
  vi.restoreAllMocks();
  __resetRegistryForTests();
});

/** The live channel over this database, with the API's own log serializers,
 *  and one screen signing in to it as Fiona. */
async function screenOn(db: Database, lines: string[]) {
  // The sweep of waiting requests starts with the channel; it has its own cases.
  vi.spyOn(EscalationScheduler.prototype, "start").mockImplementation(() => undefined);
  reported.mockClear();
  server = Fastify({ logger: { level: "warn", serializers: API_LOG_SERIALIZERS, stream: { write: (line: string) => { lines.push(line); } } } });
  await server.register(websocket);
  await registerDiaryLive(server, db);
  await server.ready();
  const socket = await openSocket(server, "/ws/diary");
  opened.push(socket);
  const frames: Record<string, unknown>[] = [];
  let isClosed = false;
  socket.on("message", (raw: Buffer) => { frames.push(JSON.parse(raw.toString("utf-8")) as Record<string, unknown>); });
  socket.on("close", () => { isClosed = true; });
  const heard = (type: string): Promise<Record<string, unknown>> => vi.waitFor(() => {
    const frame = frames.find((candidate) => candidate["type"] === type);
    if (frame === undefined) throw new Error(`No ${type} frame; received ${JSON.stringify(frames)}`);
    return frame;
  }, { timeout: 5_000 });
  const closed = (): Promise<void> => vi.waitFor(() => { if (!isClosed) throw new Error("The screen is still open"); }, { timeout: 5_000 });
  socket.send(JSON.stringify({ type: "auth", token: JSON.stringify(PERSON) }));
  return { socket, heard, closed, isClosed: () => isClosed, log: server.log };
}

// ---------------------------------------------------------------------------
// Who may still listen is asked when it can have changed, not every few
// seconds: a wall display left on overnight kept the database awake all night.
// ---------------------------------------------------------------------------

describe("/ws/diary — who may still listen", () => {
  const BEAT_MS = 20_000;
  const HOUR_MS = 60 * 60_000;

  /** The people's table, counting its reads, answering as `now` says. */
  function people() {
    const table = {
      reads: 0,
      now: (): Promise<readonly unknown[]> => Promise.resolve([PERSON]),
    };
    const db = Object.assign({} as Database, {
      select: selecting((asked) => {
        if (asked !== users) return Promise.resolve([]);
        table.reads += 1;
        return table.now();
      }),
    });
    return { table, db };
  }
  const changed = (log: Parameters<typeof emit>[0], person: { userId: string | null; clerkId: string | null }): void => {
    emit(log, "access.changed", { ...person, at: new Date().toISOString() });
  };
  /** Only the beat and the net run on the made-up clock: the socket is a real one. */
  const beatsByHand = (): void => { vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] }); };

  it("asks the database nothing while an open screen's person has not changed, but for once an hour", async () => {
    beatsByHand();
    const { table, db } = people();
    const screen = await screenOn(db, []);
    await screen.heard("conversation.caughtUp");
    const signedIn = table.reads;
    await vi.advanceTimersByTimeAsync(10 * BEAT_MS);
    expect(table.reads - signedIn, "reads in ten beats").toBe(0);
    // Someone taken off by hand, where nothing says so: the net finds them.
    table.now = () => Promise.resolve([]);
    await vi.advanceTimersByTimeAsync(HOUR_MS);
    expect(table.reads - signedIn, "reads in the hour").toBe(1);
    await screen.closed();
  });

  it("ends a person's screen as soon as their access has changed, and asks nothing about anyone else's", async () => {
    const { table, db } = people();
    const screen = await screenOn(db, []);
    await screen.heard("conversation.caughtUp");
    const signedIn = table.reads;
    changed(screen.log, { userId: "00000000-0000-4000-8000-0000000000f2", clerkId: null });
    changed(screen.log, { userId: null, clerkId: "user_someone_else" });
    await new Promise((resolve) => setImmediate(resolve));
    expect(table.reads).toBe(signedIn);

    table.now = () => Promise.resolve([{ ...PERSON, venueId: null }]);
    changed(screen.log, { userId: PERSON.id, clerkId: null });
    expect(await screen.heard("error")).toMatchObject({ code: "FORBIDDEN", message: "Your access to this venue's diary has changed" });
    await screen.closed();
    expect(table.reads).toBe(signedIn + 1);
  });

  it("asks again at the next beat when the database could not say, and leaves the screen open until it can", async () => {
    beatsByHand();
    const { table, db } = people();
    const lines: string[] = [];
    const screen = await screenOn(db, lines);
    await screen.heard("conversation.caughtUp");
    const signedIn = table.reads;
    table.now = () => Promise.reject(new Error("TEST ONLY: the database went away"));
    changed(screen.log, { userId: PERSON.id, clerkId: null });
    await vi.waitFor(() => { expect(lines.join("")).toContain("diary-live access re-check failed; retried next beat"); });
    expect(screen.isClosed()).toBe(false);

    table.now = () => Promise.resolve([]);
    await vi.advanceTimersByTimeAsync(BEAT_MS);
    await screen.closed();
    expect(table.reads).toBe(signedIn + 2);
  });

  it("asks about a person whose access changed while they were signing in, as their screen joins", async () => {
    const { table, db } = people();
    // The sign-in is held where it reads who the person is.
    let answerSignIn: ((rows: readonly unknown[]) => void) | null = null;
    table.now = () => new Promise((resolve) => { answerSignIn = resolve; });
    const screen = await screenOn(db, []);
    const answer = await vi.waitFor(() => {
      if (answerSignIn === null) throw new Error("The sign-in has not asked yet");
      return answerSignIn;
    });
    table.now = () => Promise.resolve([]);
    changed(screen.log, { userId: PERSON.id, clerkId: null });
    answer([PERSON]);
    await screen.heard("hello");
    await screen.closed();
  });

  it("asks at once about a change told of just as the answer about another one lands", async () => {
    // However many steps after the first question the second change comes, down to the step in which the answers end.
    for (let steps = 0; steps <= 12; steps += 1) {
      const asked: ((person: ListeningPerson) => boolean)[] = [];
      const failed = vi.fn();
      const access = new DiaryAccess((about) => { asked.push(about); return Promise.resolve(); }, failed);
      access.changed({ userId: "first", clerkId: null });
      for (let step = 0; step < steps; step += 1) await Promise.resolve();
      access.changed({ userId: "second", clerkId: null });
      await new Promise((resolve) => { setImmediate(resolve); });
      expect(asked.some((about) => about({ userId: "second", clerkId: null })), `${String(steps)} steps later`).toBe(true);
      expect(failed).not.toHaveBeenCalled();
    }
  });
});

// ---------------------------------------------------------------------------
// A message that breaks before it is sent, and a sign-in that breaks. Each is
// answered in a frame, so nothing tells of it but the channel itself.
// ---------------------------------------------------------------------------

describe("/ws/diary — what breaks is told of", () => {
  const COMMAND_ID = "00000000-0000-4000-8000-00000000c0de";
  const WORDS = "Mrs MacLeod is allergic to nuts";
  /** A write that failed, as Drizzle raises one: its message quotes the values. */
  const broken = (): Error => new Error(`Failed query: insert into "messages" ("body") values ($1)\nparams: ${WORDS}`,
    { cause: new Error("TEST ONLY: the database went away") });

  /** Signed in, and from then on the conversation's own tables cannot be used. */
  async function screenWhoseMessagesBreak(lines: string[]) {
    const failure = broken();
    let away = false;
    const db = Object.assign({} as Database, {
      select: selecting((table) => away && table !== users ? Promise.reject(failure) : Promise.resolve(table === users ? [PERSON] : [])),
    });
    const screen = await screenOn(db, lines);
    await screen.heard("conversation.caughtUp");
    away = true;
    const send = (): void => {
      screen.socket.send(JSON.stringify({ type: "conversation.command", command: {
        kind: "message.send", commandId: COMMAND_ID, threadId: "00000000-0000-4000-8000-000000000003",
        payload: { body: WORDS, idempotencyKey: "00000000-0000-4000-8000-000000000004" },
      } }));
    };
    return { ...screen, send, failure };
  }

  it("logs and reports a message that broke, once, by its ids and never its words, and answers it as failed", async () => {
    const lines: string[] = [];
    const { send, heard, failure } = await screenWhoseMessagesBreak(lines);
    send();
    expect(await heard("conversation.ack")).toMatchObject({ commandId: COMMAND_ID, outcome: "rejected", status: 500, code: "COMMAND_FAILED",
      error: "The message could not be sent — try again" });
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({ event: "conversation.command_failed", commandId: COMMAND_ID, kind: "message.send", venueId: VENUE_A });
    expect(lines[0]).toContain("the database went away");
    expect(lines[0]).not.toContain("MacLeod");
    expect(lines[0]).not.toContain("allergic");
    expect(reported).toHaveBeenCalledExactlyOnceWith(failure, { "conversation.event": "conversation.command_failed", "conversation.command": "message.send" });
  });

  it("answers a message that broke though the log cannot be written", async () => {
    const { send, heard, log } = await screenWhoseMessagesBreak([]);
    vi.spyOn(log, "error").mockImplementation(() => { throw new Error("TEST ONLY: the disk is full"); });
    send();
    expect(await heard("conversation.ack")).toMatchObject({ commandId: COMMAND_ID, outcome: "rejected", code: "COMMAND_FAILED" });
  });

  it("logs and reports a sign-in that broke, and closes the screen with the answer it always gave", async () => {
    const lines: string[] = [];
    const away = new Error("TEST ONLY: the database went away");
    const db = Object.assign({} as Database, { select: selecting(() => Promise.reject(away)) });
    const screen = await screenOn(db, lines);
    expect(await screen.heard("error")).toMatchObject({ code: "AUTH_FAILED", message: "Could not authenticate the connection — reconnect and try again" });
    await screen.closed();
    expect(lines.map((line) => JSON.parse(line) as { event?: string })).toEqual([expect.objectContaining({ event: "diary-live.sign_in_failed" })]);
    expect(lines[0]).not.toContain(PERSON.name);
    expect(reported).toHaveBeenCalledExactlyOnceWith(away, { "diary.event": "diary-live.sign_in_failed" });
  });
});

// ---------------------------------------------------------------------------
// A booking change that breaks before it is carried out. It is answered
// calmly, so nothing tells of it but the channel itself. The database answers
// the sign-in, and then can no longer read one of its tables.
// ---------------------------------------------------------------------------

describe("/ws/diary — a booking change that breaks before it is carried out", () => {
  const COMMAND_ID = "00000000-0000-4000-8000-00000000c0de";

  it.each([
    ["who asks for it cannot be read", users],
    ["it was asked for before and what was done cannot be read", diaryCommands],
  ])("is logged once and reported once, by its ids, when %s", async (_what, unreadable) => {
    const broken = new Error("TEST ONLY: the database went away");
    let away = false;
    const db = Object.assign({} as Database, {
      select: selecting((table) => away && table === unreadable
        ? Promise.reject(broken)
        : Promise.resolve(table === users ? [PERSON] : [])),
      // Its id is recorded already, which the ledger's primary key says.
      transaction: () => Promise.reject(Object.assign(new Error("TEST ONLY: recorded before"), { code: "23505" })),
    });
    const lines: string[] = [];
    const { socket, heard } = await screenOn(db, lines);
    await heard("conversation.caughtUp");

    away = true;
    socket.send(JSON.stringify({ type: "diary.command", command: {
      kind: "booking.update", commandId: COMMAND_ID, bookingId: "00000000-0000-4000-8000-000000000003", payload: { title: "MacLeod ceilidh" },
    } }));
    expect(await heard("diary.ack")).toMatchObject({ commandId: COMMAND_ID, outcome: "rejected", status: 500, code: "COMMAND_FAILED" });

    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0] ?? "")).toMatchObject({
      event: "diary.command_failed", commandId: COMMAND_ID, kind: "booking.update", venueId: VENUE_A, err: { message: broken.message },
    });
    // Whose booking it was is not for a log.
    expect(lines[0]).not.toContain("MacLeod");
    expect(reported).toHaveBeenCalledExactlyOnceWith(broken, { "diary.event": "diary.command_failed", "diary.command": "booking.update" });
  });
});

describe("registerDiaryLive — source contract", () => {
  it("carries the conversation half: commands, cursor replay, caughtUp and the clock on every frame", async () => {
    const source = await readFile(resolve("src/ws/diary-live.ts"), "utf-8");
    expect(source).toContain('"conversation.command"');
    expect(source).toContain("executeConversationCommand");
    expect(source).toContain("afterCursor");
    expect(source).toContain('"conversation.caughtUp"');
    expect(source).toContain('subscribe("conversation.changed"');
    expect(source).toContain("serverNowMs: Date.now()");
    // Replay first, snapshot second: the replay runs after hello, and the
    // audience is re-checked per message by the one arbiter.
    const hello = source.indexOf('type: "hello"');
    const replay = source.indexOf("await replayConversation");
    expect(hello).toBeGreaterThan(-1);
    expect(replay).toBeGreaterThan(hello);
    expect(source).toContain("threadAudienceAdmits");
    // The landed-within-a-second measure is logged, never felt.
    expect(source).toContain('"conversation.fanout"');
    expect(source).toContain("latencyMs");
  });

  it("authenticates first, scopes to the user's venue, and admits read roles", async () => {
    const source = await readFile(resolve("src/ws/diary-live.ts"), "utf-8");
    expect(source).toContain("resolveWsUser");
    expect(source).toContain('"/ws/diary"');
    expect(source).toContain('server.get("/ws/diary", { websocket: true, exposeHeadRoute: false, ...options.limits?.opening }');
    // Read roles: staff/admin/hallkeeper (hallkeeper is read-facing but sees the diary).
    expect(source).toMatch(/hallkeeper/);
    // Presence is advisory, never a correctness mechanism.
    expect(source.toLowerCase()).toContain("advisory");
  });

  it("subscribes to the house event bus and cleans up on server close", async () => {
    const source = await readFile(resolve("src/ws/diary-live.ts"), "utf-8");
    expect(source).toContain('subscribe("diary.changed"');
    // A command's change goes to the booking's venue, not the connection's.
    expect(source).toContain("venueId: execution.changed.venueId");
    expect(source).toContain('server.addHook("onClose"');
    expect(source).toContain("clearInterval");
  });

  it("gives a command the server's log, where one that breaks is told of", async () => {
    const source = await readFile(resolve("src/ws/diary-live.ts"), "utf-8");
    expect(source).toContain("realDiaryCommandDeps(db, server.log)");
  });

  it("heartbeats every 20 seconds per Canon §15 and never holds the process open", async () => {
    const source = await readFile(resolve("src/ws/diary-live.ts"), "utf-8");
    expect(source).toContain("20_000");
    expect(source).toContain("heartbeat.unref()");
    expect(source).toContain("accessNet.unref()");
  });

  // Post-review hardening pins (slice-3 review P1/P2): the auth path must
  // never strand a connection or leak an unhandled rejection, in-flight auth
  // must not be aborted by a second frame, and a socket that closed during
  // the async auth must never join the hub.
  it("guards the async auth path — failure closes the socket instead of stranding it", async () => {
    const source = await readFile(resolve("src/ws/diary-live.ts"), "utf-8");
    // resolveWsUser + the profile lookup run inside try/catch…
    const tryIndex = source.indexOf("try {");
    const resolveIndex = source.indexOf("await resolveWsUser");
    expect(tryIndex).toBeGreaterThan(-1);
    expect(resolveIndex).toBeGreaterThan(tryIndex);
    // …and the catch answers with an error frame then closes.
    expect(source).toContain('code: "AUTH_FAILED"');
    const catchIndex = source.indexOf("} catch (error) {", resolveIndex);
    expect(catchIndex).toBeGreaterThan(-1);
    expect(source.indexOf("socket.close()", catchIndex)).toBeGreaterThan(catchIndex);
  });

  it("drops frames while auth is in flight instead of treating them as a failed auth", async () => {
    const source = await readFile(resolve("src/ws/diary-live.ts"), "utf-8");
    const inFlightGuard = source.indexOf("if (authenticating) return;");
    const parse = source.indexOf("AuthMessage.safeParse");
    expect(inFlightGuard).toBeGreaterThan(-1);
    expect(parse).toBeGreaterThan(inFlightGuard);
  });

  it("reads presence from the auth frame: absent is present, false only listens", async () => {
    expect(DiaryAuthMessage.parse({ type: "auth", token: "t" }).presence).toBeUndefined();
    expect(DiaryAuthMessage.parse({ type: "auth", token: "t", presence: false }).presence).toBe(false);
    expect(DiaryAuthMessage.safeParse({ type: "auth", token: "t", presence: "no" }).success).toBe(false);
    const source = await readFile(resolve("src/ws/diary-live.ts"), "utf-8");
    expect(source).toContain("DiaryAuthMessage.safeParse(data)");
    expect(source).toContain("{ present: auth.data.presence !== false }");
  });

  it("never joins a socket that closed while authentication was in flight", async () => {
    const source = await readFile(resolve("src/ws/diary-live.ts"), "utf-8");
    const livenessGuard = source.indexOf("if (closed || socket.readyState !== 1) return;");
    const join = source.indexOf("hub.join(");
    expect(livenessGuard).toBeGreaterThan(-1);
    expect(join).toBeGreaterThan(livenessGuard);
  });
});

// ---------------------------------------------------------------------------
// The diary read set (goal 18 §2 line 25, §6 decision 6a)
//
// Three role sets govern the diary and they are maintained in three files:
// this read set, DIARY_WRITE_ROLES in services/booking-mutations.ts, and
// DIARY_COMMAND_WRITE_ROLES in services/diary-commands.ts. The read set must
// be the widest — a role that may ink the diary but not watch it, or watch a
// slot change it cannot make, is a surface that half works.
// ---------------------------------------------------------------------------

describe("DIARY_READ_ROLES", () => {
  it("admits everyone who works the venue's day or its pipeline", () => {
    for (const role of ["staff", "admin", "manager", "hallkeeper", "sales"]) {
      expect(DIARY_READ_ROLES.has(role), `${role} may watch the diary`).toBe(true);
    }
  });

  it("refuses the customer roles and the event-scoped caterer", () => {
    for (const role of ["client", "planner", "caterer"]) {
      expect(DIARY_READ_ROLES.has(role), `${role} may not watch the diary`).toBe(false);
    }
  });

  it("refuses names outside the vocabulary", () => {
    for (const role of ["executive", "supplier", "future_role", ""]) {
      expect(DIARY_READ_ROLES.has(role)).toBe(false);
    }
  });

  it("is at least as wide as every role that may write the diary", () => {
    for (const role of USER_ROLES) {
      if (!DIARY_WRITE_ROLES.has(role)) continue;
      expect(
        DIARY_READ_ROLES.has(role),
        `${role} may ink the diary but could not watch it`,
      ).toBe(true);
    }
  });
});
