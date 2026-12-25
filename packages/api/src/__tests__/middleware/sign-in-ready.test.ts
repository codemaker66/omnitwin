import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Database } from "../../db/client.js";
import type { SignInReadyOptions } from "../../middleware/sign-in-ready.js";
import type * as SentryModule from "../../observability/sentry.js";
import { standInProvider, settled, until, type StandInProvider } from "../helpers/sign-in-provider-stand-in.js";

// ---------------------------------------------------------------------------
// When the provider and the database are asked behind the scenes, and when no
// longer. Who is on the team, and what a request then finds ready, is shown on
// a real database in sign-in-ready-postgres.test.ts; here the team is a list
// and its readings are counted.
// ---------------------------------------------------------------------------

const ownScope = vi.hoisted(() => vi.fn());
vi.mock("../../observability/sentry.js", async (importOriginal) => ({
  ...await importOriginal<typeof SentryModule>(),
  inOwnScope: (work: () => unknown): unknown => { ownScope(); return work(); },
}));

process.env["DATABASE_URL"] = "postgresql://mock:mock@127.0.0.1:1/mock";
process.env["JWT_SECRET"] = "test-jwt-secret-that-is-at-least-32-characters-long";

const { clearClerkEmailCache, evictClerkEmailCacheEntry, peopleHeld, resolveVerifiedClerkEmailWithFallback } = await import("../../middleware/clerk-email.js");
const { clearSigningKeys } = await import("../../middleware/clerk-keys.js");
const { PROVIDER_LIMIT_MS } = await import("../../middleware/sign-in-provider.js");
const { LOOK_EVERY_MS, startSignInReady } = await import("../../middleware/sign-in-ready.js");
const { buildServer, START_OPTIONS } = await import("../../index.js");
const { validateEnv } = await import("../../env.js");

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const looks = (ms: number): number => ms / LOOK_EVERY_MS;

let provider: StandInProvider;
let team: string[];
let teamReadings: number;
/** The database's answer waits for this, when there is one. */
let databaseHeld: Promise<void> | null;
let stops: (() => void)[];
const log = { info: vi.fn(), warn: vi.fn() };

/** The team as the one query answers it. */
interface TeamQuery {
  readonly from: () => TeamQuery;
  readonly where: () => TeamQuery;
  readonly orderBy: () => TeamQuery;
  readonly limit: () => Promise<{ readonly clerkId: string }[]>;
}
const teamQuery: TeamQuery = {
  from: () => teamQuery,
  where: () => teamQuery,
  orderBy: () => teamQuery,
  limit: async () => {
    teamReadings += 1;
    const rows = team.map((clerkId) => ({ clerkId }));
    await databaseHeld;
    return rows;
  },
};
const db = Object.assign({} as Database, { select: () => teamQuery });

function start(overrides: Partial<SignInReadyOptions> = {}): () => void {
  const stop = startSignInReady({ db, log, secretKey: "sk_test_stand_in", ...overrides });
  stops.push(stop);
  return stop;
}

const count = (kind: "keys" | "team" | "one"): number => provider.asked.filter((one) => one === kind).length;
const comes = (who: string): ReturnType<typeof resolveVerifiedClerkEmailWithFallback> => resolveVerifiedClerkEmailWithFallback({ sub: who }, who);
const somebodyComes = async (who: string): Promise<void> => { await comes(who); };

/** Moves the clock on, a look at a time, and lets each look finish. */
async function passes(ms: number): Promise<void> {
  for (let left = ms; left > 0; left -= LOOK_EVERY_MS) {
    await vi.advanceTimersByTimeAsync(Math.min(left, LOOK_EVERY_MS));
    await settled();
  }
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout", "setInterval", "clearInterval"] });
  vi.clearAllMocks();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  vi.stubEnv("CLERK_SECRET_KEY", "sk_test_stand_in");
  clearSigningKeys();
  clearClerkEmailCache();
  provider = standInProvider();
  team = ["user_a", "user_b"];
  for (const who of team) provider.person(who);
  teamReadings = 0;
  databaseHeld = null;
  stops = [];
});

