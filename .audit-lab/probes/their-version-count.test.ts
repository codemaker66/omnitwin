import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { Configuration, PlacedObject } from "../../../api/configurations.js";
import type { EditorObject } from "../../../stores/editor-store.js";
import { signedInPlannerDraftKey } from "../../anonymous-planner-draft.js";
import {
  CONFIG, Planner, ROUND_TABLE, StandInServer, loadPlannerPage, until, type PlannerModules, type SaveFate,
} from "./stand-in-layout.js";

// ---------------------------------------------------------------------------
// A lab probe, never merged. The generated sessions of
// piece-identity-sessions.test.ts (its first family), played as they are
// there, with the same judge, and three faults counted where each happens,
// not by how the session ends. Nothing here rolls a die the generator does not
// roll, and every request goes to the stand-in untouched.
//
// "Their version brings the given-up work back". A press of "Show their
// version" opens a window that ends when the promise the press returned
// settles (its read is in, or failed, or was overtaken). The given-up work is
// every piece in which the person's document at the press differs from their
// confirmed copy at the press: a piece placed, a piece changed (place or
// dressing), a piece removed. With the person having done nothing since (no
// act, no "Keep mine"; pressing "Show their version" again is the same
// choice), the fault is counted when
//   (a) a copy of the layout taken in during the window (the store's
//       adoptServerConfiguration, answered "adopted" or "rebased") leaves the
//       document holding a given-up change that the confirmed copy then lacks,
//       or
//   (b) the read ends having opened the layout (no error) and the document
//       holds a given-up change that the confirmed copy then lacks.
// "Holds a given-up change that the confirmed copy lacks": for a placed piece,
// more pieces of its kind stand where it stood, dressed as it was, in the
// document than in the confirmed copy; for a changed piece, the document has it
// as the person had it and the confirmed copy does not; for a removed piece,
// the confirmed copy has it and the document does not.
//
// "A yielded removal comes back". A person removes a piece that, at that
// moment, their page has given up to a colleague's live change. Nobody acts on
// it again (not the person, not the colleague; a colleague's "Keep mine" is an
// act on every piece), the person neither reloads nor shows their version, and
// the piece stands in their document again after a change their page made by
// itself: counted, with what made it (a copy taken in, or anything else).
// Apart: an undo or redo step after which the document holds one id twice.
//
// "A reload reopens an unheard save over put-back work". A person reloads.
// Among the revisions stored for them whose answer never reached them and
// that their page never took in, one changed a piece; before the reload the
// person's document had that piece as it was before that revision (put back);
// no later revision changed it; and once the reload has opened the layout, the
// document has it as that revision left it. Counted at the reload.
//
// LAB_SESSIONS seeds on both grounds, then the seeds in LAB_SEEDS
// ("3063:grid,7757:own"), each told whole. LAB_LINKS_STAY_UP=1: nobody's link
// drops while they act (the drop times are still rolled, so the rest of each
// session's dice stay as they are; the ending's short room reset stays).
// LAB_BUDGET_S: no session starts after that many seconds. LAB_MUST_FIRE
// ("their-version@3063:grid,...") and LAB_MUST_NOT_FIRE ("their-version,...")
// are the step's own assertions.
// ---------------------------------------------------------------------------

const SESSIONS = Number(process.env["LAB_SESSIONS"] ?? "0");
type Ground = "own ground" | "one grid";
const groundOf = (word: string | undefined): Ground => (word === "own" ? "own ground" : "one grid");
const NAMED: readonly { readonly seed: number; readonly ground: Ground }[] = (process.env["LAB_SEEDS"] ?? "")
  .split(",").map((one) => one.trim()).filter((one) => one !== "")
  .map((one) => { const [seed, ground] = one.split(":"); return { seed: Number(seed), ground: groundOf(ground) }; });
const VARIANT = process.env["LAB_VARIANT"] ?? "unnamed";
const LINKS_STAY_UP = process.env["LAB_LINKS_STAY_UP"] === "1";
const BUDGET_S = Number(process.env["LAB_BUDGET_S"] ?? "0");
const DETECTORS = ["their-version", "yielded-removal", "unheard-reload"] as const;
type Detector = typeof DETECTORS[number];
const MUST_FIRE = (process.env["LAB_MUST_FIRE"] ?? "").split(",").map((one) => one.trim()).filter((one) => one !== "")
  .map((one) => { const [detector, rest] = one.split("@"); const [seed, ground] = (rest ?? "").split(":"); return { detector: detector ?? "", seed: Number(seed), ground: groundOf(ground) }; });
const MUST_NOT_FIRE = (process.env["LAB_MUST_NOT_FIRE"] ?? "").split(",").map((one) => one.trim()).filter((one) => one !== "");
const ACTIVE_MS = 25_000;
const PEOPLE = [{ userId: "planner-a", name: "A" }, { userId: "planner-b", name: "B" }];
const GRID = [10, 12, 14, 16].flatMap((x) => [10, 12].map((z) => ({ x, z })));
const OWN_GROUND = [GRID.filter((spot) => spot.x <= 12), GRID.filter((spot) => spot.x >= 14)];
/** What a load says when the stand-in refuses its read, the only way it refuses one. */
const PLANNED_READ_FAILURE = "Service unavailable";
/** What the planner says of a save the stand-in refused, cut off or answered for a gateway (the only ways it fails one). */
const PLANNED_FAILURE = /save failed: (Network error|Service unavailable|Request failed \(HTTP 502\))/u;
let pages: PlannerModules[] = [];

/** The session running now, told of each copy a page takes in. */
interface AdoptHooks {
  readonly before: (page: number) => void;
  readonly after: (page: number, config: Configuration, whileSaving: boolean, status: string) => void;
}
let adoptHooks: AdoptHooks | null = null;

function seeded(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(state ^ (state >>> 15), state | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4_294_967_296;
  };
}

function wallSeconds(): number {
  return Number(process.hrtime.bigint() / 1_000_000n) / 1000;
}

// --- saying things short ---------------------------------------------------------
function short(id: string): string {
  const row = /^00000000-0000-4000-8000-0*(\d+)$/u.exec(id);
  if (row?.[1] !== undefined) return `#${row[1]}`;
  if (/^local-\d+$/u.test(id)) return id;
  return id.slice(0, 8);
}
function fmt(object: EditorObject | null | undefined): string {
  if (object === null || object === undefined) return "none";
  return `${short(object.id)}@${String(object.positionX)},${String(object.positionZ)}${object.centerpiece === null ? "" : "c"}`;
}
function fmtAll(objects: readonly EditorObject[]): string {
  return `[${objects.map(fmt).join(" ")}]`;
}

