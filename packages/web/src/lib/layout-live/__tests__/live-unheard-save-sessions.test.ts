import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { EditorObject } from "../../../stores/editor-store.js";
import {
  BANQUET_CHAIR, Planner, ROUND_TABLE, StandInServer, loadPlannerPage, until, type PlannerModules, type SaveFate, type Timing,
} from "./stand-in-layout.js";

// ---------------------------------------------------------------------------
// Generated sessions: one planner alone, and two planners together in the
// room, each a page of its own. For twenty seconds each places, places a
// second piece identical to one of theirs, moves, drags, takes away, undoes
// and redoes, on links of many speeds, while saves are stored and their
// answers lost at random, reads fail, and rooms drop. Then every link is
// healthy; each person settles what they are asked, and their work goes.
//
// The rule, after a quiet minute: what is stored is what is on each screen;
// every piece placed is stored once, never more; and, where nobody was asked
// to choose between versions, none is missing that nobody took away.
//
// A planner touches a piece the other placed only once the other holds the
// revision that stored it: a person needs to see a table before moving it,
// and the case of a save whose every piece another person changed before its
// author read again is the named cases', not these.
// ---------------------------------------------------------------------------

const SESSIONS = 60;
const ACTIVE_MS = 20_000;
const PEOPLE = [{ userId: "planner-a", name: "Planner A" }, { userId: "planner-b", name: "Planner B" }];

const FATES: readonly (readonly [SaveFate, number])[] = [
  ["answered", 0.6],
  ["dropped-after-commit", 0.12],
  ["gateway-after-commit", 0.05],
  ["cut-off-after-commit", 0.04],
  ["misshapen-after-commit", 0.03],
  ["dropped-before-commit", 0.1],
  ["unavailable", 0.06],
];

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

interface Outcome {
  readonly seed: number;
  readonly asked: boolean;
  /** Pieces stored more often than they were placed, by where they stand across the room. */
  readonly doubled: readonly number[];
  /** Pieces stored less often than they were placed, though nobody took one away or undid it. */
  readonly lost: readonly number[];
  /** Where a screen and the stored layout differ. */
  readonly apart: readonly string[];
  readonly behind: boolean;
  readonly unsaved: boolean;
  /** Saves stored whose answer never came, with pieces in them. */
  readonly storedUnheard: number;
}

/** Each piece's place across the room is who placed it and which piece of theirs it is. */
function placeOf(object: EditorObject): number {
  return Math.round(object.positionX);
}

function countByPlace(objects: readonly EditorObject[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const object of objects) counts.set(placeOf(object), (counts.get(placeOf(object)) ?? 0) + 1);
  return counts;
}

