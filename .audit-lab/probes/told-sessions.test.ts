// The committed generated sessions, six hundred of each kind in the same order, with three of them told step by
// step, and, for every spot that ends with more than one table, how often anyone placed one there.
import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { EditorObject } from "../../../stores/editor-store.js";
import {
  BANQUET_CHAIR, FIRST, Planner, ROUND_TABLE, SECOND, StandInServer, loadPlannerPage, oneSpotTwice, until,
  type PlannerModules, type SaveFate, type Timing,
} from "./stand-in-layout.js";

// ---------------------------------------------------------------------------
// Generated sessions, on links of many speeds, while saves are stored and
// their answers lost at random, reads fail and rooms drop. Three kinds:
//
// - one planner alone, working in bursts with pauses, so that most sessions
//   store a save whose answer never comes;
// - two planners, each placing on ground of their own, each moving, dressing,
//   taking away, undoing and redoing any piece, the other's too;
// - two planners filling one grid of spots with one kind of table, each
//   placing only where their screen shows the spot free, dressing any table
//   but the other's to look after where it stands, and moving or taking away a
//   table of the layout's that is theirs to look after.
//
// Then every link is healthy; each person answers what they are asked, and
// their work goes. After a quiet minute the rule: what is stored is on each
// screen; nothing is left to save; nothing a person placed, moved or took
// away is undone by anyone but a person (where nobody was asked to choose
// between versions); and no piece stands twice: never one person's pieces of
// one kind twice on one spot, and never one placed once standing in two
// places, but for what cannot be told apart (the save landed and the other
// person moved one of its pieces before its author read again). Two people
// placing on one spot that neither's screen showed taken still leaves two, as
// before: those are counted apart.
// ---------------------------------------------------------------------------

const SESSIONS = 600;
const TOLD = new Set(["own-ground:562", "one-grid:263", "one-grid:345"]);
const NOTES = `${process.env["LAB_OUT"] ?? "."}/notes`;
const ACTIVE_MS = 20_000;
const PEOPLE = [{ userId: "planner-a", name: "Planner A" }, { userId: "planner-b", name: "Planner B" }];
/** The spots of the one grid: x across, z along. */
const GRID = [10, 12, 14, 16].flatMap((x) => [10, 12].map((z) => [x, z] as const));
/** The table of the layout's each planner looks after in the one-grid kind: they alone move it or take it away. */
const LOOKED_AFTER = [FIRST, SECOND];

type Kind = "alone" | "own-ground" | "one-grid";
const KINDS: readonly Kind[] = ["alone", "own-ground", "one-grid"];

const FATES: readonly (readonly [SaveFate, number])[] = [
  ["answered", 0.5],
  ["dropped-after-commit", 0.16],
  ["gateway-after-commit", 0.06],
  ["cut-off-after-commit", 0.04],
  ["misshapen-after-commit", 0.03],
  ["sent-twice-after-commit", 0.05],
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
  /** Pieces placed once that stand in more than one place, not of what cannot be told apart. */
  readonly doubled: readonly number[];
  /** What cannot be told apart: the save landed and the other person moved the piece before its author read again. */
  readonly movedBeforeRead: readonly number[];
  /** Pieces placed and never taken away, gone. */
  readonly lost: readonly string[];
  /** A table of the layout's not where the person who looks after it left it. */
  readonly undone: readonly string[];
  /** One person's pieces of one kind on one spot, more than one, in the store or on a screen. */
  readonly oneSpotTwice: readonly string[];
  /** Spots holding two people's pieces of one kind, placed where neither's screen showed it taken. */
  readonly placedTogetherUnseen: number;
  /** Where a screen and the stored layout differ. */
  readonly apart: readonly string[];
  readonly behind: boolean;
  readonly unsaved: boolean;
  /** Saves stored whose answer never came. */
  readonly storedUnheard: number;
}

function spotOf(object: EditorObject): string {
  return `${object.positionX.toFixed(3)}|${object.positionZ.toFixed(3)}`;
}

/** Each piece's place across the room, in the kinds where it says who placed it and which piece of theirs it is. */
function placeOf(object: EditorObject): number {
  return Math.round(object.positionX);
}

