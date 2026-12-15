import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import {
  FIRST, Planner, SECOND, StandInServer, THIRD, loadPlannerPage, storedTable, until, type Person, type PlannerModules, type Timing,
} from "./stand-in-layout.js";
import { READ_REFUSED, READ_UNAVAILABLE, WatchedLink, joinTheRoom, type ReadFailure } from "./watched-link.js";

// ---------------------------------------------------------------------------
// Generated sessions of people working steadily in one layout, in the live
// room. For twenty seconds a planner moves, drags and presses their own two
// tables while a colleague saves a third, on links of many speeds; in some
// kinds the planner's room drops for a while, or their reads fail, or are
// refused, for moments. In the last kind both people are real planners, each
// with two tables of their own. What each does, and when, comes from the seed
// alone, so the same sessions run on every version of the store and the live
// client. Asked to choose a version, a planner answers "Keep mine" a moment
// later, as a person would, so every session is judged to its end; how often
// they were asked is counted.
//
// The rule, after a quiet forty seconds with every room up: nobody was asked;
// what is stored is each person's last word on their own tables; nothing is
// left unsaved; and each planner holds the newest revision, unless the last
// read they sent failed (the live client tries again on news, and none came).
// Ten seconds later still, nothing more has been read.
//
// Each kind also says how long each planner's change waited to be stored and
// the colleague's to be held, and the most saves and reads a planner sent in
// a minute.
// ---------------------------------------------------------------------------

const SESSIONS = 100;
const ACTIVE_MS = 20_000;
const QUIET_MS = 40_000;
const FOURTH = "00000000-0000-4000-8000-000000000004";
const ONE: Person = { userId: "planner-one", name: "Planner One" };
const TWO: Person = { userId: "planner-two", name: "Planner Two" };

let pages: PlannerModules[] = [];

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

interface Kind {
  readonly name: string;
  readonly drops: boolean;
  readonly failures: boolean;
  readonly refusals: boolean;
  readonly quickLink: boolean;
  /** The colleague is a second real planner, not a scripted one. */
  readonly twoPlanners: boolean;
}

interface Desk {
  readonly planner: Planner;
  readonly person: Person;
  /** Their own tables, and the last place each was given (along the room's depth). */
  readonly last: Map<string, number>;
  /** When each of their changes was made (ms into the session). */
  readonly changes: number[];
  readonly asks: { readonly at: number; readonly duringGesture: boolean }[];
}

interface Outcome {
  readonly seed: number;
  readonly asks: number;
  readonly asksDuringAGesture: number;
  readonly stillAsked: boolean;
  readonly unsaved: boolean;
  readonly lost: readonly string[];
  /** A planner does not hold the newest revision, and the last read they sent did not fail. */
  readonly behindUnexplained: boolean;
  /** A planner does not hold the newest revision, and the last read they sent failed. */
  readonly behindAfterAFailedRead: boolean;
  readonly lateReads: number;
  readonly saves: number;
  readonly refusedSaves: number;
  readonly reads: number;
  readonly mostSavesInAMinute: number;
  readonly mostReadsInAMinute: number;
  /** For each change of a planner's, how long until a save holding it was stored (null: never). */
  readonly ownWaits: readonly (number | null)[];
  /** For each save of the scripted colleague's, how long until the planner held it (null: never). */
  readonly colleagueWaits: readonly (number | null)[];
}

function between(random: () => number, low: number, high: number): number {
  return Math.round(low + random() * (high - low));
}