async function session(seed: number, count: 1 | 2): Promise<Outcome> {
  const random = seeded(seed * 2 + count);
  const between = (low: number, high: number): number => Math.round(low + random() * (high - low));
  const timing: Timing = {
    commitMs: between(20, 300), answerMs: between(1, 300),
    announceMs: random() < 0.5 ? 0 : between(1, 120), readMs: between(40, 900),
  };
  const server = new StandInServer({ timing });
  let settling = false;
  server.fate = () => {
    if (settling) return "answered";
    let roll = random();
    for (const [fate, share] of FATES) {
      if (roll < share) return fate;
      roll -= share;
    }
    return "answered";
  };
  server.readFails = () => !settling && random() < 0.05;
  vi.stubGlobal("fetch", server.fetch);
  const desks = PEOPLE.slice(0, count).map((person, index) => new Planner(pages[index] ?? pages[0]!, person, server));
  for (const desk of desks) desk.open();
  await vi.advanceTimersByTimeAsync(3_000);
  const startMs = Date.now();

  const placed = new Map<number, number>();
  const uncertain = new Set<number>();
  let asked = false;
  let depth = 2;
  const steps: { readonly at: number; readonly order: number; readonly run: () => void }[] = [];
  const schedule = (at: number, run: () => void): void => { steps.push({ at, order: steps.length, run }); };

  desks.forEach((desk, index) => {
    const own = (place: number): boolean => place >= (index + 1) * 100 && place < (index + 2) * 100;
    let placedSoFar = 0;
    /** A piece this person can see as it stands: their own, one of the layout's, or one whose author has read it back. */
    const seen = (object: EditorObject): boolean => {
      const placedIn = server.placedIn.get(object.id);
      if (placedIn === undefined || placedIn.by === desk.person.userId) return true;
      const author = desks.find((other) => other.person.userId === placedIn.by);
      return author === undefined || (author.state.configRevision ?? 0) >= placedIn.revision;
    };
    const pick = (): EditorObject | undefined => {
      const choices = desk.state.objects.filter(seen);
      return choices[Math.floor(random() * choices.length)];
    };
    const answerAsked = (): boolean => {
      if (desk.state.saveConflict === null) return false;
      asked = true;
      void desk.state.keepMine(true);
      return true;
    };
    const stepThroughHistory = (step: () => void): void => {
      const before = countByPlace(desk.state.objects);
      step();
      const after = countByPlace(desk.state.objects);
      for (const place of new Set([...before.keys(), ...after.keys()])) {
        if (before.get(place) !== after.get(place)) uncertain.add(place);
      }
    };

    let at = between(0, 800);
    while (at < ACTIVE_MS) {
      const kind = random();
      if (kind < 0.12) {
        // A drag: pressed, moved at once, held, released.
        let token: symbol | null = null;
        let target: string | null = null;
        const heldMs = between(100, 2_500);
        schedule(at, () => {
          if (answerAsked()) return;
          target = pick()?.id ?? null;
          token = desk.state.beginHistoryGesture();
        });
        schedule(at + 30, () => {
          depth += 0.25;
          if (target !== null && token !== null && desk.state.isHistoryGestureCurrent(token)) desk.state.updateObject(target, { positionZ: depth });
        });
        schedule(at + heldMs, () => { if (token !== null) desk.state.endHistoryGesture(token); });
        at += heldMs + between(40, 1_200);
        continue;
      }
      schedule(at, () => {
        if (answerAsked()) return;
        const action = random();
        if (action < 0.38) {
          placedSoFar += 1;
          const place = (index + 1) * 100 + placedSoFar;
          placed.set(place, (placed.get(place) ?? 0) + 1);
          desk.place(random() < 0.7 ? ROUND_TABLE : BANQUET_CHAIR, place);
        } else if (action < 0.46) {
          // A second piece identical to one of theirs still where it was placed.
          const twin = desk.state.objects.find((object) => own(placeOf(object)) && Math.abs(object.positionZ - 1) < 1e-9);
          if (twin === undefined) return;
          placed.set(placeOf(twin), (placed.get(placeOf(twin)) ?? 0) + 1);
          desk.place(twin.assetDefinitionId, placeOf(twin));
        } else if (action < 0.74) {
          const target = pick();
          depth += 0.25;
          if (target !== undefined) desk.move(target.id, depth);
        } else if (action < 0.84) {
          const target = pick();
          if (target === undefined) return;
          uncertain.add(placeOf(target));
          desk.takeAway(target.id);
        } else if (action < 0.94) {
          stepThroughHistory(() => { desk.state.undo(); });
        } else {
          stepThroughHistory(() => { desk.state.redo(); });
        }
      });
      at += between(150, 2_500);
    }

    if (random() < 0.5) {
      const dropAt = between(2_000, 15_000);
      schedule(dropAt, () => { server.dropRoom(desk.person.userId); });
      schedule(dropAt + between(300, 6_000), () => { server.restoreRoom(desk.person.userId); });
    }
  });

  const ordered = [...steps].sort((a, b) => a.at - b.at || a.order - b.order);
  for (const step of ordered) {
    await until(startMs, step.at);
    step.run();
  }
  await until(startMs, ACTIVE_MS);

  // Every link healthy now. Each room is joined afresh, each person answers what they are asked, and their work goes.
  settling = true;
  const settledFrom = Math.max(ACTIVE_MS, Date.now() - startMs);
  for (const desk of desks) server.dropRoom(desk.person.userId);
  await until(startMs, settledFrom + 100);
  for (const desk of desks) server.restoreRoom(desk.person.userId);
  for (let round = 0; round < 4; round += 1) {
    await until(startMs, settledFrom + 6_000 + round * 15_000);
    for (const desk of desks) {
      if (desk.state.saveConflict === null) continue;
      asked = true;
      void desk.state.keepMine(true);
    }
    // One after the other, as two people's last changes go.
    for (const [index, desk] of desks.entries()) {
      await until(startMs, settledFrom + 11_000 + index * 2_000 + round * 15_000);
      void desk.page.bridge.flushAutoSave();
    }
  }
  await until(startMs, settledFrom + 90_000);

  const stored = countByPlace(server.rows.map((row) => desks[0]!.page.store.placedObjectToEditor(row)));
  const outcome: Outcome = {
    seed,
    asked,
    doubled: [...stored].filter(([place, times]) => place >= 100 && times > (placed.get(place) ?? 0)).map(([place]) => place),
    lost: asked ? [] : [...placed].filter(([place, times]) => !uncertain.has(place) && (stored.get(place) ?? 0) < times).map(([place]) => place),
    apart: desks.flatMap((desk) => desk.differencesFromStored().map((difference) => `${desk.person.name}: ${difference}`)),
    behind: desks.some((desk) => desk.state.configRevision !== server.revision),
    unsaved: desks.some((desk) => desk.state.isDirty || desk.state.isSaving || desk.state.saveConflict !== null),
    storedUnheard: server.commits.filter((commit) => !commit.heard && commit.placed.length > 0).length,
  };
  for (const desk of desks) desk.close();
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  return outcome;
}