async function session(seed: number, kind: Kind): Promise<Outcome> {
  const random = seeded(seed * 3 + KINDS.indexOf(kind));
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
  const telling = TOLD.has(`${kind}:${String(seed)}`);
  const story: string[] = [];
  let toldFrom = Date.now();
  const say = (line: string): void => { if (telling) story.push(`${((Date.now() - toldFrom) / 1000).toFixed(3).padStart(8)} s  ${line}`); };
  if (telling) {
    const fate = server.fate;
    server.fate = (person) => {
      const how = fate(person);
      say(`${person} sends a save from revision ${String(deskOf(person)?.state.configRevision)}, the store at ${String(server.revision)}: ${how}`);
      return how;
    };
    const fails = server.readFails;
    server.readFails = (person) => {
      const failing = fails(person);
      say(`${person} reads the layout, the store at ${String(server.revision)}${failing ? ": the read fails" : ""}`);
      return failing;
    };
    const drop = server.dropRoom.bind(server);
    server.dropRoom = (person) => { say(`${person}'s room drops`); drop(person); };
    const restore = server.restoreRoom.bind(server);
    server.restoreRoom = (person) => { say(`${person}'s room may come back`); restore(person); };
  }
  const deskOf = (person: string): Planner | undefined => desks.find((desk) => desk.person.userId === person);
  vi.stubGlobal("fetch", server.fetch);
  const desks: Planner[] = PEOPLE.slice(0, kind === "alone" ? 1 : 2).map((person, index) => new Planner(pages[index] ?? pages[0]!, person, server));
  for (const desk of desks) desk.open();
  await vi.advanceTimersByTimeAsync(3_000);
  const startMs = Date.now();
  toldFrom = startMs;
  const brief = (object: EditorObject): string => `${object.id.startsWith("local-") ? object.id : object.id.slice(-4)}@${object.positionX.toFixed(0)},${object.positionZ.toFixed(2)}`;
  const changes = (before: ReadonlySet<string>, after: ReadonlySet<string>): string => [
    ...[...after].filter((one) => !before.has(one)).map((one) => `+${one}`), ...[...before].filter((one) => !after.has(one)).map((one) => `-${one}`),
  ].join(" ");
  if (telling) {
    let stored = new Set<string>();
    for (const desk of desks) {
      let last = { revision: desk.state.configRevision, asked: false, held: new Set(desk.state.objects.map(brief)) };
      const place = desk.place.bind(desk);
      desk.place = (asset, x, z) => { say(`${desk.person.name} PLACES at ${String(x)},${String(z ?? 1)}`); return place(asset, x, z); };
      const move = desk.move.bind(desk);
      desk.move = (id, z) => { say(`${desk.person.name} MOVES ${id.slice(-8)} to depth ${String(z)}`); move(id, z); };
      const takeAway = desk.takeAway.bind(desk);
      desk.takeAway = (id) => { say(`${desk.person.name} TAKES AWAY ${id.slice(-8)}`); takeAway(id); };
      desk.page.store.useEditorStore.subscribe((state) => {
        const rows = new Set(server.rows.map((row) => brief(desk.page.store.placedObjectToEditor(row))));
        const inStore = changes(stored, rows);
        if (inStore !== "") say(`   the store, revision ${String(server.revision)} by ${server.commits.at(-1)?.by ?? "nobody"}: ${inStore}`);
        stored = rows;
        const now = { revision: state.configRevision, asked: state.saveConflict !== null, held: new Set(state.objects.map(brief)) };
        if (now.asked !== last.asked) say(`   ${desk.person.name} ${now.asked ? "IS ASKED which version" : "is no longer asked"}`);
        const held = changes(last.held, now.held);
        if (now.revision !== last.revision || held !== "") say(`   ${desk.person.name} at revision ${String(now.revision)}: ${held === "" ? "no change" : held}`);
        last = now;
      });
    }
  }

  /** Places across the room (alone and own ground): how often each was placed. */
  const placed = new Map<number, number>();
  /** Places a piece was taken away from, or came and went with an undo or redo: no lower bound there. */
  const uncertain = new Set<number>();
  /** One grid: the spots someone placed on. */
  const gridPlaced = new Set<string>();
  const gridPlacings = new Map<string, string[]>();
  /** One grid: the depth each looked-after table was last moved to, or null once taken away. */
  const lookedAfter = new Map<string, number | null>(LOOKED_AFTER.map((id) => [id, 1]));
  let asked = false;
  let depth = 2;
  const steps: { readonly at: number; readonly order: number; readonly run: () => void }[] = [];
  const schedule = (at: number, run: () => void): void => { steps.push({ at, order: steps.length, run }); };

  desks.forEach((desk, index) => {
    let placedSoFar = 0;
    const mine = LOOKED_AFTER[index] ?? FIRST;
    const theirs = LOOKED_AFTER[1 - index] ?? SECOND;
    const pick = (): EditorObject | undefined => {
      const choices = kind === "one-grid" ? desk.state.objects.filter((object) => object.id !== theirs) : desk.state.objects;
      return choices[Math.floor(random() * choices.length)];
    };
    const answerAsked = (): boolean => {
      if (desk.state.saveConflict === null) return false;
      asked = true;
      say(`${desk.person.name} answers KEEP MINE`);
      void desk.state.keepMine(true);
      return true;
    };
    const stepThroughHistory = (step: () => void): void => {
      const count = (objects: readonly EditorObject[]): Map<number, number> => {
        const counts = new Map<number, number>();
        for (const object of objects) counts.set(placeOf(object), (counts.get(placeOf(object)) ?? 0) + 1);
        return counts;
      };
      const before = count(desk.state.objects);
      step();
      const after = count(desk.state.objects);
      for (const place of new Set([...before.keys(), ...after.keys()])) {
        if (before.get(place) !== after.get(place)) uncertain.add(place);
      }
    };
    const dress = (target: EditorObject | undefined): void => {
      if (target === undefined) return;
      if (random() < 0.5) desk.state.setObjectNotes(target.id, `note ${String(between(1, 99))}`);
      else desk.state.setObjectDressing(target.id, { centerpiece: `centrepiece ${String(between(1, 99))}` });
    };
    const onOwnGround = (): void => {
      const action = random();
      if (action < 0.34) {
        placedSoFar += 1;
        const place = (index + 1) * 100 + placedSoFar;
        placed.set(place, (placed.get(place) ?? 0) + 1);
        desk.place(random() < 0.7 ? ROUND_TABLE : BANQUET_CHAIR, place);
      } else if (action < 0.56) {
        const target = pick();
        depth += 0.25;
        if (target !== undefined) desk.move(target.id, depth);
      } else if (action < 0.7) {
        dress(pick());
      } else if (action < 0.8) {
        const target = pick();
        if (target === undefined) return;
        uncertain.add(placeOf(target));
        desk.takeAway(target.id);
      } else if (action < 0.9) {
        stepThroughHistory(() => { say(`${desk.person.name} UNDOES`); desk.state.undo(); });
      } else {
        stepThroughHistory(() => { say(`${desk.person.name} REDOES`); desk.state.redo(); });
      }
    };
    const onOneGrid = (): void => {
      const action = random();
      if (action < 0.45) {
        // Only where the screen shows the spot free, with the layout as it stands now on the screen.
        if (desk.state.configRevision !== server.revision) return;
        const taken = new Set(desk.shown().map(spotOf));
        const free = GRID.filter(([x, z]) => !taken.has(`${x.toFixed(3)}|${z.toFixed(3)}`));
        const spot = free[Math.floor(random() * free.length)];
        if (spot === undefined) return;
        gridPlaced.add(`${spot[0].toFixed(3)}|${spot[1].toFixed(3)}`);
        gridPlacings.set(`${spot[0].toFixed(3)}|${spot[1].toFixed(3)}`, [...(gridPlacings.get(`${spot[0].toFixed(3)}|${spot[1].toFixed(3)}`) ?? []), desk.person.name]);
        desk.place(ROUND_TABLE, spot[0], spot[1]);
      } else if (action < 0.75) {
        dress(pick());
      } else if (action < 0.92) {
        if (!desk.state.objects.some((object) => object.id === mine)) return;
        depth += 0.25;
        lookedAfter.set(mine, depth);
        desk.move(mine, depth);
      } else {
        if (!desk.state.objects.some((object) => object.id === mine)) return;
        lookedAfter.set(mine, null);
        desk.takeAway(mine);
      }
    };

    let at = between(0, 800);
    while (at < ACTIVE_MS) {
      if (kind !== "one-grid" && random() < 0.12) {
        // A drag: pressed, moved at once, held, released.
        let token: symbol | null = null;
        let target: string | null = null;
        const heldMs = between(100, 2_500);
        schedule(at, () => {
          if (answerAsked()) return;
          target = pick()?.id ?? null;
          token = desk.state.beginHistoryGesture();
          say(`${desk.person.name} PRESSES on ${String(target).slice(-8)}`);
        });
        schedule(at + 30, () => {
          depth += 0.25;
          if (target !== null && token !== null && desk.state.isHistoryGestureCurrent(token)) desk.state.updateObject(target, { positionZ: depth });
        });
        schedule(at + heldMs, () => { if (token !== null) { say(`${desk.person.name} LETS GO`); desk.state.endHistoryGesture(token); } });
        at += heldMs + between(40, 1_200);
        continue;
      }
      schedule(at, () => {
        if (answerAsked()) return;
        if (kind === "one-grid") onOneGrid();
        else onOwnGround();
      });
      // Alone, the person works in bursts and pauses, so the autosave goes several times a session.
      at += kind === "alone" && random() < 0.5 ? between(3_200, 6_000) : between(150, 1_500);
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
      say(`${desk.person.name} answers KEEP MINE`);
      void desk.state.keepMine(true);
    }
    // One after the other, as two people's last changes go.
    for (const [index, desk] of desks.entries()) {
      await until(startMs, settledFrom + 11_000 + index * 2_000 + round * 15_000);
      void desk.page.bridge.flushAutoSave();
    }
  }
  await until(startMs, settledFrom + 90_000);

  const toEditor = desks[0]!.page.store.placedObjectToEditor;
  const stored = server.rows.map(toEditor);

  // Pieces placed once that stand in more than one place.
  const storedAtPlace = new Map<number, number>();
  for (const object of stored) storedAtPlace.set(placeOf(object), (storedAtPlace.get(placeOf(object)) ?? 0) + 1);
  const twice = kind === "one-grid" ? [] : [...storedAtPlace].filter(([place, times]) => place >= 100 && times > (placed.get(place) ?? 0)).map(([place]) => place);
  /** The save that placed the piece landed unheard, and the other person moved or removed its row before its author read again. */
  const movedBeforeRead = (place: number): boolean => server.commits.some((commit) => {
    if (commit.heard) return false;
    const author = desks.find((desk) => desk.person.userId === commit.by);
    const readAgain = author?.heldFrom(commit.revision) ?? Number.POSITIVE_INFINITY;
    return commit.placed.some((row) => Math.round(server.placedIn.get(row)?.positionX ?? -1) === place
      && server.commits.some((later) => later.by !== commit.by && later.revision > commit.revision && later.revision <= readAgain
        && (later.moved.includes(row) || later.removed.includes(row))));
  });

  // Pieces of one kind on one spot, in the store and on each screen: one person's twice, or two people's.
  const views = [stored, ...desks.map((desk) => desk.shown())];
  const ownerOf = (id: string, view: number): string => {
    if (id.startsWith("local-")) return desks[view - 1]?.person.userId ?? "unknown";
    // The other person's live drawing of a piece they have not saved: "remote:<connection>:<their id>".
    if (id.startsWith("remote:")) return id.split(":").slice(0, 2).join(":");
    return server.placedIn.get(id)?.by ?? "layout";
  };
  const spots = views.flatMap((pieces, view) => oneSpotTwice(pieces).map((ids) => ({ ids, view, owners: ids.map((id) => ownerOf(id, view)) })));
  const onePersonTwice = spots.filter(({ owners }) => new Set(owners).size < owners.length);

  const outcome: Outcome = {
    seed,
    asked,
    doubled: twice.filter((place) => !movedBeforeRead(place)),
    movedBeforeRead: twice.filter(movedBeforeRead),
    lost: asked ? [] : kind === "one-grid"
      ? [...gridPlaced].filter((spot) => !stored.some((object) => spotOf(object) === spot))
      : [...placed].filter(([place, times]) => !uncertain.has(place) && (storedAtPlace.get(place) ?? 0) < times).map(([place]) => String(place)),
    undone: asked || kind !== "one-grid" ? [] : [...lookedAfter].filter(([id, wanted]) => {
      const now = stored.find((object) => object.id === id);
      return wanted === null ? now !== undefined : now === undefined || Math.abs(now.positionZ - wanted) > 0.0006;
    }).map(([id]) => id),
    oneSpotTwice: onePersonTwice.map(({ ids, view }) => `${view === 0 ? "stored" : `screen ${String(view)}`}: ${ids.join(", ")}`),
    placedTogetherUnseen: spots.length - onePersonTwice.length,
    apart: desks.flatMap((desk) => desk.differencesFromStored().map((difference) => `${desk.person.name}: ${difference}`)),
    behind: desks.some((desk) => desk.state.configRevision !== server.revision),
    unsaved: desks.some((desk) => desk.state.isDirty || desk.state.isSaving || desk.state.saveConflict !== null),
    storedUnheard: server.commits.filter((commit) => !commit.heard).length,
  };
  mkdirSync(NOTES, { recursive: true });
  const crowded = oneSpotTwice(stored).map((ids) => {
    const at = stored.find((object) => object.id === ids[0]);
    const spot = at === undefined ? "" : spotOf(at);
    const placings = kind === "one-grid" ? gridPlacings.get(spot) ?? [] : Array.from({ length: at === undefined ? 0 : placed.get(placeOf(at)) ?? 0 }, () => "one person");
    return { spot, tables: ids.length, placings };
  });
  if (crowded.length > 0) appendFileSync(`${NOTES}/crowded-spots.jsonl`, `${JSON.stringify({ kind, seed, asked, crowded })}\n`);
  if (telling) {
    say(`stored at the end: ${stored.map(brief).join(" ")}`);
    writeFileSync(`${NOTES}/told-${kind}-${String(seed)}.txt`, `${JSON.stringify(outcome)}\n${story.join("\n")}\n`);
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

describe("generated sessions with saves stored and their answers lost at random", () => {
  for (const kind of KINDS) {
    it(`ends each session with what is stored on every screen, nothing undone and nothing twice: ${kind}`, async () => {
      vi.useFakeTimers();
      const outcomes: Outcome[] = [];
      for (let seed = 1; seed <= SESSIONS; seed += 1) outcomes.push(await session(seed, kind));
      const seeds = (failed: (outcome: Outcome) => boolean): number[] => outcomes.filter(failed).map((outcome) => outcome.seed);
      const failing = seeds((outcome) => outcome.doubled.length > 0 || outcome.lost.length > 0 || outcome.undone.length > 0
        || outcome.oneSpotTwice.length > 0 || outcome.apart.length > 0 || outcome.behind || outcome.unsaved);
      const summary = {
        kind, sessions: outcomes.length, failing: failing.length,
        storingUnheard: seeds((outcome) => outcome.storedUnheard > 0).length,
        asked: seeds((outcome) => outcome.asked).length,
        doubled: seeds((outcome) => outcome.doubled.length > 0),
        lost: seeds((outcome) => outcome.lost.length > 0),
        undone: seeds((outcome) => outcome.undone.length > 0),
        oneSpotTwice: seeds((outcome) => outcome.oneSpotTwice.length > 0),
        apart: seeds((outcome) => outcome.apart.length > 0),
        behind: seeds((outcome) => outcome.behind),
        unsaved: seeds((outcome) => outcome.unsaved),
        movedBeforeRead: seeds((outcome) => outcome.movedBeforeRead.length > 0),
        placedTogetherUnseen: seeds((outcome) => outcome.placedTogetherUnseen > 0),
      };
      process.stdout.write(`${JSON.stringify(summary)}\n`);
      const first = outcomes.find((outcome) => failing.includes(outcome.seed));
      if (first !== undefined) process.stdout.write(`first failing session: ${JSON.stringify(first)}\n`);
      expect({
        failing: summary.failing, doubled: summary.doubled, lost: summary.lost, undone: summary.undone,
        oneSpotTwice: summary.oneSpotTwice, apart: summary.apart, behind: summary.behind, unsaved: summary.unsaved,
      }).toEqual({ failing: 0, doubled: [], lost: [], undone: [], oneSpotTwice: [], apart: [], behind: [], unsaved: [] });
      // The sessions meet what they are for: a save stored while its answer was lost.
      expect(summary.storingUnheard).toBeGreaterThanOrEqual(kind === "alone" ? SESSIONS / 2 : SESSIONS / 4);
    }, 900_000);
  }
});