/** How one person left a table last, and when: null when they took it away. */
interface Left {
  readonly state: EditorObject | null;
  readonly atMs: number;
}

/** What a table is expected to be at the end, and who acted on it. */
interface Expected {
  state: EditorObject | null;
  readonly actors: Set<number>;
  last: number;
  atMs: number;
  readonly lefts: Map<number, Left>;
}

type Failure = "gone" | "back" | "twice" | "elsewhere" | "stray";

function sameAsLeft(row: EditorObject, left: EditorObject): boolean {
  return Math.abs(row.positionX - left.positionX) < 0.001 && Math.abs(row.positionZ - left.positionZ) < 0.001
    && (row.centerpiece ?? null) === (left.centerpiece ?? null) && row.notes === left.notes;
}

function alike(one: EditorObject | null, other: EditorObject | null): boolean {
  return one === null || other === null ? one === other : sameAsLeft(one, other);
}

/** Pieces of this one's kind standing where it stands, dressed as it is. */
function countLike(objects: readonly EditorObject[], piece: EditorObject): number {
  return objects.filter((object) => object.assetDefinitionId === piece.assetDefinitionId && sameAsLeft(object, piece)).length;
}

/** A change of a document from its confirmed copy. */
type Change =
  | { readonly kind: "placed"; readonly piece: EditorObject }
  | { readonly kind: "changed"; readonly piece: EditorObject }
  | { readonly kind: "removed"; readonly was: EditorObject };

function changesFrom(confirmed: readonly EditorObject[], document: readonly EditorObject[]): Change[] {
  const confirmedById = new Map(confirmed.map((object) => [object.id, object]));
  const inDocument = new Set(document.map((object) => object.id));
  const changes: Change[] = [];
  for (const object of document) {
    const was = confirmedById.get(object.id);
    if (was === undefined) changes.push({ kind: "placed", piece: object });
    else if (!sameAsLeft(was, object)) changes.push({ kind: "changed", piece: object });
  }
  for (const was of confirmed) if (!inDocument.has(was.id)) changes.push({ kind: "removed", was });
  return changes;
}

/** The changes of `changes` that `document` holds and `confirmed` lacks, said short. */
function stillHeld(changes: readonly Change[], document: readonly EditorObject[], confirmed: readonly EditorObject[]): string[] {
  const inDocument = new Map(document.map((object) => [object.id, object]));
  const inConfirmed = new Map(confirmed.map((object) => [object.id, object]));
  const held: string[] = [];
  for (const change of changes) {
    if (change.kind === "placed") {
      if (countLike(document, change.piece) > countLike(confirmed, change.piece)) held.push(`placed ${fmt(change.piece)}`);
    } else if (change.kind === "changed") {
      const mine = inDocument.get(change.piece.id);
      const theirs = inConfirmed.get(change.piece.id);
      if (mine !== undefined && sameAsLeft(mine, change.piece) && !(theirs !== undefined && sameAsLeft(theirs, change.piece))) {
        held.push(`changed ${fmt(change.piece)}`);
      }
    } else if (inConfirmed.has(change.was.id) && !inDocument.has(change.was.id)) {
      held.push(`removed ${short(change.was.id)}`);
    }
  }
  return held;
}

/** One press of "Show their version", until the promise it returned settles. */
interface TheirVersionWindow {
  readonly person: number;
  readonly atMs: number;
  readonly settling: boolean;
  readonly givenUp: readonly Change[];
  /** No link of either person was down from the question's raising to the end of the window. */
  linksUp: boolean;
  actedSince: boolean;
  ended: boolean;
  readFailed: boolean;
  /** How each copy taken in during the window was answered. */
  readonly copies: string[];
  savesSent: number;
  fired: "a copy taken in" | "the end of the read" | null;
  held: readonly string[];
  /** Given-up work held, counted apart because the person had acted since the press. */
  heldAfterActing: readonly string[];
}

interface Counts {
  /** Questions raised, by how they arose. */
  readonly raised: Record<string, number>;
  /** A standing question moved to a newer version. */
  movedOn: number;
  /** Saves refused for a newer revision, by what came of it. */
  readonly refusedSaves: Record<string, number>;
  readonly answers: Record<string, number>;
}

interface TheirVersionRecord {
  readonly person: number;
  readonly atMs: number;
  readonly settling: boolean;
  readonly givenUp: number;
  readonly linksUp: boolean;
  readonly actedSince: boolean;
  readonly readFailed: boolean;
  readonly copies: readonly string[];
  readonly savesSent: number;
  readonly fired: string | null;
  readonly held: readonly string[];
  readonly heldAfterActing: readonly string[];
}

interface Outcome {
  readonly seed: number;
  readonly ground: Ground;
  readonly linksStayUp: boolean;
  readonly asked: boolean;
  readonly reloaded: boolean;
  readonly storedUnheard: number;
  readonly namedTwice: number;
  readonly own: readonly string[];
  readonly shared: readonly string[];
  readonly nobodys: readonly string[];
  readonly strays: number;
  readonly unsettled: boolean;
  readonly odd: boolean;
  readonly questions: number;
  readonly counts: Counts;
  readonly theirVersion: readonly TheirVersionRecord[];
  readonly yieldedRemovals: number;
  readonly yieldedBack: readonly { readonly person: number; readonly id: string; readonly atMs: number; readonly by: string }[];
  readonly stepTwice: readonly { readonly person: number; readonly ids: readonly string[]; readonly atMs: number; readonly step: string }[];
  readonly reloadsAfterUnheard: number;
  readonly unheardBack: readonly { readonly person: number; readonly atMs: number; readonly revision: number; readonly change: string }[];
  readonly fired: readonly Detector[];
}