async function session(seed: number, kind: Kind): Promise<Outcome> {
  const random = seeded(seed);
  const timing: Timing = kind.quickLink
    ? { commitMs: between(random, 20, 80), answerMs: between(random, 1, 30), announceMs: 0, readMs: between(random, 60, 200) }
    : {
        commitMs: between(random, 20, 300), answerMs: between(random, 1, 300),
        announceMs: random() < 0.5 ? 0 : between(random, 1, 120), readMs: between(random, 40, 900),
      };
  const server = new StandInServer({
    timing,
    rows: [storedTable(FIRST, 1), storedTable(SECOND, 2), storedTable(THIRD, 3), storedTable(FOURTH, 4)],
  });
  const link = new WatchedLink(server);
  vi.stubGlobal("fetch", link.fetch);
  // The waits between a refused save's tries are drawn at random: from the seed too.
  const draws = vi.spyOn(Math, "random").mockImplementation(seeded(seed * 7_919 + 13));
  const people = kind.twoPlanners ? [ONE, TWO] : [ONE];
  const listener = kind.twoPlanners ? null : joinTheRoom(server, TWO);
  const desks: Desk[] = people.map((person, index) => ({
    planner: new Planner(pages[index] ?? pages[0]!, person, server),
    person,
    last: new Map<string, number>(index === 0 ? [[FIRST, 1], [SECOND, 1]] : [[THIRD, 1], [FOURTH, 1]]),
    changes: [],
    asks: [],
  }));
  for (const desk of desks) desk.planner.open();
  await vi.advanceTimersByTimeAsync(3_000);
  link.forget();
  const startMs = Date.now();
  const now = (): number => Date.now() - startMs;

  const stopCounting = desks.map((desk) => {
    const store = desk.planner.page.store;
    let answering = false;
    const answer = (): void => {
      if (store.useEditorStore.getState().saveConflict === null) { answering = false; return; }
      void store.useEditorStore.getState().keepMine(true).catch(() => false).finally(() => { setTimeout(answer, 500); });
    };
    return store.useEditorStore.subscribe((state, previous) => {
      if (state.saveConflict === null || previous.saveConflict !== null) return;
      desk.asks.push({ at: now(), duringGesture: store.isEditorGestureActive() });
      if (!answering) { answering = true; setTimeout(answer, 1_500); }
    });
  });

  const steps: { readonly at: number; readonly order: number; readonly run: () => void }[] = [];
  const schedule = (at: number, run: () => void): void => { steps.push({ at, order: steps.length, run }); };
  let value = 4;
  const next = (): number => { value = Math.round((value + 0.1) * 10) / 10; return value; };

  for (const desk of desks) {
    const own = [...desk.last.keys()];
    const state = (): Planner["state"] => desk.planner.state;
    let at = between(random, 0, 800);
    while (at < ACTIVE_MS) {
      const id = random() < 0.5 ? own[0]! : own[1]!;
      const kindOf = random();
      if (kindOf < 0.4) {
        const z = next();
        schedule(at, () => { desk.last.set(id, z); desk.changes.push(now()); desk.planner.move(id, z); });
        at += between(random, 150, 2_500);
        continue;
      }
      const heldMs = kindOf < 0.8 ? between(random, 100, 3_000) : between(random, 40, 600);
      let token: symbol | null = null;
      schedule(at, () => { token = state().beginHistoryGesture(); });
      if (kindOf < 0.8) {
        const z = next();
        schedule(at + 30, () => { desk.last.set(id, z); desk.changes.push(now()); state().updateObject(id, { positionZ: z }); });
      }
      schedule(at + heldMs, () => { if (token !== null) state().endHistoryGesture(token); });
      at += heldMs + between(random, 40, 1_500);
    }
  }

  // The scripted colleague: a save of their own table every so often.
  const colleagueLast = new Map<string, number>();
  const colleagueSaves: { readonly at: number; readonly revision: number }[] = [];
  if (!kind.twoPlanners) {
    colleagueLast.set(THIRD, 1);
    let saveAt = between(random, 100, 2_000);
    while (saveAt < ACTIVE_MS) {
      const z = next();
      schedule(saveAt, () => {
        colleagueLast.set(THIRD, z);
        server.colleagueMoves(TWO.userId, THIRD, z);
        colleagueSaves.push({ at: now(), revision: server.revision });
      });
      saveAt += between(random, 250, 4_000);
    }
  }

  for (const desk of desks) {
    if (kind.drops) {
      const dropAt = between(random, 2_000, 15_000);
      schedule(dropAt, () => { server.dropRoom(desk.person.userId); });
      schedule(dropAt + between(random, 300, 6_000), () => { server.restoreRoom(desk.person.userId); });
    }
    if (kind.failures) {
      const windows = Array.from({ length: between(random, 1, 4) }, () => {
        const from = between(random, 0, ACTIVE_MS);
        const why: ReadFailure = kind.refusals && random() < 0.5 ? READ_REFUSED : READ_UNAVAILABLE;
        return { person: desk.person.userId, from, to: from + between(random, 200, 1_500), why };
      });
      const before = link.readFails;
      link.readFails = (person) => windows.find((window) => window.person === person && now() >= window.from && now() <= window.to)?.why
        ?? before(person);
    }
  }

  const ordered = [...steps].sort((a, b) => a.at - b.at || a.order - b.order);
  for (const step of ordered) {
    await until(startMs, step.at);
    step.run();
  }
  await until(startMs, ACTIVE_MS + QUIET_MS);
  const readsBefore = link.reads.length;
  await until(startMs, ACTIVE_MS + QUIET_MS + 10_000);

  const stored = new Map(server.rows.map((row) => [row.id, Number(row.positionZ)]));
  const anyAsked = desks.some((desk) => desk.asks.length > 0);
  const lost: string[] = [];
  for (const desk of desks) {
    for (const [id, z] of desk.last) {
      // "Keep mine" puts one planner's copy over the other's by their own choice.
      if (kind.twoPlanners && anyAsked) continue;
      if (!(Math.abs((stored.get(id) ?? Number.NaN) - z) <= 0.0006)) lost.push(id);
    }
  }
  for (const [id, z] of colleagueLast) {
    if (!anyAsked && !(Math.abs((stored.get(id) ?? Number.NaN) - z) <= 0.0006)) lost.push(id);
  }
  const behind = desks.filter((desk) => desk.planner.state.configRevision !== server.revision);
  const lastReadFailed = (desk: Desk): boolean => {
    const own = link.reads.filter((read) => read.person === desk.person.userId);
    const lastRead = own.at(-1);
    return lastRead !== undefined && lastRead.status !== 200;
  };
  const landed = link.saves.filter((save) => save.status === 200);
  const ownWaits = desks.flatMap((desk) => desk.changes.map((at) => {
    const first = landed.find((save) => save.person === desk.person.userId && save.atMs - startMs > at);
    return first === undefined ? null : first.atMs - startMs + timing.commitMs - at;
  }));
  const held = desks[0]!.planner.held;
  const colleagueWaits = colleagueSaves.map((save) => {
    const taken = held.find((entry) => entry.revision >= save.revision);
    return taken === undefined ? null : Math.max(0, taken.atMs - startMs - save.at);
  });
  const outcome: Outcome = {
    seed,
    asks: desks.reduce((sum, desk) => sum + desk.asks.length, 0),
    asksDuringAGesture: desks.reduce((sum, desk) => sum + desk.asks.filter((ask) => ask.duringGesture).length, 0),
    stillAsked: desks.some((desk) => desk.planner.state.saveConflict !== null),
    unsaved: desks.some((desk) => desk.planner.state.isDirty || desk.planner.state.isSaving),
    lost,
    behindUnexplained: behind.some((desk) => !lastReadFailed(desk)),
    behindAfterAFailedRead: behind.some((desk) => lastReadFailed(desk)),
    lateReads: link.reads.length - readsBefore,
    saves: link.saves.length,
    refusedSaves: link.saves.filter((save) => save.status === 409).length,
    reads: link.reads.length,
    mostSavesInAMinute: Math.max(...desks.map((desk) => WatchedLink.mostInAMinute(link.saves.filter((save) => save.person === desk.person.userId)))),
    mostReadsInAMinute: Math.max(...desks.map((desk) => WatchedLink.mostInAMinute(link.reads.filter((read) => read.person === desk.person.userId)))),
    ownWaits,
    colleagueWaits,
  };
  for (const stop of stopCounting) stop();
  for (const desk of desks) desk.planner.close();
  listener?.close();
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  draws.mockRestore();
  return outcome;
}

