import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as authBridge from "../../../api/auth-bridge.js";
import * as configurations from "../../../api/configurations.js";
import type { BatchObjectInput, PlacedObject } from "../../../api/configurations.js";
import * as bridge from "../../../components/editor/EditorBridge.js";
import * as actionLog from "../../../stores/action-log-store.js";
import * as auth from "../../../stores/auth-store.js";
import * as store from "../../../stores/editor-store.js";
import * as liveStore from "../../../stores/layout-live-store.js";
import { usePlacementNoticeStore } from "../../../stores/placement-notice-store.js";
import * as selection from "../../../stores/selection-store.js";
import * as live from "../live-client.js";
import * as liveDocument from "../live-document.js";
import { Planner, ROUND_TABLE, StandInServer, storedTable, type PlannerModules, type SaveFate } from "./stand-in-layout.js";
import { roomOf, seeded, words, type Room } from "./walk-rooms.js";

// ---------------------------------------------------------------------------
// One person and a colleague in the same layout, neither seeing the other
// work, over hundreds of short sessions made up at random: moves, new tables,
// removals, a table pressed and left where it stands, or lifted and returned, undo and redo, Save with
// something unsaved or nothing, the colleague's saves, "Show their version",
// "Keep mine", "Not now", a page that is closed and opened again, and saves
// whose answer never comes.
//
// The judge beside them holds no opinion on what the planner compares or
// decides. It writes down what the person did and what was on their screen
// when they did it, takes the colleague's saves from the server's own record,
// and after every step asks four things:
//
//  - the screen shows exactly the person's version as they left it, until they
//    ask for the other one; and asked back with Undo, it is that version again;
//  - nothing the planner stores replaces a colleague's save that the person was
//    not shown, and did not choose to replace;
//  - what the planner stores is a version the person had on their screen;
//  - it says that work of theirs is unsaved where some is, and not where they
//    have done nothing.
//
// A page that closes while the choice stands, or waits behind the newer version,
// asks it again when it opens on the person's work. It may wait behind several:
// each newer one that was opened and left as it was, saved or kept as it was
// included, or that stands as it was opened again whatever was done on it. A "Keep mine" whose save did not go through has chosen nothing.
//
// Every table is known by where it stands across the room, which nobody
// changes here; what changes is how deep it stands, a value used once, unless
// the person puts the table back where it stood.
// ---------------------------------------------------------------------------

vi.mock("../../../api/spaces.js", () => ({ getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))) }));

const PAGE: PlannerModules = { store, bridge, live, liveDocument, liveStore, selection, actionLog, authBridge, auth, configurations };
const ME = { userId: "planner-here", name: "Planner Here" };
const COLLEAGUE = "planner-there";
const SESSIONS = 160;
const STEPS = 22;

/** One thing Undo takes back: an act of the person's, their having opened the other version (`as` it was then), or the work this device had
 *  kept, which came back as one step when the page did: undone, the layout is a version the server has had. */
type Step =
  | { readonly kind: "act"; readonly before: Room }
  | { readonly kind: "opened"; readonly own: Version; readonly as: string }
  | { readonly kind: "brought back" };

/**
 * `base` is the revision the page says it stands on: the one it opened, was last answered for, or was put over by the
 * person's choice. Work put over a newer version by a "Keep mine" that did not go through stands on that one still when its
 * page has closed and opened again, though the page then names the older one, which the choice is asked from. `returned`
 * holds the tables a step brought back after they were gone, and where each stood then. With `markWaits` the page
 * opened on such a table and found it as stored: it still has to tell the server that the table is a piece put back.
 * `wanted` is a version the person asked to keep, by a "Keep mine" that did not go through: it is to be saved, changed or not.
 * `carried` is one on which a table was lifted and returned: the planner saves it once more, as it was, and may call it unsaved until then.
 * `served` is what stood once the work this device had kept was undone: the server's, though older for one table than for the next.
 */
interface Version { readonly room: Room; readonly past: readonly Step[]; readonly future: readonly Room[]; readonly base: number; readonly returned: Room; readonly markWaits: boolean; readonly wanted: boolean; readonly carried: boolean; readonly served: string | null }

/** Why a page may open again without what stood on it. The last two are known faults, on master as here (T-883's record, "Left as it is"): counted by name, and no other work may go. */
const NOTHING_WAITED = "nothing of the person's waited to be saved";
const TAKEN_BACK_UNHEARD = "a change taken back after a save nobody heard, back again on opening";
const BROUGHT_BACK_GIVES_WAY = "a table taken away and brought back, giving way on opening to a colleague's change of it";