async function session(seed: number, ground: Ground, tellAll: boolean): Promise<{ readonly outcome: Outcome; readonly story: readonly string[] }> {
  const random = seeded(seed * 7 + (ground === "one grid" ? 1 : 0));
  const between = (low: number, high: number): number => Math.round(low + random() * (high - low));
  const server = new StandInServer({
    knowsIdentities: true,
    timing: { commitMs: between(20, 120), answerMs: between(1, 60), announceMs: 0, readMs: between(40, 250) },
  });
  const down = new Set<string>();
  let settling = false;
  let startMs = Date.now();
  const story: string[] = [];
  const say = (line: string): void => { story.push(`${((Date.now() - startMs) / 1000).toFixed(3)} s ${line}`); };
  server.fate = (person): SaveFate => {
    const roll = random();
    const how: SaveFate = settling ? "answered"
      : down.has(person) ? (roll < 0.5 ? "dropped-before-commit" : "dropped-after-commit")
        : roll < 0.7 ? "answered" : roll < 0.8 ? "dropped-after-commit" : roll < 0.85 ? "gateway-after-commit"
          : roll < 0.9 ? "sent-twice-after-commit" : roll < 0.95 ? "unavailable" : "dropped-before-commit";
    say(`${person} saves on ${String(server.revision)}: ${how}`);
    return how;
  };
  server.readFails = (person) => down.has(person);

  // --- the counting's own state (it rolls nothing and changes nothing) ---------
  let desks: Planner[] = [];
  const counts: Counts = { raised: {}, movedOn: 0, refusedSaves: {}, answers: {} };
  const bump = (tally: Record<string, number>, key: string): void => { tally[key] = (tally[key] ?? 0) + 1; };
  let questions = 0;
  /** A read made during a save of this person's (the read after a refusal for a newer revision), and whether the stand-in refused it. */
  const readInSave: ({ failed: boolean } | null)[] = [null, null];
  /** A copy taken in during a save that left the page current: the save is sent again at once (the one retry). */
  const mergedInSave = [false, false];
  const armedAtMs: (number | null)[] = [null, null];
  const inRetry = [false, false];
  const adopting = [0, 0];
  let acting = -1;
  const questionLinksUp = [true, true];
  const windows: TheirVersionWindow[] = [];
  const marks: Map<string, number>[] = [new Map(), new Map()];
  let yieldedRemovals = 0;
  const yieldedBack: { person: number; id: string; atMs: number; by: string }[] = [];
  const stepTwice: { person: number; ids: string[]; atMs: number; step: string }[] = [];
  const pendingReload: ({ readonly document: readonly EditorObject[]; readonly revision: number | null; readonly atMs: number } | null)[] = [null, null];
  let reloadsAfterUnheard = 0;
  const unheardBack: { person: number; atMs: number; revision: number; change: string }[] = [];
  const initialRows: readonly PlacedObject[] = [...server.rows];
  const startRevision = server.revision;

  // Every request said, then handed to the stand-in untouched: the same promise comes back.
  const traced = (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const href = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
    const path = new URL(href, "http://stand-in.invalid").pathname;
    const method = init?.method ?? "GET";
    const userId = new Headers(init?.headers).get("Authorization")?.replace(/^Bearer /u, "") ?? "guest";
    const person = PEOPLE.findIndex((one) => one.userId === userId);
    const desk = desks[person];
    if (desk !== undefined) {
      const state = desk.state;
      if (method === "GET" && /\/configurations\/[^/]+$/u.test(path) && state.isSaving && !state.isLoading) {
        readInSave[person] = { failed: server.readFails(userId) };
        if (tellAll) say(`  ${desk.person.name} reads after a refused save${server.readFails(userId) ? " (refused 503)" : ""}`);
      }
      if (method === "POST" && path.endsWith("/objects/batch")) {
        for (const window of windows) if (window.person === person && !window.ended) window.savesSent += 1;
      }
    }
    return server.fetch(input, init);
  };
  vi.stubGlobal("fetch", traced);
  desks = PEOPLE.map((person, index) => new Planner(pages[index] ?? pages[0] as PlannerModules, person, server));
  for (const desk of desks) desk.open();
  await vi.advanceTimersByTimeAsync(3_000);
  startMs = Date.now();

  /** The given-up work a window's page holds now against its confirmed copy; counted once, at the first place it is seen. */
  const lookAt = (window: TheirVersionWindow, where: "a copy taken in" | "the end of the read"): void => {
    const desk = desks[window.person];
    if (desk === undefined || window.fired !== null) return;
    const held = stillHeld(window.givenUp, desk.state.objects, desk.state.baseObjects);
    if (held.length === 0) return;
    if (window.actedSince) {
      if (window.heldAfterActing.length === 0) window.heldAfterActing = held;
      return;
    }
    window.fired = where;
    window.held = held;
    say(`  COUNTED their version brings the given-up work back, at ${where}: ${held.join("; ")}; doc ${fmtAll(desk.state.objects)} confirmed ${fmtAll(desk.state.baseObjects)}`);
  };

  adoptHooks = {
    before: (page) => { adopting[page] = (adopting[page] ?? 0) + 1; },
    after: (page, config, whileSaving, status) => {
      adopting[page] = (adopting[page] ?? 1) - 1;
      const desk = desks[page];
      if (desk === undefined) return;
      if (whileSaving) {
        const held = desk.state.configRevision;
        const current = status === "adopted" || status === "rebased" || (status === "stale" && held !== null && held >= config.revision);
        if (current) {
          mergedInSave[page] = true;
          armedAtMs[page] = Date.now();
        }
      }
      for (const window of windows) {
        if (window.person !== page || window.ended) continue;
        window.copies.push(`${status} ${String(config.revision)}${whileSaving ? " in a save" : ""}`);
        if (status === "adopted" || status === "rebased") lookAt(window, "a copy taken in");
      }
      if (tellAll || windows.some((window) => window.person === page && !window.ended)) {
        say(`  ${desk.person.name} takes in ${String(config.revision)}${whileSaving ? " during a save" : ""}: ${status}; doc ${fmtAll(desk.state.objects)}`);
      }
    },
  };

  const instruments = desks.map((desk, person) => desk.page.store.useEditorStore.subscribe((state, previous) => {
    const name = desk.person.name;
    if (!previous.isSaving && state.isSaving) {
      inRetry[person] = armedAtMs[person] === Date.now();
      armedAtMs[person] = null;
    }
    if (state.saveConflict !== null && previous.saveConflict === null) {
      questions += 1;
      questionLinksUp[person] = down.size === 0;
      const how = previous.isLoading && !state.isLoading ? "a copy kept on the device is behind"
        : previous.isSaving && !state.isSaving
          ? readInSave[person] === null ? "a refused save, nothing read"
            : readInSave[person]?.failed === true ? "a refused save whose read failed"
              : inRetry[person] ? "the one retry refused" : "a refused save not merged"
          : "other";
      bump(counts.raised, how);
      say(`  ${name} is asked which version to keep (${how}): from ${String(state.saveConflict.expectedRevision)} against ${String(state.saveConflict.currentRevision)}`);
    } else if (state.saveConflict !== null && previous.saveConflict !== null && state.saveConflict.currentRevision !== previous.saveConflict.currentRevision) {
      counts.movedOn += 1;
    }
    if (previous.isSaving && !state.isSaving) {
      if (readInSave[person] !== null) {
        bump(counts.refusedSaves, state.saveConflict !== null && previous.saveConflict === null ? "asked"
          : mergedInSave[person] ? "merged and sent again" : state.saveConflict !== null ? "while a question stood" : "taken as a save of their own");
      }
      readInSave[person] = null;
      mergedInSave[person] = false;
      inRetry[person] = false;
    }
    if (state.objects !== previous.objects && acting !== person) {
      const mine = marks[person];
      if (mine !== undefined && mine.size > 0) {
        const standing = new Set(state.objects.map((object) => object.id));
        for (const id of [...mine.keys()]) {
          if (!standing.has(id)) continue;
          mine.delete(id);
          const by = (adopting[person] ?? 0) > 0 ? "a copy taken in" : previous.isLoading && !state.isLoading ? "a load" : "another change of the page's";
          yieldedBack.push({ person, id, atMs: Date.now() - startMs, by });
          say(`  COUNTED a yielded removal comes back on ${name}'s page: ${short(id)}, by ${by}; doc ${fmtAll(state.objects)}`);
        }
      }
    }
  }));

  // Ids of tables taken away that another layout takes: rolled apart from the session's own dice, which stay as they were.
  const elsewhere = seeded(seed * 13 + (ground === "one grid" ? 5 : 2));
  const considered = new Set<string>();
  const othersTakeIds = (): void => {
    const standing = new Set(server.rows.map((row) => row.id));
    for (const id of server.commits.flatMap((commit) => commit.removed)) {
      if (considered.has(id) || standing.has(id)) continue;
      considered.add(id);
      if (elsewhere() >= 0.4) continue;
      server.takenElsewhere.add(id);
      say(`another layout takes the id ${id}`);
    }
  };

  // What each person saw as they began to be asked which version to keep, until they answer.
  const seenWhenAsked = new Map<number, readonly EditorObject[]>();
  const watching = desks.map((desk, person) => desk.page.store.useEditorStore.subscribe((state, previous) => {
    if (state.saveConflict !== null && previous.saveConflict === null) seenWhenAsked.set(person, state.objects);
    else if (state.saveConflict === null) seenWhenAsked.delete(person);
  }));
  const changedWhileAsked: string[] = [];

  // Every id a table has gone by (a row's, or a page's own), to the table it is.
  const tables = new Map<string, Expected>();
  const tableOf = new Map<string, string>();
  const scoped = (person: number, id: string): string => (id.startsWith("local-") ? `${String(person)}:${id}` : id);
  for (const row of server.rows) {
    tables.set(row.id, { state: desks[0]?.page.store.placedObjectToEditor(row) ?? null, actors: new Set(), last: -1, atMs: -1, lefts: new Map() });
    tableOf.set(row.id, row.id);
  }
  const join = (into: string, from: string): void => {
    const kept = tables.get(into);
    const other = tables.get(from);
    if (into === from || kept === undefined || other === undefined) return;
    for (const actor of other.actors) kept.actors.add(actor);
    for (const [actor, left] of other.lefts) {
      const mine = kept.lefts.get(actor);
      if (mine === undefined || left.atMs >= mine.atMs) kept.lefts.set(actor, left);
    }
    if (other.atMs > kept.atMs) {
      kept.state = other.state;
      kept.last = other.last;
      kept.atMs = other.atMs;
    }
    tables.delete(from);
    for (const [id, table] of [...tableOf]) if (table === from) tableOf.set(id, into);
  };
  const learn = (person: number): void => {
    const desk = desks[person];
    if (desk === undefined) return;
    const kept: unknown = JSON.parse(localStorage.getItem(signedInPlannerDraftKey(desk.person.userId, CONFIG)) ?? "null");
    const pairs = typeof kept === "object" && kept !== null ? (kept as { identities?: unknown }).identities : undefined;
    const list: readonly unknown[] = Array.isArray(pairs) ? (pairs as unknown[]) : [];
    for (const pair of list) {
      if (!Array.isArray(pair)) continue;
      const [localId, identity] = pair as unknown[];
      if (typeof localId !== "string" || typeof identity !== "string") continue;
      const table = tableOf.get(scoped(person, localId));
      if (table === undefined) continue;
      const known = tableOf.get(identity);
      if (known === undefined) tableOf.set(identity, table);
      else if (known !== table) join(table, known);
    }
    for (const id of [...tableOf.keys()]) {
      if (id.includes(":") && !id.startsWith(`${String(person)}:`)) continue;
      const table = tableOf.get(id);
      const raw = id.includes(":") ? id.slice(id.indexOf(":") + 1) : id;
      const now = desk.page.store.currentPieceId(raw);
      if (table === undefined || now === raw) continue;
      const known = tableOf.get(scoped(person, now));
      if (known === undefined) tableOf.set(scoped(person, now), table);
      else if (known !== table) join(table, known);
    }
  };
  /** Records what the person's act did on their own screen, the step being undo or redo when named. */
  const act = (person: number, run: () => void, step?: "undo" | "redo"): void => {
    const desk = desks[person];
    if (desk === undefined) return;
    learn(person);
    for (const window of windows) if (window.person === person && !window.ended) window.actedSince = true;
    const before = new Map(desk.state.objects.map((object) => [object.id, object]));
    const yieldedBefore = new Set(desk.page.store.editorYieldedIds());
    const entry = step === "undo" ? desk.state.history.past.at(-1) : step === "redo" ? desk.state.history.future.at(-1) : undefined;
    const coming = (step === "undo" ? entry?.removed : entry?.added)?.map((placed) => placed.object.id) ?? [];
    acting = person;
    try {
      run();
    } finally {
      acting = -1;
    }
    const after = desk.state.objects;
    const afterIds = new Set(after.map((object) => object.id));
    // A row a step brought back under a fresh local id is that row.
    const fresh = after.filter((object) => !before.has(object.id) && !tableOf.has(scoped(person, object.id)));
    const healedFrom = coming.filter((id) => !afterIds.has(id));
    if (fresh.length === 1 && healedFrom.length === 1) {
      const from = tableOf.get(scoped(person, healedFrom[0] ?? ""));
      if (from !== undefined) tableOf.set(scoped(person, fresh[0]?.id ?? ""), from);
    }
    const touchedIds: string[] = [];
    const touch = (id: string, state: EditorObject | null): void => {
      touchedIds.push(id);
      let table = tableOf.get(scoped(person, id));
      if (table === undefined) {
        table = scoped(person, id);
        tableOf.set(table, table);
        tables.set(table, { state: null, actors: new Set(), last: person, atMs: Date.now(), lefts: new Map() });
      }
      const expected = tables.get(table);
      if (expected === undefined) return;
      expected.state = state;
      expected.actors.add(person);
      expected.last = person;
      expected.atMs = Date.now();
      expected.lefts.set(person, { state, atMs: Date.now() });
    };
    for (const object of after) {
      const prior = before.get(object.id);
      if (prior === undefined || !desk.page.liveDocument.sameObjectState(prior, object)) touch(object.id, object);
    }
    for (const id of before.keys()) if (!afterIds.has(id)) touch(id, null);
    // A removal of a piece given up to a colleague's live change: marked, until someone acts on it again.
    const mine = marks[person];
    for (const id of before.keys()) {
      if (afterIds.has(id) || !yieldedBefore.has(id) || mine === undefined) continue;
      mine.set(id, Date.now());
      yieldedRemovals += 1;
      say(`  ${desk.person.name} removes ${short(id)}, given up to a colleague's live change`);
    }
    for (const id of afterIds) mine?.delete(id);
    marks.forEach((theirs, other) => { if (other !== person) for (const id of touchedIds) theirs.delete(id); });
    if (step !== undefined) {
      const seen = new Set<string>();
      const twice = after.map((object) => object.id).filter((id) => (seen.has(id) ? true : (seen.add(id), false)));
      if (twice.length > 0) {
        stepTwice.push({ person, ids: twice, atMs: Date.now() - startMs, step });
        say(`  COUNTED a ${step} step leaves ${desk.person.name}'s document holding ${twice.map(short).join(", ")} twice`);
      }
    }
    if (tellAll) say(`  ${desk.person.name} acted; doc ${fmtAll(after)}`);
  };
  /** "Keep mine": the chooser's screen is their act on every table; "Show their version" gives up their unsaved acts. */
  const answer = (person: number, keep: boolean): void => {
    const desk = desks[person];
    if (desk === undefined || desk.state.saveConflict === null) return;
    asked = true;
    learn(person);
    const seen = seenWhenAsked.get(person);
    // Counted once a question: an answer that fails leaves the same question standing.
    seenWhenAsked.delete(person);
    if (seen !== undefined) {
      const byTable = (objects: readonly EditorObject[]): Map<string, EditorObject> =>
        new Map(objects.map((object) => [tableOf.get(scoped(person, object.id)) ?? scoped(person, object.id), object]));
      const then = byTable(seen);
      const now = byTable(desk.state.objects);
      for (const table of new Set([...then.keys(), ...now.keys()])) {
        if (!alike(then.get(table) ?? null, now.get(table) ?? null)) changedWhileAsked.push(table);
      }
    }
    if (keep) {
      const mine = new Map<string, EditorObject>();
      for (const object of desk.state.objects) {
        const table = tableOf.get(scoped(person, object.id));
        if (table !== undefined) mine.set(table, object);
      }
      for (const [table, expected] of tables) {
        const state = mine.get(table) ?? null;
        expected.lefts.set(person, { state, atMs: Date.now() });
        const same = state === null ? expected.state === null : expected.state !== null && sameAsLeft(state, expected.state);
        if (same) continue;
        expected.state = state;
        expected.actors.add(person);
        expected.last = person;
        expected.atMs = Date.now();
      }
      for (const window of windows) if (window.person === person && !window.ended) window.actedSince = true;
      marks.forEach((theirs, other) => { if (other !== person) theirs.clear(); });
      bump(counts.answers, settling ? "keep mine, at the end" : "keep mine");
      say(`${PEOPLE[person]?.name ?? ""} keeps theirs`);
      void desk.state.keepMine(true).then((kept) => { if (!kept) bump(counts.answers, "keep mine that did not go"); }, () => {});
    } else {
      const stored = new Map(server.rows.map((row) => [tableOf.get(row.id) ?? row.id, desk.page.store.placedObjectToEditor(row)]));
      for (const [table, expected] of tables) {
        if (expected.lefts.has(person)) expected.lefts.set(person, { state: stored.get(table) ?? null, atMs: Date.now() });
        if (expected.last !== person) continue;
        expected.state = stored.get(table) ?? null;
      }
      bump(counts.answers, settling ? "their version, at the end" : "their version");
      marks[person]?.clear();
      const window: TheirVersionWindow = {
        person, atMs: Date.now() - startMs, settling, givenUp: changesFrom(desk.state.baseObjects, desk.state.objects),
        linksUp: (questionLinksUp[person] ?? true) && down.size === 0, actedSince: false, ended: false, readFailed: false,
        copies: [], savesSent: 0, fired: null, held: [], heldAfterActing: [],
      };
      windows.push(window);
      say(`${PEOPLE[person]?.name ?? ""} takes their version, giving up ${String(window.givenUp.length)}: doc ${fmtAll(desk.state.objects)} confirmed ${fmtAll(desk.state.baseObjects)}`);
      const ending = (): void => {
        window.ended = true;
        const state = desk.state;
        if (state.error !== null || state.configId === null) {
          window.readFailed = true;
          say(`  ${desk.person.name}'s read of their version ends without the layout: ${String(state.error)}`);
          return;
        }
        lookAt(window, "the end of the read");
        say(`  ${desk.person.name}'s read of their version is in at ${String(state.configRevision)}: doc ${fmtAll(state.objects)} restored ${state.restoredFromDevice === null ? "nothing" : String(state.restoredFromDevice.changes)}`);
      };
      void desk.state.showTheirVersion(true).then(ending, ending);
    }
  };

  let asked = false;
  let reloaded = false;
  const reopening = new Set<number>();
  /** Before a reload: the document as the person leaves it, unless an earlier reload has not opened the layout yet. */
  const beforeReload = (person: number): void => {
    const desk = desks[person];
    if (desk === undefined) return;
    marks[person]?.clear();
    if (pendingReload[person] === null && desk.state.configId !== null) {
      pendingReload[person] = { document: desk.state.objects, revision: desk.state.configRevision, atMs: Date.now() };
    }
    if (tellAll) say(`  ${desk.person.name} reloads at ${String(desk.state.configRevision)}; doc ${fmtAll(desk.state.objects)}`);
  };
  /** Once a reload has opened the layout: what it opened over the document the person had. */
  const afterReload = (person: number): void => {
    const desk = desks[person];
    const left = pendingReload[person];
    if (desk === undefined || left === null || left === undefined || desk.state.configId === null) return;
    pendingReload[person] = null;
    const userId = desk.person.userId;
    const toEditor = desk.page.store.placedObjectToEditor;
    const rowsAt = (revision: number): readonly EditorObject[] => (revision <= startRevision
      ? initialRows : server.commits.find((commit) => commit.revision === revision)?.rows ?? []).map(toEditor);
    const lost = server.commits.filter((commit) => commit.by === userId && !commit.heard && commit.revision > (left.revision ?? Number.MAX_SAFE_INTEGER));
    if (lost.length === 0) return;
    reloadsAfterUnheard += 1;
    const opened = desk.state.objects;
    const keptSince = (revision: number, id: string, state: EditorObject | null): boolean => server.commits
      .filter((commit) => commit.revision > revision)
      .every((commit) => alike(commit.rows.filter((row) => row.id === id).map(toEditor)[0] ?? null, state));
    let found = false;
    for (const commit of lost) {
      const before = rowsAt(commit.revision - 1);
      const made = commit.rows.map(toEditor);
      for (const change of changesFrom(before, made)) {
        let what: string | null = null;
        if (change.kind === "placed") {
          const piece = change.piece;
          if (keptSince(commit.revision, piece.id, piece) && countLike(left.document, piece) === 0
            && !left.document.some((object) => object.id === piece.id) && countLike(opened, piece) > 0) what = `placed ${fmt(piece)}`;
        } else if (change.kind === "changed") {
          const piece = change.piece;
          const was = before.find((object) => object.id === piece.id);
          const then = left.document.find((object) => object.id === piece.id);
          const now = opened.find((object) => object.id === piece.id);
          if (was !== undefined && then !== undefined && now !== undefined && keptSince(commit.revision, piece.id, piece)
            && sameAsLeft(then, was) && sameAsLeft(now, piece)) what = `changed ${fmt(piece)} over ${fmt(was)}`;
        } else {
          const was = change.was;
          if (keptSince(commit.revision, was.id, null) && countLike(left.document, was) > 0
            && !opened.some((object) => object.id === was.id) && countLike(opened, was) === 0) what = `removed ${short(was.id)}`;
        }
        if (what === null) continue;
        found = true;
        unheardBack.push({ person, atMs: Date.now() - startMs, revision: commit.revision, change: what });
        say(`  COUNTED a reload reopens ${desk.person.name}'s unheard save ${String(commit.revision)} over put-back work: ${what}`);
      }
    }
    if (!found) say(`  ${desk.person.name}'s reload opened over unheard save(s) ${lost.map((commit) => String(commit.revision)).join(", ")}, nothing put back came back; before ${fmtAll(left.document)} opened ${fmtAll(opened)}`);
  };
  /** A page that could not load the layout shows no planner: its person reloads it, once their link is up. */
  const reloadAgain = (person: number): void => {
    const desk = desks[person];
    if (desk === undefined || reopening.has(person) || desk.state.configId !== null || down.has(desk.person.userId)) return;
    // The stand-in refuses a read only while the person's link is down: any other reason is the planner's own fault.
    if (desk.state.error !== PLANNED_READ_FAILURE) console.error(`the layout could not be loaded: ${desk.state.error ?? "no reason given"}`);
    say(`${desk.person.name}'s page could not load the layout, and is reloaded again`);
    learn(person);
    beforeReload(person);
    reopening.add(person);
    void desk.reopen().finally(() => { reopening.delete(person); learn(person); afterReload(person); });
  };
  const steps: { readonly at: number; readonly order: number; readonly run: () => void }[] = [];
  const schedule = (at: number, run: () => void): void => { steps.push({ at, order: steps.length, run }); };
  desks.forEach((desk, person) => {
    const spots = ground === "one grid" ? GRID : OWN_GROUND[person] ?? GRID;
    const free = (): { readonly x: number; readonly z: number } | undefined => {
      const taken = new Set(desk.shown().map((object) => `${object.positionX.toFixed(0)},${object.positionZ.toFixed(0)}`));
      const open = spots.filter((spot) => !taken.has(`${String(spot.x)},${String(spot.z)}`));
      return open[Math.floor(random() * open.length)];
    };
    const turn = (): void => {
      if (reopening.has(person)) return;
      if (desk.state.configId === null) {
        reloadAgain(person);
        return;
      }
      if (desk.state.saveConflict !== null) {
        const keep = random() < 0.7;
        answer(person, keep || down.has(desk.person.userId));
        return;
      }
      const roll = random();
      const onScreen = desk.state.objects.filter((object) => object.assetDefinitionId === ROUND_TABLE);
      const chosen = onScreen[Math.floor(random() * onScreen.length)];
      const spot = free();
      const name = PEOPLE[person]?.name ?? "";
      if (roll < 0.3 && spot !== undefined) {
        say(`${name} places a table at ${String(spot.x)},${String(spot.z)}`);
        act(person, () => { desk.place(ROUND_TABLE, spot.x, spot.z); });
      } else if (roll < 0.5 && chosen !== undefined && spot !== undefined) {
        say(`${name} moves ${chosen.id} to ${String(spot.x)},${String(spot.z)}`);
        act(person, () => {
          desk.state.bumpHistoryEpoch();
          desk.state.updateObject(chosen.id, { positionX: spot.x, positionZ: spot.z });
          desk.page.bridge.scheduleAutoSave(true);
        });
      } else if (roll < 0.6 && chosen !== undefined) {
        say(`${name} dresses ${chosen.id}`);
        act(person, () => {
          desk.state.bumpHistoryEpoch();
          desk.state.setObjectDressing(chosen.id, { centerpiece: chosen.centerpiece === null ? "Candles" : null });
          desk.page.bridge.scheduleAutoSave(true);
        });
      } else if (roll < 0.72 && chosen !== undefined) {
        say(`${name} takes ${chosen.id} away`);
        act(person, () => { desk.takeAway(chosen.id); });
      } else if (roll < 0.86) {
        say(`${name} undoes`);
        act(person, () => { desk.state.undo(); }, "undo");
      } else if (roll < 0.97) {
        say(`${name} redoes`);
        act(person, () => { desk.state.redo(); }, "redo");
      } else if (!reloaded && !down.has(desk.person.userId)) {
        reloaded = true;
        say(`${name}'s page reloads`);
        learn(person);
        beforeReload(person);
        reopening.add(person);
        void desk.reopen().finally(() => { reopening.delete(person); learn(person); afterReload(person); });
      }
    };
    let at = between(0, 2_000);
    while (at < ACTIVE_MS) {
      schedule(at, turn);
      at += between(400, 3_500);
    }
    let dropAt = between(1_000, 8_000);
    while (dropAt < ACTIVE_MS) {
      const backAt = dropAt + between(2_000, 9_000);
      if (!LINKS_STAY_UP) {
        schedule(dropAt, () => {
          say(`${desk.person.name}'s link goes down`);
          down.add(desk.person.userId);
          server.dropRoom(desk.person.userId);
          questionLinksUp.fill(false);
          for (const window of windows) if (!window.ended) window.linksUp = false;
        });
        schedule(backAt, () => { say(`${desk.person.name}'s link is back`); down.delete(desk.person.userId); server.restoreRoom(desk.person.userId); });
      }
      dropAt = backAt + between(3_000, 12_000);
    }
  });
  for (const step of [...steps].sort((a, b) => a.at - b.at || a.order - b.order)) {
    await until(startMs, step.at);
    desks.forEach((_, person) => { learn(person); });
    othersTakeIds();
    step.run();
  }
  // Every link healthy; each question answered; the work goes.
  settling = true;
  down.clear();
  const from = Math.max(ACTIVE_MS, Date.now() - startMs);
  for (const desk of desks) server.dropRoom(desk.person.userId);
  await until(startMs, from + 100);
  for (const desk of desks) server.restoreRoom(desk.person.userId);
  desks.forEach((_, person) => { reloadAgain(person); });
  for (let round = 0; round < 4; round += 1) {
    await until(startMs, from + 8_000 + round * 15_000);
    desks.forEach((_, person) => { answer(person, random() < 0.7); });
    for (const [person, desk] of desks.entries()) {
      await until(startMs, from + 12_000 + person * 2_000 + round * 15_000);
      learn(person);
      void desk.page.bridge.flushAutoSave();
    }
  }
  await until(startMs, from + 90_000);
  desks.forEach((_, person) => { learn(person); });

  // The verdict, table by table, as the generated sessions give it.
  const rowsOf = new Map<string, EditorObject[]>();
  let strays = 0;
  for (const row of server.rows) {
    const table = tableOf.get(row.id);
    if (table === undefined) {
      strays += 1;
      continue;
    }
    rowsOf.set(table, [...(rowsOf.get(table) ?? []), desks[0]?.page.store.placedObjectToEditor(row) ?? ({} as EditorObject)]);
  }
  const own: string[] = [];
  const shared: string[] = [];
  const nobodys: string[] = [];
  for (const [table, expected] of tables) {
    const rows = rowsOf.get(table) ?? [];
    let failure: Failure | null = null;
    if (rows.length > 1) failure = "twice";
    else if (expected.state === null) failure = rows.length > 0 ? "back" : null;
    else if (rows.length === 0) failure = "gone";
    else if (!sameAsLeft(rows[0] as EditorObject, expected.state)) failure = "elsewhere";
    if (failure === null) continue;
    if (failure === "twice" || expected.actors.size < 2) {
      own.push(`${failure} ${table}`);
      continue;
    }
    shared.push(`${failure} ${table}`);
    if (![...expected.lefts.values()].some((left) => alike(rows[0] ?? null, left.state))) nobodys.push(`${failure} ${table}`);
  }
  if (strays > 0) own.push(`stray x${String(strays)}`);
  const unsettled = desks.some((desk) => desk.state.isDirty || desk.state.saveConflict !== null || desk.state.configRevision !== server.revision);
  const theirVersion: TheirVersionRecord[] = windows.map((window) => ({
    person: window.person, atMs: window.atMs, settling: window.settling, givenUp: window.givenUp.length, linksUp: window.linksUp,
    actedSince: window.actedSince, readFailed: window.readFailed || !window.ended, copies: window.copies, savesSent: window.savesSent,
    fired: window.fired, held: window.held, heldAfterActing: window.heldAfterActing,
  }));
  const fired: Detector[] = [];
  if (theirVersion.some((record) => record.fired !== null)) fired.push("their-version");
  if (yieldedBack.length > 0 || stepTwice.length > 0) fired.push("yielded-removal");
  if (unheardBack.length > 0) fired.push("unheard-reload");
  const outcome: Outcome = {
    seed, ground, linksStayUp: LINKS_STAY_UP, asked, reloaded,
    storedUnheard: server.commits.filter((commit) => !commit.heard).length, namedTwice: server.namedTwice.length,
    own, shared, nobodys, strays, unsettled,
    odd: own.length + nobodys.length + strays + server.namedTwice.length > 0 || unsettled,
    questions, counts, theirVersion, yieldedRemovals, yieldedBack, stepTwice, reloadsAfterUnheard, unheardBack, fired,
  };
  say(`verdict ${JSON.stringify({ own, shared, nobodys, namedTwice: server.namedTwice.length, unsettled, fired })}`);
  adoptHooks = null;
  for (const stop of [...watching, ...instruments]) stop();
  for (const desk of desks) desk.close();
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  return { outcome, story };
}