beforeAll(async () => {
  pages = [await loadPlannerPage(), await loadPlannerPage()];
}, 180_000);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const KINDS: readonly Kind[] = [
  { name: "steady", drops: false, failures: false, refusals: false, quickLink: false, twoPlanners: false },
  { name: "steady-on-a-quick-link", drops: false, failures: false, refusals: false, quickLink: true, twoPlanners: false },
  { name: "room-drops", drops: true, failures: false, refusals: false, quickLink: false, twoPlanners: false },
  { name: "reads-fail-for-a-moment", drops: false, failures: true, refusals: false, quickLink: false, twoPlanners: false },
  { name: "room-drops-and-reads-fail", drops: true, failures: true, refusals: false, quickLink: false, twoPlanners: false },
  { name: "reads-fail-or-are-refused", drops: false, failures: true, refusals: true, quickLink: false, twoPlanners: false },
  { name: "two-planners-steady", drops: false, failures: false, refusals: false, quickLink: false, twoPlanners: true },
];

/** The value at this share of the sorted list (never: null), as a whole number of milliseconds. */
function share(sorted: readonly number[], at: number): number | "never" | null {
  if (sorted.length === 0) return null;
  const value = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * at))] ?? null;
  return value === Number.POSITIVE_INFINITY ? "never" : value;
}