beforeAll(async () => {
  pages = [await loadPlannerPage(), await loadPlannerPage()];
}, 180_000);

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("generated sessions with saves stored and their answers lost at random", () => {
  for (const count of [1, 2] as const) {
    const kind = count === 1 ? "one planner alone" : "two planners together";
    it(`ends each session with what is stored on every screen, each piece once: ${kind}`, async () => {
      vi.useFakeTimers();
      const outcomes: Outcome[] = [];
      for (let seed = 1; seed <= SESSIONS; seed += 1) outcomes.push(await session(seed, count));
      const seeds = (failed: (outcome: Outcome) => boolean): number[] => outcomes.filter(failed).map((outcome) => outcome.seed);
      const failing = seeds((outcome) => outcome.doubled.length > 0 || outcome.lost.length > 0 || outcome.apart.length > 0
        || outcome.behind || outcome.unsaved);
      const summary = {
        kind, sessions: outcomes.length, failing: failing.length,
        storedUnheard: outcomes.reduce((sum, outcome) => sum + outcome.storedUnheard, 0),
        asked: seeds((outcome) => outcome.asked).length,
        doubled: seeds((outcome) => outcome.doubled.length > 0),
        lost: seeds((outcome) => outcome.lost.length > 0),
        apart: seeds((outcome) => outcome.apart.length > 0),
        behind: seeds((outcome) => outcome.behind),
        unsaved: seeds((outcome) => outcome.unsaved),
      };
      process.stdout.write(`${JSON.stringify(summary)}\n`);
      const first = outcomes.find((outcome) => failing.includes(outcome.seed));
      if (first !== undefined) process.stdout.write(`first failing session: ${JSON.stringify(first)}\n`);
      expect({ failing: summary.failing, doubled: summary.doubled, lost: summary.lost, apart: summary.apart, behind: summary.behind, unsaved: summary.unsaved })
        .toEqual({ failing: 0, doubled: [], lost: [], apart: [], behind: [], unsaved: [] });
    }, 900_000);
  }
});