beforeAll(async () => { pages = [await loadPlannerPage(), await loadPlannerPage()]; }, 180_000);
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe(`three faults counted where they happen, on ${VARIANT}`, () => {
  it("counts each press, removal and reload that brings back work the person had given up or put back", async () => {
    vi.useFakeTimers();
    localStorage.clear();
    const unplanned = new Map<string, number>();
    vi.spyOn(console, "error").mockImplementation((...said: readonly unknown[]) => {
      const line = said.map((one) => (one instanceof Error ? `${one.name}: ${one.message}` : typeof one === "string" ? one : "")).join(" ").trim();
      if (!PLANNED_FAILURE.test(line)) unplanned.set(line, (unplanned.get(line) ?? 0) + 1);
    });
    pages.forEach((page, index) => {
      const { useEditorStore } = page.store;
      const takeIn = useEditorStore.getState().adoptServerConfiguration;
      useEditorStore.setState({
        adoptServerConfiguration: (config, options) => {
          adoptHooks?.before(index);
          let status = "threw";
          try {
            const outcome = takeIn(config, options);
            status = outcome.status;
            return outcome;
          } catch (error) {
            const line = `taking a copy in: ${error instanceof Error ? `${error.name}: ${error.message}` : "not an Error"}`;
            unplanned.set(line, (unplanned.get(line) ?? 0) + 1);
            throw error;
          } finally {
            adoptHooks?.after(index, config, options?.whileSaving === true, status);
          }
        },
      });
    });
    const runs = [
      ...Array.from({ length: SESSIONS }, (_, index) => index + 1)
        .flatMap((seed) => (["own ground", "one grid"] as const).map((ground) => ({ seed, ground, named: false }))),
      ...NAMED.map((one) => ({ ...one, named: true })),
    ];
    const outcomes: Outcome[] = [];
    const told: string[] = [];
    const toldBy = new Map<string, number>();
    const tell = (why: string, limit: number, outcome: Outcome, story: readonly string[]): boolean => {
      if ((toldBy.get(why) ?? 0) >= limit) return false;
      toldBy.set(why, (toldBy.get(why) ?? 0) + 1);
      told.push(`=== ${why}: seed ${String(outcome.seed)} ${outcome.ground}\n${JSON.stringify(outcome)}\n${story.join("\n")}`);
      return true;
    };
    const began = wallSeconds();
    let stoppedEarly = false;
    for (const run of runs) {
      if (!run.named && BUDGET_S > 0 && wallSeconds() - began > BUDGET_S) {
        stoppedEarly = true;
        break;
      }
      localStorage.clear();
      const { outcome, story } = await session(run.seed, run.ground, run.named);
      outcomes.push(outcome);
      if (run.named) {
        tell("named", 1_000, outcome, story);
        continue;
      }
      if (outcome.odd && outcome.fired.length === 0 && tell("odd, no fault counted here", 30, outcome, story)) continue;
      if (outcome.fired.includes("their-version") && tell("their version", 12, outcome, story)) continue;
      if (outcome.fired.includes("yielded-removal") && tell("yielded removal", 12, outcome, story)) continue;
      if (outcome.fired.includes("unheard-reload") && tell("unheard reload", 12, outcome, story)) continue;
      if (outcome.reloadsAfterUnheard > 0 && !outcome.fired.includes("unheard-reload")) tell("reload over an unheard save, nothing counted", 6, outcome, story);
    }
    const sessionsWith = (found: (outcome: Outcome) => boolean): number => outcomes.filter(found).length;
    const sum = (count: (outcome: Outcome) => number): number => outcomes.reduce((total, outcome) => total + count(outcome), 0);
    const merge = (pick: (outcome: Outcome) => Record<string, number>): Record<string, number> => {
      const total: Record<string, number> = {};
      for (const outcome of outcomes) for (const [key, value] of Object.entries(pick(outcome))) total[key] = (total[key] ?? 0) + value;
      return total;
    };
    const presses = outcomes.flatMap((outcome) => outcome.theirVersion);
    const pressesBy = (found: (record: TheirVersionRecord) => boolean): number => presses.filter(found).length;
    const firedBy = (detector: Detector): number => sessionsWith((outcome) => outcome.fired.includes(detector));
    const odd = outcomes.filter((outcome) => outcome.odd);
    const summary = {
      variant: VARIANT, linksStayUp: LINKS_STAY_UP, sessions: outcomes.length, stoppedEarly,
      seconds: Math.round(wallSeconds() - began),
      lastSeed: outcomes.filter((_, index) => !(runs[index]?.named ?? false)).at(-1)?.seed ?? 0,
      question: {
        sessionsAsked: sessionsWith((outcome) => outcome.questions > 0), raised: sum((outcome) => outcome.questions),
        byHow: merge((outcome) => outcome.counts.raised), movedOn: sum((outcome) => outcome.counts.movedOn),
        refusedSaves: merge((outcome) => outcome.counts.refusedSaves), answers: merge((outcome) => outcome.counts.answers),
      },
      theirVersion: {
        presses: presses.length, pressesGivingUpWork: pressesBy((record) => record.givenUp > 0),
        pressesUnacted: pressesBy((record) => !record.actedSince), pressesLinksUp: pressesBy((record) => record.linksUp),
        pressesWithACopyTakenIn: pressesBy((record) => record.copies.some((copy) => copy.startsWith("adopted") || copy.startsWith("rebased"))),
        readsFailedOrOpen: pressesBy((record) => record.readFailed),
        counted: pressesBy((record) => record.fired !== null),
        countedAtACopy: pressesBy((record) => record.fired === "a copy taken in"),
        countedAtTheEnd: pressesBy((record) => record.fired === "the end of the read"),
        countedLinksUp: pressesBy((record) => record.fired !== null && record.linksUp),
        countedWhileSettling: pressesBy((record) => record.fired !== null && record.settling),
        backAfterTheyActed: pressesBy((record) => record.heldAfterActing.length > 0),
        sessions: firedBy("their-version"),
      },
      yieldedRemoval: {
        removals: sum((outcome) => outcome.yieldedRemovals), back: sum((outcome) => outcome.yieldedBack.length),
        backBy: merge((outcome) => Object.fromEntries(outcome.yieldedBack.map((one) => [one.by, outcome.yieldedBack.filter((other) => other.by === one.by).length]))),
        stepsHoldingOneIdTwice: sum((outcome) => outcome.stepTwice.length),
        sessionsBack: sessionsWith((outcome) => outcome.yieldedBack.length > 0),
        sessionsStepTwice: sessionsWith((outcome) => outcome.stepTwice.length > 0),
        sessions: firedBy("yielded-removal"),
      },
      unheardReload: {
        reloadsOverAnUnheardSave: sum((outcome) => outcome.reloadsAfterUnheard), counted: sum((outcome) => outcome.unheardBack.length),
        sessions: firedBy("unheard-reload"),
      },
      odd: {
        sessions: odd.length,
        withTheirVersion: odd.filter((outcome) => outcome.fired.includes("their-version")).length,
        withYieldedRemoval: odd.filter((outcome) => outcome.fired.includes("yielded-removal")).length,
        withUnheardReload: odd.filter((outcome) => outcome.fired.includes("unheard-reload")).length,
        withNone: odd.filter((outcome) => outcome.fired.length === 0).length,
        noneSeeds: odd.filter((outcome) => outcome.fired.length === 0).slice(0, 40).map((outcome) => `${String(outcome.seed)} ${outcome.ground}`),
      },
      unplannedFailures: Object.fromEntries([...unplanned].slice(0, 10)),
    };
    process.stdout.write(`${JSON.stringify(summary)}\n`);
    const out = process.env["LAB_OUT"];
    if (out !== undefined) {
      mkdirSync(`${out}/notes`, { recursive: true });
      writeFileSync(`${out}/notes/their-version-${VARIANT}.summary.json`, `${JSON.stringify(summary, null, 1)}\n`);
      appendFileSync(`${out}/notes/their-version-${VARIANT}.jsonl`, outcomes.map((outcome) => `${JSON.stringify(outcome)}\n`).join(""));
      appendFileSync(`${out}/notes/their-version-${VARIANT}-told.txt`, `${told.join("\n\n")}\n`);
    }
    const missing = MUST_FIRE.filter((want) => !outcomes.some((outcome) => outcome.seed === want.seed && outcome.ground === want.ground
      && outcome.fired.includes(want.detector as Detector))).map((want) => `${want.detector} did not count on ${String(want.seed)} ${want.ground}`);
    const notNought = MUST_NOT_FIRE.filter((detector) => firedBy(detector as Detector) > 0)
      .map((detector) => `${detector} counted in ${String(firedBy(detector as Detector))} sessions`);
    // Failures the planner reports by itself are in the summary; they are the generated sessions' own check, not this count's.
    expect({ ran: outcomes.length > 0, missing, notNought }).toEqual({ ran: true, missing: [], notNought: [] });
  }, 1_500_000);
});
