// The earlier head's generated sessions, verbatim but told: each step of session 493 of the two-planner
// kind, and what each planner and the store held as it went, in plain words. Run with that head's files, it
// is the run that doubled a piece; run with this head's, it says what the same steps come to now.
import { mkdirSync, writeFileSync } from "node:fs";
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

const SESSIONS = 600;
/** The session told in plain words: the two-planner kind's 493rd. */
const TOLD = 493;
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
  const telling = count === 2 && seed === TOLD;
  const story: string[] = [];
  let toldFrom = Date.now();
  const say = (line: string): void => { if (telling) story.push(`${((Date.now() - toldFrom) / 1000).toFixed(3).padStart(8)} s  ${line}`); };
  const row101 = (): string => server.storedAt(101).map((row) => `${row.id.slice(-4)} at depth ${Number(row.positionZ).toFixed(2)}`).join(", ") || "nothing";
  const fateOf = server.fate;
  server.fate = (person) => {
    const fate = fateOf(person);
    say(`${person} sends a save, the store at revision ${String(server.revision)}: ${fate}`);
    return fate;
  };
  const failsOf = server.readFails;
  server.readFails = (person) => {
    const fails = failsOf(person);
    say(`${person} asks for the layout, the store at revision ${String(server.revision)}${fails ? ": the read fails" : ""}`);
    return fails;
  };
  vi.stubGlobal("fetch", server.fetch);
  const desks = PEOPLE.slice(0, count).map((person, index) => new Planner(pages[index] ?? pages[0]!, person, server));
  for (const desk of desks) desk.open();
  await vi.advanceTimersByTimeAsync(3_000);
  const startMs = Date.now();
  toldFrom = startMs;
  const stopTelling: (() => void)[] = [];
  if (telling) {
    for (const desk of desks) {
      let last = { revision: desk.state.configRevision, asked: false, saving: false, at101: "" };
      stopTelling.push(desk.page.store.useEditorStore.subscribe((state) => {
        const at101 = state.objects.filter((object) => Math.round(object.positionX) === 101)
          .map((object) => `${object.id.startsWith("local-") ? "unsaved" : object.id.slice(-4)} at depth ${object.positionZ.toFixed(2)}`).join(", ");
        const now = { revision: state.configRevision, asked: state.saveConflict !== null, saving: state.isSaving, at101 };
        if (now.revision !== last.revision) say(`${desk.person.name} now holds revision ${String(now.revision)}; the store holds at 101: ${row101()}`);
        if (now.asked !== last.asked) say(`${desk.person.name} ${now.asked ? "is asked to choose between versions" : "is no longer asked"}`);
        if (now.saving !== last.saving && !now.saving && state.saveError !== null) say(`${desk.person.name}'s save failed: ${state.saveError}`);
        if (now.at101 !== last.at101) say(`${desk.person.name}'s screen at 101: ${at101 || "nothing"}`);
        last = now;
      }));
    }
  }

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
      say(`${desk.person.name} answers "Keep mine"`);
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
          say(`${desk.person.name} presses on the piece at ${target === null ? "nothing" : String(placeOf(desk.state.objects.find((object) => object.id === target) ?? desk.state.objects[0]!))}`);
          token = desk.state.beginHistoryGesture();
        });
        schedule(at + 30, () => {
          depth += 0.25;
          if (target !== null && token !== null && desk.state.isHistoryGestureCurrent(token)) desk.state.updateObject(target, { positionZ: depth });
        });
        schedule(at + heldMs, () => { if (token !== null) { say(`${desk.person.name} lets go`); desk.state.endHistoryGesture(token); } });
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
          say(`${desk.person.name} places a piece at ${String(place)}`);
          desk.place(random() < 0.7 ? ROUND_TABLE : BANQUET_CHAIR, place);
        } else if (action < 0.46) {
          // A second piece identical to one of theirs still where it was placed.
          const twin = desk.state.objects.find((object) => own(placeOf(object)) && Math.abs(object.positionZ - 1) < 1e-9);
          if (twin === undefined) return;
          placed.set(placeOf(twin), (placed.get(placeOf(twin)) ?? 0) + 1);
          say(`${desk.person.name} places a second piece just like it at ${String(placeOf(twin))}`);
          desk.place(twin.assetDefinitionId, placeOf(twin));
        } else if (action < 0.74) {
          const target = pick();
          depth += 0.25;
          if (target !== undefined) {
            say(`${desk.person.name} moves the piece at ${String(placeOf(target))} to depth ${depth.toFixed(2)}`);
            desk.move(target.id, depth);
          }
        } else if (action < 0.84) {
          const target = pick();
          if (target === undefined) return;
          uncertain.add(placeOf(target));
          say(`${desk.person.name} takes away the piece at ${String(placeOf(target))}`);
          desk.takeAway(target.id);
        } else if (action < 0.94) {
          say(`${desk.person.name} undoes`);
          stepThroughHistory(() => { desk.state.undo(); });
        } else {
          say(`${desk.person.name} redoes`);
          stepThroughHistory(() => { desk.state.redo(); });
        }
      });
      at += between(150, 2_500);
    }

    if (random() < 0.5) {
      const dropAt = between(2_000, 15_000);
      schedule(dropAt, () => { say(`${desk.person.name}'s connection to the room drops`); server.dropRoom(desk.person.userId); });
      schedule(dropAt + between(300, 6_000), () => { say(`${desk.person.name}'s connection can come back`); server.restoreRoom(desk.person.userId); });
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
  say("every link is healthy from now on");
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
  if (telling) {
    for (const stop of stopTelling) stop();
    for (const commit of server.commits) {
      const where = (id: string): string => {
        const row = server.rows.find((stored) => stored.id === id);
        return row === undefined ? "since taken away" : `at ${String(Math.round(Number(row.positionX)))}`;
      };
      story.push(`revision ${String(commit.revision)} by ${commit.by}, ${commit.heard ? "answered" : "answer lost"}, placing ${String(commit.placed.length)}${commit.placed.length === 0 ? "" : ` (${commit.placed.map((id) => `${id.slice(-4)} ${where(id)}`).join(", ")})`}`);
    }
    story.push(`at the end the store holds at 101: ${row101()}`);
    story.push(`outcome: ${JSON.stringify(outcome)}`);
    process.stdout.write(`\nsession ${String(TOLD)} of two planners, told:\n${story.join("\n")}\n`);
    const out = process.env["LAB_OUT"];
    if (out !== undefined) {
      mkdirSync(`${out}/notes`, { recursive: true });
      writeFileSync(`${out}/notes/session-${String(TOLD)}-${process.env["LAB_REPLAY"] ?? "unnamed"}.txt`, `${story.join("\n")}\n`);
    }
  }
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

describe("the generated sessions of the earlier head, told", () => {
  it("runs six hundred sessions of one planner alone, as the earlier run did before the two-planner kind", async () => {
    vi.useFakeTimers();
    for (let seed = 1; seed <= SESSIONS; seed += 1) await session(seed, 1);
  }, 900_000);

  it(`runs the two-planner kind up to session ${String(TOLD)} and tells that one`, async () => {
    vi.useFakeTimers();
    let told: Outcome | null = null;
    for (let seed = 1; seed <= TOLD; seed += 1) told = await session(seed, 2);
    process.stdout.write(`told outcome: ${JSON.stringify(told)}\n`);
    // On the earlier head's own files, the replay is the run that doubled a piece at 101.
    if (process.env["LAB_REPLAY"] === "earlier-head") expect(told?.doubled).toContain(101);
  }, 900_000);
});