class Judge {
  version: Version;
  /** Every version the person had on their screen, in order. */
  readonly shown: string[];
  /** The saves of the layout the person was shown, made, or chose to replace. */
  readonly known: Set<number>;
  /** Every layout the server has had, by its revision. */
  readonly #had: Map<number, string>;
  #newest: number;
  /** The layouts in the person's saves over the version they stand on, or a later one, whatever became of each. */
  #sent: readonly { readonly room: string; readonly over: number }[] = [];
  #checked = 0;

  constructor(room: Room, revision: number, readonly say: (line: string) => void, readonly account: () => string) {
    this.version = { room, past: [], future: [], base: revision, returned: new Map(), markWaits: false, wanted: false, carried: false, served: null };
    this.#had = new Map([[revision, words(room)]]);
    this.#newest = revision;
    this.shown = [words(room)];
    this.known = new Set([revision]);
  }

  #now(version: Version): void {
    this.version = version;
    this.#sent = this.#sent.filter((one) => one.over >= version.base);
    this.shown.push(words(version.room));
    this.#knowsTheNewest();
  }

  /**
   * Both made the same layout, as when each takes the one table away. The newest version is what stands on the person's
   * screen, or just what a save of theirs held that was sent from where they stand, so that nobody can tell it from
   * that save, and there is nothing to ask. That they had it on their screen at some time before is not enough.
   */
  #knowsTheNewest(): void {
    const newest = this.#had.get(this.#newest);
    if (newest === words(this.version.room) || this.#sent.some((one) => one.room === newest)) this.known.add(this.#newest);
  }

  /** A save of the person's leaves, holding this. */
  sends(room: Room, over: number): void {
    this.#sent = [...this.#sent, { room: words(room), over }];
    this.#knowsTheNewest();
  }

  acts(change: (room: Map<string, number>) => void): void {
    const room = new Map(this.version.room);
    change(room);
    this.#now({ ...this.version, room, past: [...this.version.past, { kind: "act", before: this.version.room }], future: [], returned: this.#returned(room, false) });
  }

  /** Undo was pressed, and left this on the screen. */
  goesBack(screen: Room): Step["kind"] | null {
    const last = this.version.past.at(-1);
    if (last === undefined) return null;
    if (last.kind === "opened") this.#now(last.own);
    else {
      // What it was done on may be older for one table than for the next, but each stands as the server has had it.
      if (last.kind === "brought back") for (const table of screen) expect(this.#tables, this.account()).toContain(table.join(":"));
      const room = last.kind === "act" ? last.before : screen;
      this.#now({ ...this.version, room, past: this.version.past.slice(0, -1), future: [...this.version.future, this.version.room], returned: this.#returned(room, true), served: last.kind === "brought back" ? words(room) : this.version.served });
    }
    return last.kind;
  }

  goesForward(): void {
    const room = this.version.future.at(-1);
    if (room === undefined) return;
    this.#now({ ...this.version, room, past: [...this.version.past, { kind: "act", before: this.version.room }], future: this.version.future.slice(0, -1), returned: this.#returned(room, true) });
  }

  opens(room: Room, revision: number): void {
    this.known.add(revision);
    this.#now({ room, past: [{ kind: "opened", own: this.version, as: words(room) }], future: [], base: revision, returned: new Map(), markWaits: false, wanted: false, carried: false, served: null });
  }

  /** "Keep mine" was pressed on what is open, and went through or did not. */
  asksToKeep(done: boolean): void {
    this.version = { ...this.version, wanted: !done };
  }

  /** The layout the server had at this revision. */
  had(revision: number): string | undefined {
    return this.#had.get(revision);
  }

  /** The revision the page says it stands on now. */
  standsOn(revision: number | null): void {
    if (revision === null || revision <= this.version.base) return;
    this.version = { ...this.version, base: revision, served: null };
    this.#sent = this.#sent.filter((one) => one.over >= revision);
  }

  /** Each table wherever a stored layout has had it. */
  get #tables(): readonly string[] {
    return [...this.#had.values()].flatMap((room) => room.split(" ")).map((table) => {
      const [x = "", z = ""] = table.split(":");
      return `${x}:${String(Number(z))}`;
    });
  }

  /** The tables a step brought back, once this is the room: `byStep` says whether a step or an act of the person's made it. */
  #returned(room: Room, byStep: boolean): Room {
    const { room: was, returned } = this.version;
    return new Map([...room].flatMap(([x, z]): [string, number][] => {
      const cameBackAt = was.has(x) ? returned.get(x) : byStep ? z : undefined;
      return cameBackAt === undefined ? [] : [[x, cameBackAt]];
    }));
  }

  /** The person's own saves stored after the version this one stands on, and before `until`. The page was told of none of them. */
  #unheard(version: Version, server: StandInServer, until = Number.POSITIVE_INFINITY): readonly Room[] {
    return server.commits.filter((one) => one.by !== COLLEAGUE && one.revision > version.base && one.revision < until).map((one) => roomOf(one.rows));
  }

  /** The layouts beneath this version that are the server's own. */
  #stoodOn(version: Version): readonly string[] {
    return [this.#had.get(version.base) ?? "", ...(version.served === null ? [] : [version.served])];
  }

  /** Why this version may be gone as its page opens again; null where a table on it holds work that has to come back. */
  mayBeGone(version: Version, server: StandInServer): string | null {
    const beneath = this.#stoodOn(version).map((room) => new Map(room.split(" ").filter((table) => table !== "").map((table) => {
      const [x = "", z = ""] = table.split(":");
      return [x, Number(z)] as const;
    })));
    // One of the person's later saves holds all of it, though nobody heard.
    const unheard = this.#unheard(version, server);
    if (unheard.some((room) => words(room) === words(version.room))) return NOTHING_WAITED;
    let gaveWay = false;
    for (const x of new Set([...beneath.flatMap((room) => [...room.keys()]), ...version.room.keys()])) {
      const z = version.room.get(x);
      if (beneath.some((room) => room.get(x) === z) || unheard.some((room) => room.get(x) === z)) continue;
      if (z === undefined || version.returned.get(x) !== z) return null;
      gaveWay = true;
    }
    if (gaveWay) return BROUGHT_BACK_GIVES_WAY;
    return unheard.length > 0 ? TAKEN_BACK_UNHEARD : NOTHING_WAITED;
  }

  /** A table was lifted, carried about and returned to its place in one hold: nothing to take back, and nothing left to do again. */
  carriesAndReturns(): void {
    this.#now({ ...this.version, future: [], carried: true });
  }

  /** The version beneath one the person opened, where they did nothing on that, or all they did has come to nothing: it stands as it was opened. */
  #beneath(version: Version): Version | null {
    const first = version.past[0];
    if (first?.kind !== "opened") return null;
    return words(version.room) === first.as ? first.own : null;
  }

  /** The version the person last did something on that stands, where it waits behind the one on screen, and behind any between. */
  onlyLooking(): Version | null {
    let version = this.version;
    for (let own = this.#beneath(version); own !== null; own = this.#beneath(version)) version = own;
    return version === this.version ? null : version;
  }

  /** Whether the person has done nothing on this version. */
  #untouched(version: Version): boolean {
    return version.past.length === 0 && version.future.length === 0 && this.#asTheServerHasIt(version);
  }

  /** Whether this version is the server's own, whatever was done on it and taken back. */
  #asTheServerHasIt(version: Version): boolean {
    return this.#stoodOn(version).includes(words(version.room));
  }

  /** Whether a save had taken something done on this version that has been taken back since, or it holds what the server has not. */
  #holds(version: Version, server: StandInServer, until?: number): boolean {
    return version.wanted || !this.#asTheServerHasIt(version) || this.#unheard(version, server, until).length > 0;
  }

  /**
   * The version whose work has to come back if the page goes: the one that waits, or the one on screen. The one on screen
   * too where the one that waits has nothing in it, and a move was undone here after a save had taken it.
   */
  atStake(server: StandInServer): Version {
    const own = this.onlyLooking();
    return own === null || (this.#asTheServerHasIt(own) && this.#holds(this.version, server)) ? this.version : own;
  }

  /**
   * The other versions that wait beneath the one on screen: the oldest, and each between that holds something itself, which
   * is a change that a save had taken and Undo has taken back, or one the person asked to keep in vain. Where the work in
   * `own` may be gone, or the browser had said that some would go, the page may open on one of these.
   */
  othersWaiting(own: Version, server: StandInServer): readonly Version[] {
    const waiting: Version[] = [];
    let above = this.version;
    for (let version = this.#beneath(above); version !== null; version = this.#beneath(version)) {
      if (version !== own && (this.#holds(version, server, above.base) || this.#beneath(version) === null)) waiting.push(version);
      above = version;
    }
    return waiting;
  }

  /** That their work waits behind more than one newer version. */
  behindSeveral(): boolean {
    const own = this.onlyLooking();
    const last = this.version.past.at(-1);
    return own !== null && last?.kind === "opened" && last.own !== own;
  }

  /** Whether work of the person's is unsaved: false where they have done nothing on what the server gave them, true where some has to come back, null where the record leaves it open. */
  unsaved(server: StandInServer): boolean | null {
    const own = this.atStake(server);
    // Something done here and taken back, all of it, is saved once more as it was, and may be called unsaved until then.
    if (own !== this.version && (this.version.past.length > 1 || this.version.future.length > 0)) return this.mayBeGone(own, server) === null ? true : null;
    if (this.#untouched(own)) return own.markWaits || own.wanted || own.carried || this.version.wanted || this.version.carried || this.othersWaiting(own, server).length > 0 ? null : false;
    return this.mayBeGone(own, server) === null ? true : null;
  }

  /**
   * The page was closed and opened again, when the server had `found`. Either it shows that version, with nothing to
   * take back; or what was not saved is on it as one step, whether or not it has been stored since.
   */
  comesBack(room: Room, found: number, server: StandInServer, base: number | null, own: Version): void {
    const asFound = words(room) === this.#had.get(found);
    if (asFound) this.known.add(found);
    this.stored(server);
    this.#now({ room, past: asFound ? [] : [{ kind: "brought back" }], future: [], base: asFound ? base ?? found : Math.max(base ?? found, own.base), returned: asFound ? new Map() : own.returned, markWaits: asFound && (own.markWaits || own.returned.size > 0), wanted: false, carried: false, served: null });
  }

  /** Every save stored since last asked. */
  stored(server: StandInServer): void {
    for (const commit of server.commits.slice(this.#checked)) {
      this.#checked += 1;
      const stored = words(roomOf(commit.rows));
      this.#had.set(commit.revision, stored);
      this.#newest = commit.revision;
      this.#knowsTheNewest();
      if (commit.by === COLLEAGUE) continue;
      const over = server.commits.find((one) => one.revision === commit.revision - 1);
      if (over?.by === COLLEAGUE) expect(this.known.has(over.revision), `revision ${String(commit.revision)} replaced the colleague's ${String(over.revision)}, which the person was neither shown nor asked about\n${this.account()}`).toBe(true);
      expect(this.shown, `revision ${String(commit.revision)} stored what was never on the person's screen\n${this.account()}`).toContain(stored);
      this.known.add(commit.revision);
      this.say(`    (stored as ${String(commit.revision)}${commit.heard ? "" : ", the answer lost"})`);
    }
  }
}

let planner: Planner | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
});

afterEach(async () => {
  planner?.close();
  planner = null;
  await vi.advanceTimersByTimeAsync(1_000);
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("a layout two people save without seeing each other", () => {
  it("loses nothing the person did, and nothing of the colleague's, but by the person's own choice", async () => {
    const reached = new Map<string, number>();
    const reach = (what: string): void => { reached.set(what, (reached.get(what) ?? 0) + 1); };
    for (let seed = 1; seed <= SESSIONS; seed += 1) {
      localStorage.clear();
      const next = seeded(seed);
      const pick = <T>(from: readonly T[]): T | undefined => from[Math.floor(next() * from.length)];
      const steps: string[] = [];
      const say = (line: string): void => { steps.push(line); };
      const guest = seed % 2 === 0;
      const server = new StandInServer({ guest, rows: ["000000000001", "000000000002", "000000000003"].map((end, index) => storedTable(`00000000-0000-4000-8000-${end}`, index + 1, 1)) });
      server.fate = (): SaveFate => {
        const roll = next();
        const fate: SaveFate = roll < 0.12 ? "dropped-after-commit" : roll < 0.2 ? "dropped-before-commit" : roll < 0.25 ? "unavailable" : "answered";
        if (fate === "dropped-after-commit") reach("a save stored whose answer was lost");
        return fate;
      };
      server.readFails = () => next() < 0.08;
      const judge = new Judge(roomOf(server.rows), server.revision, say, () => `session ${String(seed)}\n${steps.join("\n")}`);
      vi.stubGlobal("fetch", (...asked: Parameters<typeof server.fetch>) => {
        const body: unknown = typeof asked[1]?.body === "string" ? JSON.parse(asked[1].body) : null;
        if (typeof body === "object" && body !== null && "expectedRevision" in body && "objects" in body) {
          // What the server has by now is what the save before this one met.
          judge.stored(server);
          judge.sends(roomOf(body.objects as BatchObjectInput[]), Number(body.expectedRevision));
        }
        return server.fetch(...asked);
      });
      planner = new Planner(PAGE, ME, server);
      planner.open();
      // Outside the live room, as a guest always is and a signed-in person is on their own layout.
      planner.client?.stop();
      planner.client = null;
      const opened = words(roomOf(server.rows));
      let depth = 1;
      let across = 100;
      /** The person's last "Keep mine" did not go through, and no page has opened since. */
      let keptInVain = false;
      const state = (): ReturnType<typeof store.useEditorStore.getState> => store.useEditorStore.getState();
      const idOf = (table: string): string => state().objects.find((piece) => piece.positionX.toFixed(3) === table)?.id ?? "";
      const inOrder = (when: string): void => {
        judge.stored(server);
        judge.standsOn(state().configRevision);
        const account = `session ${String(seed)}${guest ? " (a guest)" : ""}, ${when}\n${steps.join("\n")}`;
        expect(words(roomOf(state().objects)), account).toBe(words(judge.version.room));
        const unsaved = judge.unsaved(server);
        if (unsaved !== null) expect(store.hasUnsavedWork(state()), `${unsaved ? "work of the person's is unsaved, and the planner says that nothing is" : "the planner says that something is unsaved, and the person has done nothing"}\n${account}`).toBe(unsaved);
      };
      const saveSettles = async (): Promise<void> => {
        for (let turn = 0; turn < 40 && state().isSaving; turn += 1) await vi.advanceTimersByTimeAsync(50);
        expect(state().isSaving).toBe(false);
      };

      const showTheirs = async (): Promise<void> => {
        say("the person opens the newer version");
        const wasAside = judge.version.past.some((one) => one.kind === "opened");
        judge.standsOn(state().configRevision);
        const showing = state().showTheirVersion(!guest);
        // Now and then the colleague saves again while it is being read.
        if (next() < 0.2) colleague();
        await vi.advanceTimersByTimeAsync(1_000);
        if (!await showing) {
          say("  which could not be read");
          return;
        }
        const revision = state().configRevision ?? 0;
        const asStored = server.commits.find((one) => one.revision === revision);
        judge.opens(roomOf(asStored?.rows ?? []), revision);
        reach("the newer version opened");
        if (wasAside) reach("a newer version still opened from the newer one");
        expect(state().saveConflict).toBeNull();
      };
      const keepMine = async (): Promise<void> => {
        const over = state().saveConflict?.currentRevision;
        if (over === undefined) return;
        const asOpened = judge.onlyLooking() !== null;
        say(`the person keeps ${asOpened ? "the version they opened, as it is," : "theirs"} over ${String(over)}`);
        const knownBefore = judge.known.has(over);
        judge.known.add(over);
        const keeping = state().keepMine(!guest);
        await vi.advanceTimersByTimeAsync(1_000);
        const kept = await keeping;
        keptInVain = !kept;
        judge.asksToKeep(kept);
        if (kept) {
          reach(asOpened ? "a version only looked at kept over a newer one still" : "the person's version kept over the newer one");
          return;
        }
        say("  which did not go through");
        // Stored all the same, its answer lost, it is on the server's record by now. If not, that version is as it was: not to be replaced unasked.
        judge.stored(server);
        if (!knownBefore) judge.known.delete(over);
      };
      const colleague = (): void => {
        const rows = server.rows;
        const roll = next();
        const table = pick(rows);
        depth += 1;
        const to = (depth / 100).toFixed(3);
        if (roll < 0.6 && table !== undefined) server.commitAs(COLLEAGUE, (all) => all.map((row) => (row.id === table.id ? { ...row, positionZ: to } : row)));
        else if (roll < 0.8 || table === undefined) {
          across += 1;
          const made: PlacedObject = { ...storedTable(`00000000-0000-4000-9000-${String(seed * 1000 + across).padStart(12, "0")}`, across), positionZ: to };
          server.commitAs(COLLEAGUE, (all) => [...all, made]);
        } else server.commitAs(COLLEAGUE, (all) => all.filter((row) => row.id !== table.id));
        say(`the colleague saves ${String(server.revision)}: ${words(roomOf(server.rows))}`);
      };
      const undo = (): void => {
        const before = words(roomOf(state().objects));
        usePlacementNoticeStore.setState({ notice: null });
        state().undo();
        const refused = usePlacementNoticeStore.getState().notice?.text.startsWith("Nothing was undone") === true;
        if (refused && judge.version.past.at(-1)?.kind === "opened") {
          // It says it waits, and it does.
          say("the person presses Undo, which has to wait");
          expect(words(roomOf(state().objects))).toBe(before);
          reach("an Undo that had to wait");
          return;
        }
        const kind = judge.goesBack(roomOf(state().objects));
        say(`the person presses Undo${kind === "opened" ? ", back to their own version" : ""}`);
        if (kind === "opened") {
          reach("the person's own version brought back by Undo");
          // Going back chooses nothing: they are asked again.
          expect(state().saveConflict, steps.join("\n")).not.toBeNull();
        }
      };
      const save = async (): Promise<void> => {
        const nothing = !store.hasUnsavedWork(state()) || judge.onlyLooking() !== null;
        say(`the person presses Save${nothing ? ", with nothing changed on what is open" : ""}`);
        void state().saveToServer(!guest);
        await vi.advanceTimersByTimeAsync(1_000);
        await saveSettles();
        if (nothing && state().saveConflict !== null) reach("a Save with nothing changed that met a newer version");
      };
      const pressATable = (): void => {
        const before = words(roomOf(state().objects));
        const token = state().beginHistoryGesture();
        if (token !== null) state().endHistoryGesture(token);
        say("the person presses a table, and leaves it where it stands");
        expect(words(roomOf(state().objects))).toBe(before);
      };
      /** As a second finger or the browser ends a carry: every frame in one gesture, the last where the table stood. */
      const liftAndReturn = (): void => {
        const table = pick([...judge.version.room.keys()]);
        if (table === undefined) return;
        const id = idOf(table);
        const stood = state().objects.find((piece) => piece.id === id)?.positionZ ?? 0;
        const token = state().beginHistoryGesture();
        if (token === null) return;
        for (const positionZ of [stood + 0.3, stood + 0.7, stood]) state().replaceObjectsFromScene(state().objects.map((piece) => (piece.id === id ? { ...piece, positionZ } : piece)));
        state().endHistoryGesture(token);
        say(`the person lifts ${table}, and returns it to its place`);
        if (judge.version.past.at(-1)?.kind === "opened") reach("a table lifted and returned on a newer version left as it was");
        judge.carriesAndReturns();
      };
      const moveThereAndBack = (): void => {
        const table = pick([...judge.version.room.keys()]);
        if (table === undefined) return;
        const stood = judge.version.room.get(table) ?? 0;
        depth += 1;
        for (const to of [depth / 100, stood]) {
          say(`the person moves ${table} to ${to.toFixed(3)}`);
          planner?.move(idOf(table), to);
          judge.acts((room) => { room.set(table, to); });
        }
        if (judge.onlyLooking() !== null) reach("a move walked back on a newer version");
      };
      const reload = async (): Promise<void> => {
        const asking = state().saveConflict !== null;
        const behindSeveral = judge.behindSeveral();
        const own = judge.atStake(server);
        const looking = own === judge.version ? null : own;
        const expected = own.room;
        const [others, warned] = [judge.othersWaiting(own, server), bridge.leaveLosesWork(state())];
        say(`the page closes and opens again${looking !== null ? ", with their own version waiting behind the newer one" : asking ? ", with the choice still to be made" : ""}`);
        server.readFails = () => false;
        judge.stored(server);
        const found = server.revision;
        const again = planner;
        const opening = again?.reopen().then(() => {
          // Before its room is there: this person is outside it here too.
          again.client?.stop();
          again.client = null;
        });
        await vi.advanceTimersByTimeAsync(1_000);
        await opening;
        server.readFails = () => next() < 0.08;
        const screen = roomOf(state().objects);
        const why = judge.mayBeGone(own, server);
        const other = words(screen) === words(expected) ? undefined : others.find((version) => words(version.room) === words(screen));
        if (other !== undefined && (why !== null || warned)) {
          reach("the page opened on another version of theirs that waited");
        } else if (why === null) {
          expect(words(screen), `session ${String(seed)}: work gone with the page\n${steps.join("\n")}`).toBe(words(expected));
          if (behindSeveral) reach("the page closed with the person's work behind more than one newer version");
          reach(looking !== null ? "the page closed while the newer version was only looked at" : asking ? "the page closed with the choice still to be made" : "the page closed with work unsaved");
        } else if (words(screen) !== words(expected)) {
          // It opens on what the server has: as it was found, or with a save that landed as it was read.
          expect([judge.had(found), words(roomOf(server.rows))], `session ${String(seed)}\n${steps.join("\n")}`).toContain(words(screen));
          reach(why);
        }
        if ((asking || looking !== null) && words(screen) !== judge.had(found)) {
          // The choice was not made when the page closed. It opened on more than the server has, so it asks again.
          expect(state().saveConflict, `session ${String(seed)}: the choice gone with the page\n${steps.join("\n")}`).not.toBeNull();
          if (keptInVain) reach("the choice asked again on opening after a Keep mine that did not go through");
        }
        keptInVain = false;
        judge.comesBack(screen, found, server, state().configRevision, other ?? own);
      };

      for (let step = 0; step < STEPS; step += 1) {
        const roll = next();
        const here = [...judge.version.room.keys()];
        const first = here[0];
        if (judge.version.past.at(-1)?.kind === "opened" && roll >= 0.9 && first !== undefined) {
          // They change the newer version, and go back while that is being saved.
          depth += 1;
          const to = depth / 100;
          say(`the person moves ${first} to ${to.toFixed(3)}, and goes back as it is saved`);
          planner.move(idOf(first), to);
          judge.acts((room) => { room.set(first, to); });
          await vi.advanceTimersByTimeAsync(3_010);
          judge.stored(server);
          undo();
          undo();
        } else if (state().saveConflict !== null && roll < 0.45) {
          if (roll < 0.22) await showTheirs();
          else if (roll < 0.38) await keepMine();
          else state().putConflictAway();
        } else if (judge.onlyLooking() !== null && state().saveConflict === null && roll < 0.35) {
          // Save is live with nothing changed. Mostly the colleague has saved again when they press it on the newer version as it is.
          if (next() < 0.7) colleague();
          await save();
        } else if (judge.behindSeveral() && roll < 0.55) await reload();
        else if (roll < 0.22) {
          const table = pick(here);
          if (table !== undefined) {
            depth += 1;
            const to = depth / 100;
            say(`the person moves ${table} to ${to.toFixed(3)}`);
            planner.move(idOf(table), to);
            judge.acts((room) => { room.set(table, to); });
          }
        } else if (roll < 0.28) {
          across += 1;
          depth += 1;
          const table = across.toFixed(3);
          const at = depth / 100;
          say(`the person places ${table}`);
          planner.place(ROUND_TABLE, across, at);
          judge.acts((room) => { room.set(table, at); });
        } else if (roll < 0.34) {
          const table = pick(here);
          if (table !== undefined) {
            say(`the person takes ${table} away`);
            planner.takeAway(idOf(table));
            judge.acts((room) => { room.delete(table); });
          }
        } else if (roll < 0.42 && state().saveConflict === null) await save();
        else if (roll < 0.58) undo();
        else if (roll < 0.62) {
          say("the person presses Redo");
          state().redo();
          judge.goesForward();
        } else if (roll < 0.82) colleague();
        else if (roll < 0.9) await reload();
        else {
          // Time passes: a save that was waiting goes, and is answered or not.
          await vi.advanceTimersByTimeAsync(4_000);
          await saveSettles();
        }
        const hand = next();
        if (hand < 0.2) pressATable();
        else if (hand < 0.35) liftAndReturn();
        else if (hand < 0.4) moveThereAndBack();
        // Now and then the next act comes while a save is still out.
        if (next() < 0.5) {
          await vi.advanceTimersByTimeAsync(next() < 0.5 ? 3_050 : 200);
        }
        inOrder(`after step ${String(step)}`);
      }

      // The end of the day: every save gets through, and the person makes the choice that is left.
      server.fate = () => "answered";
      server.readFails = () => false;
      await vi.advanceTimersByTimeAsync(4_000);
      await saveSettles();
      for (let tries = 0; tries < 6 && (state().saveConflict !== null || state().isDirty); tries += 1) {
        if (state().saveConflict !== null) await keepMine();
        else {
          void state().saveToServer(!guest);
          await vi.advanceTimersByTimeAsync(1_000);
        }
        inOrder("at the end");
      }
      expect(state(), steps.join("\n")).toMatchObject({ saveConflict: null, isDirty: false });
      // What is on the screen is a version the server took: the newest, unless the colleague has saved again since.
      expect([opened, ...server.commits.map((one) => words(roomOf(one.rows)))], steps.join("\n")).toContain(words(judge.version.room));
      // A save still on its way as the page closed may land after it has opened again: nobody has told that page.
      if (state().configRevision === server.revision) expect(words(roomOf(server.rows)), steps.join("\n")).toBe(words(judge.version.room));
      planner.close();
      planner = null;
      await vi.advanceTimersByTimeAsync(1_000);
    }
    for (const what of [
      "the newer version opened", "a newer version still opened from the newer one", "the person's own version brought back by Undo", "an Undo that had to wait",
      "the person's version kept over the newer one", "a save stored whose answer was lost",
      "the page closed while the newer version was only looked at", "the page closed with the choice still to be made", "the page closed with work unsaved",
      "the choice asked again on opening after a Keep mine that did not go through",
      "a Save with nothing changed that met a newer version", "a version only looked at kept over a newer one still",
      "the page closed with the person's work behind more than one newer version",
      "a table lifted and returned on a newer version left as it was", "a move walked back on a newer version",
    ]) expect(reached.get(what) ?? 0, `${what}: ${JSON.stringify([...reached])}`).toBeGreaterThan(4);
  }, 120_000);

  it("is judged by one who stops at a colleague's version nobody asked about, though the person had the same on their screen before", () => {
    const TABLE = "1.000";
    const begun = (): { readonly server: StandInServer; readonly judge: Judge } => {
      const server = new StandInServer({ rows: [storedTable("00000000-0000-4000-8000-000000000001", 1, 1)] });
      return { server, judge: new Judge(roomOf(server.rows), server.revision, () => undefined, () => "") };
    };
    const saves = (server: StandInServer, by: string, to: number): void => { server.commitAs(by, (all) => all.map((row) => ({ ...row, positionZ: to.toFixed(3) }))); };
    const NOT_ASKED = "which the person was neither shown nor asked about";

    // The person had it at 2 and went on to 3. The colleague's 2 comes after that, and is replaced.
    const seenBefore = begun();
    seenBefore.judge.acts((room) => { room.set(TABLE, 2); });
    seenBefore.judge.acts((room) => { room.set(TABLE, 3); });
    saves(seenBefore.server, COLLEAGUE, 2);
    saves(seenBefore.server, ME.userId, 3);
    expect(() => { seenBefore.judge.stored(seenBefore.server); }).toThrow(NOT_ASKED);

    // It is on their screen as it is stored: both made the same.
    const onScreen = begun();
    onScreen.judge.acts((room) => { room.set(TABLE, 2); });
    saves(onScreen.server, COLLEAGUE, 2);
    onScreen.judge.stored(onScreen.server);
    onScreen.judge.acts((room) => { room.set(TABLE, 3); });
    saves(onScreen.server, ME.userId, 3);
    expect(() => { onScreen.judge.stored(onScreen.server); }).not.toThrow();

    // Or it is what their own save held, which met it.
    const onItsWay = begun();
    onItsWay.judge.acts((room) => { room.set(TABLE, 2); });
    onItsWay.judge.sends(new Map([[TABLE, 2]]), onItsWay.server.revision);
    onItsWay.judge.acts((room) => { room.set(TABLE, 3); });
    saves(onItsWay.server, COLLEAGUE, 2);
    saves(onItsWay.server, ME.userId, 3);
    expect(() => { onItsWay.judge.stored(onItsWay.server); }).not.toThrow();

    // But not what a save held that went over a version they have left since.
    const longStored = begun();
    longStored.judge.acts((room) => { room.set(TABLE, 2); });
    longStored.judge.sends(new Map([[TABLE, 2]]), longStored.server.revision);
    saves(longStored.server, ME.userId, 2);
    longStored.judge.stored(longStored.server);
    longStored.judge.standsOn(longStored.server.revision);
    longStored.judge.acts((room) => { room.set(TABLE, 3); });
    saves(longStored.server, COLLEAGUE, 2);
    saves(longStored.server, ME.userId, 3);
    expect(() => { longStored.judge.stored(longStored.server); }).toThrow(NOT_ASKED);
  });
});
