import { randomUUID } from "node:crypto";
import websocket from "@fastify/websocket";
import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../../db/client.js";
import { LONGEST_TOKEN } from "../../middleware/rate-limit-identity.js";
import type { LiveLineLimits } from "../../middleware/rate-limits.js";
import { EscalationScheduler } from "../../services/escalation-scheduler.js";
import { registerDiaryLive } from "../../ws/diary-live.js";
import { registerLayoutSocket } from "../../ws/layout-socket.js";

// ---------------------------------------------------------------------------
// How the sign-in of a live line begins, on both lines, over real sockets and
// without a database. How it goes on is in rate-limit-team.test.ts (the count),
// and the deadline itself in socket-sign-in-deadline-postgres.test.ts.
// ---------------------------------------------------------------------------

const LINES = ["/ws/diary", `/ws/configurations/${randomUUID()}`] as const;
/** A length that nothing else here waits for. */
const DEADLINE_MS = 61_234;

describe("the sign-in of a live line", () => {
  let server: FastifyInstance;
  // Everybody has signed in too often, so whoever gets as far as the count is told RATE_LIMITED.
  const mayJudgeSignIn = vi.fn<LiveLineLimits["mayJudgeSignIn"]>(() => Promise.resolve(false));

  beforeEach(async () => {
    // The sweep of waiting requests starts with the Diary's line; it has its own cases.
    vi.spyOn(EscalationScheduler.prototype, "start").mockImplementation(() => undefined);
    mayJudgeSignIn.mockClear();
    const none = (): never => { throw new Error("TEST ONLY: no database"); };
    const db = Object.assign({} as Database, { select: none, transaction: none });
    const limits: LiveLineLimits = { opening: { config: { rateLimit: false }, onRequest: () => Promise.resolve() }, mayJudgeSignIn };
    server = Fastify();
    await server.register(websocket);
    await registerLayoutSocket(server, db, { limits, signInDeadlineMs: DEADLINE_MS });
    await registerDiaryLive(server, db, { limits, signInDeadlineMs: DEADLINE_MS });
    await server.ready();
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await server.close();
  });

  /** Opens a line, signs in there, waits until the server closes it and says the code it was told. */
  async function signIn(path: string, token: string): Promise<unknown> {
    const line = await server.injectWS(path);
    let code: unknown;
    line.on("message", (raw: Buffer) => { code = (JSON.parse(raw.toString("utf-8")) as Record<string, unknown>)["code"]; });
    const closed = new Promise<void>((resolve) => { line.once("close", () => { resolve(); }); });
    line.send(JSON.stringify({ type: "auth", token }));
    await closed;
    return code;
  }

  it.each(LINES)("is refused, with nothing done for it, when its token is longer than any real one, at %s", async (path) => {
    expect(await signIn(path, "x".repeat(LONGEST_TOKEN))).toBe("RATE_LIMITED");
    expect(mayJudgeSignIn).toHaveBeenCalledTimes(1);
    // As one that brings no token is.
    expect(await signIn(path, "")).toBe("UNAUTHORIZED");
    expect(await signIn(path, "x".repeat(LONGEST_TOKEN + 1))).toBe("UNAUTHORIZED");
    expect(mayJudgeSignIn).toHaveBeenCalledTimes(1);
  });

  it.each(LINES)("has its time begin when everything that listens to the line is in place, at %s", async (path) => {
    const timers = vi.spyOn(globalThis, "setTimeout");
    const begun = (): number => timers.mock.calls.filter(([, delay]) => delay === DEADLINE_MS).length;
    const listening: [string | symbol, number][] = [];
    server.websocketServer.once("connection", (socket) => {
      socket.on("newListener", (event: string | symbol) => {
        if (event === "message" || event === "close") listening.push([event, begun()]);
      });
    });
    const line = await server.injectWS(path);
    expect(listening).toEqual([["message", 0], ["close", 0]]);
    expect(begun()).toBe(1);
    line.terminate();
  });
});