function spread(waits: readonly (number | null)[]): Record<string, number | "never" | null> {
  const sorted = waits.map((wait) => wait ?? Number.POSITIVE_INFINITY).sort((a, b) => a - b);
  return { half: share(sorted, 0.5), ninety: share(sorted, 0.9), ninetyNine: share(sorted, 0.99), longest: share(sorted, 1) };
}

describe("generated sessions of people working steadily in one layout, in the live room", () => {
  for (const kind of KINDS) {
    it(`never asks anyone to choose a version, and loses and leaves nothing: ${kind.name}`, async () => {
      vi.useFakeTimers();
      const count = kind.twoPlanners ? Math.max(1, Math.round(SESSIONS / 5)) : SESSIONS;
      const outcomes: Outcome[] = [];
      for (let seed = 1; seed <= count; seed += 1) outcomes.push(await session(seed, kind));
      const seeds = (found: (outcome: Outcome) => boolean): { count: number; first: number[] } => {
        const matching = outcomes.filter(found).map((outcome) => outcome.seed);
        return { count: matching.length, first: matching.slice(0, 10) };
      };
      const sum = (of: (outcome: Outcome) => number): number => outcomes.reduce((total, outcome) => total + of(outcome), 0);
      const summary = {
        kind: kind.name,
        sessions: outcomes.length,
        sessionsAsked: seeds((outcome) => outcome.asks > 0),
        asks: sum((outcome) => outcome.asks),
        asksDuringAGesture: sum((outcome) => outcome.asksDuringAGesture),
        stillAsked: seeds((outcome) => outcome.stillAsked),
        unsaved: seeds((outcome) => outcome.unsaved),
        lost: seeds((outcome) => outcome.lost.length > 0),
        behindUnexplained: seeds((outcome) => outcome.behindUnexplained),
        behindAfterAFailedRead: seeds((outcome) => outcome.behindAfterAFailedRead),
        lateReads: sum((outcome) => outcome.lateReads),
        saves: sum((outcome) => outcome.saves),
        refusedSaves: sum((outcome) => outcome.refusedSaves),
        reads: sum((outcome) => outcome.reads),
        mostSavesInAMinute: Math.max(...outcomes.map((outcome) => outcome.mostSavesInAMinute)),
        mostReadsInAMinute: Math.max(...outcomes.map((outcome) => outcome.mostReadsInAMinute)),
        ownWaitMs: spread(outcomes.flatMap((outcome) => outcome.ownWaits)),
        colleagueWaitMs: spread(outcomes.flatMap((outcome) => outcome.colleagueWaits)),
      };
      process.stdout.write(`${JSON.stringify(summary)}\n`);
      expect({
        sessionsAsked: summary.sessionsAsked.count,
        sessionsStillAsked: summary.stillAsked.count,
        sessionsUnsaved: summary.unsaved.count,
        sessionsWithWorkLost: summary.lost.count,
        sessionsBehindWithoutAFailedRead: summary.behindUnexplained.count,
        lateReads: summary.lateReads,
        savesInAMinuteOverTheAllowance: summary.mostSavesInAMinute > 120,
      }).toEqual({
        sessionsAsked: 0,
        sessionsStillAsked: 0,
        sessionsUnsaved: 0,
        sessionsWithWorkLost: 0,
        sessionsBehindWithoutAFailedRead: 0,
        lateReads: 0,
        savesInAMinuteOverTheAllowance: false,
      });
    }, 1_800_000);
  }
});