afterEach(() => {
  for (const stop of stops) stop();
  vi.restoreAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("what the sign-in check needs is kept ready", () => {
  it("at the start and every half minute from then on, in two questions a time", async () => {
    start();
    await until(() => peopleHeld().length === 2, "the team is known");
    expect(provider.asked).toHaveLength(2);
    await passes(5 * MINUTE);
    expect([count("keys"), count("team"), count("one")]).toEqual([11, 11, 0]);
  });

  it("in a scope of its own each time, so that no request's error report carries these questions", async () => {
    start();
    expect(ownScope).toHaveBeenCalledTimes(1);
    await passes(5 * MINUTE);
    expect(ownScope).toHaveBeenCalledTimes(1 + looks(5 * MINUTE));
  });

  it("without the keys when one is given in the settings", async () => {
    start({ jwtKey: "PEM-KEY" });
    await until(() => peopleHeld().length === 2, "the team is known");
    expect(provider.asked).toEqual(["team"]);
  });

  it("reads the team from the database only while somebody is using Venviewer", async () => {
    start();
    await until(() => peopleHeld().length === 2, "the team is known");
    await passes(HOUR);
    const beforeAnybody = teamReadings;
    // The start, and the look half a minute after it.
    expect(beforeAnybody).toBe(2);

    await vi.advanceTimersByTimeAsync(10_000);
    await somebodyComes("user_a");
    await passes(20_000);
    expect(teamReadings).toBe(beforeAnybody + 1);
    // One more, half a minute after the request or later, and then no more.
    await passes(HOUR);
    expect(teamReadings).toBe(beforeAnybody + 2);

    // A notice changes who is on the team as a request can.
    evictClerkEmailCacheEntry("user_b");
    await passes(HOUR);
    expect(teamReadings).toBe(beforeAnybody + 3);
  });

  it("asks no more for somebody who has left the team, a minute after any request", async () => {
    start();
    await until(() => peopleHeld().length === 2, "the team is known");
    await passes(HOUR);
    await somebodyComes("user_a");
    team = ["user_a"];
    await passes(MINUTE);
    provider.teamAsked.length = 0;
    await passes(5 * MINUTE);
    expect(provider.teamAsked.every((ids) => ids.join() === "user_a")).toBe(true);
    expect(peopleHeld()).toEqual(["user_a"]);
  });

  it("holds nobody a day after the last request, and the team again soon after the next", async () => {
    start();
    await until(() => peopleHeld().length === 2, "the team is known");
    await somebodyComes("user_a");
    await passes(24 * HOUR + 6 * MINUTE);
    expect(peopleHeld()).toEqual([]);
    provider.asked.length = 0;
    await passes(HOUR);
    expect(count("team")).toBe(0);
    expect(count("keys")).toBe(looks(HOUR));

    await somebodyComes("user_b");
    expect(count("one")).toBe(1);
    await passes(LOOK_EVERY_MS);
    expect([...peopleHeld()].sort()).toEqual(["user_a", "user_b"]);
  }, 60_000);
});

describe("when the provider or the database does not answer", () => {
  it("it says so once, and once when all is well, naming nobody", async () => {
    start();
    await until(() => peopleHeld().length === 2, "the team is known");
    provider.mood = { refuses: 429 };
    await passes(10 * MINUTE);
    expect(log.warn).toHaveBeenCalledTimes(1);
    expect(log.warn.mock.calls[0]?.[0]).toEqual({ event: "sign_in_ready.failing", keys: "status 429", team: "status 429" });
    // One question of each kind at each look and no more, and nothing is held past its time.
    expect([count("keys"), count("team")]).toEqual([1 + looks(10 * MINUTE), 1 + looks(10 * MINUTE)]);
    expect(peopleHeld()).toEqual([]);

    provider.mood = "well";
    await passes(MINUTE);
    expect(log.info).toHaveBeenCalledTimes(1);
    expect(log.info.mock.calls[0]?.[0]).toEqual({ event: "sign_in_ready.well" });
    expect(peopleHeld()).toHaveLength(2);
    expect(JSON.stringify([log.warn.mock.calls, log.info.mock.calls])).not.toMatch(/user_|@/u);
  });

  it("lets everybody at work in, without a wait, while the provider takes six seconds for every answer", async () => {
    start();
    await until(() => peopleHeld().length === 2, "the team is known");
    provider.lateMs = 6_000;
    for (let tries = 0; tries < 45; tries += 1) {
      expect(await comes("user_a")).toMatchObject({ ok: true });
      await vi.advanceTimersByTimeAsync(20_000);
      await settled();
    }
    expect(log.warn).not.toHaveBeenCalled();
    // The first look had its answer at once, and the last has just begun. Each between them put the question for the keys twice.
    expect(count("keys")).toBe(2 * looks(15 * MINUTE));
  });

  it("asks a silent provider anew at each look, once the question of the one before is given up", async () => {
    provider.mood = "silent";
    start();
    await until(() => provider.asked.length === 2, "both questions have gone out");
    await vi.advanceTimersByTimeAsync(PROVIDER_LIMIT_MS);
    await settled();
    // Given up before the next look, and said so.
    expect(log.warn.mock.calls.map((line) => line[0] as unknown)).toEqual([{ event: "sign_in_ready.failing", keys: "TimeoutError", team: "TimeoutError" }]);
    await vi.advanceTimersByTimeAsync(LOOK_EVERY_MS - PROVIDER_LIMIT_MS);
    await settled();
    // For the keys, which somebody may wait for, five questions in that time; for the team, which nobody does, one.
    expect([count("keys"), count("team")]).toEqual([5 + 1, 1 + 1]);
    await passes(5 * MINUTE);
    expect([count("keys"), count("team")]).toEqual([5 * 11 + 1, 11 + 1]);
    expect(log.warn).toHaveBeenCalledTimes(1);
  });

  it("gives a silent database five seconds, and goes on asking for the people it last named", async () => {
    start();
    await until(() => peopleHeld().length === 2, "the team is known");
    await somebodyComes("user_a");
    databaseHeld = new Promise(() => undefined);
    provider.asked.length = 0;
    await passes(MINUTE);
    expect(log.warn.mock.calls.map((line) => line[0] as unknown)).toEqual([{ event: "sign_in_ready.failing", keys: "ok", team: "TimeoutError" }]);
    expect([count("keys"), count("team")]).toEqual([2, 2]);
    expect(peopleHeld()).toHaveLength(2);
  });
});

describe("the timer", () => {
  it("runs once however often it is started, stops when it is told to, and does not hold the process open", async () => {
    const intervals = vi.spyOn(globalThis, "setInterval");
    start();
    const stop = start();
    await until(() => peopleHeld().length === 2, "the team is known");
    for (const one of intervals.mock.results) expect((one.value as NodeJS.Timeout).hasRef()).toBe(false);

    provider.asked.length = 0;
    await passes(MINUTE);
    expect(provider.asked).toHaveLength(2 * looks(MINUTE));
    stop();
    provider.asked.length = 0;
    await passes(HOUR);
    expect(provider.asked).toEqual([]);
  });

  it("says nothing more once it is stopped, of a question that was still on its way", async () => {
    provider.mood = "silent";
    const stop = start();
    await until(() => provider.asked.length === 2, "both questions have gone out");
    stop();
    await passes(PROVIDER_LIMIT_MS);
    expect(log.warn).not.toHaveBeenCalled();
  });

  it("is asked for by the real start", async () => {
    expect(START_OPTIONS.signInReady).toBe(true);
    expect(await readFile(resolve("src/index.ts"), "utf8")).toContain("const server = await buildServer(env, START_OPTIONS);");
  });

  it("is not started by building a server, only with what the real start asks for, and stops with the server", async () => {
    vi.stubEnv("CLERK_JWT_KEY", "");
    vi.useRealTimers();
    vi.useFakeTimers({ toFake: ["setInterval", "clearInterval"] });
    const quiet = await buildServer(validateEnv());
    await vi.advanceTimersByTimeAsync(MINUTE);
    await settled();
    expect(provider.asked).toEqual([]);
    await quiet.close();

    const server = await buildServer(validateEnv(), START_OPTIONS);
    await until(() => count("keys") === 1, "the keys are asked for");
    await vi.advanceTimersByTimeAsync(LOOK_EVERY_MS);
    await until(() => count("keys") === 2, "they are asked for again");
    await server.close();
    await vi.advanceTimersByTimeAsync(HOUR);
    await settled();
    expect(count("keys")).toBe(2);
  }, 60_000);
});
