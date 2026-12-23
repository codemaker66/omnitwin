import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as authBridge from "../../../api/auth-bridge.js";
import * as configurations from "../../../api/configurations.js";
import * as bridge from "../../../components/editor/EditorBridge.js";
import * as actionLog from "../../../stores/action-log-store.js";
import * as auth from "../../../stores/auth-store.js";
import * as store from "../../../stores/editor-store.js";
import * as liveStore from "../../../stores/layout-live-store.js";
import * as selection from "../../../stores/selection-store.js";
import * as live from "../live-client.js";
import * as liveDocument from "../live-document.js";
import { Planner, ROUND_TABLE, StandInServer, storedTable, type PlannerModules, type SaveFate } from "./stand-in-layout.js";
import { roomOf, seeded, words, type Room } from "./walk-rooms.js";

// ---------------------------------------------------------------------------
// As save-clash-walk.test.ts, in the live room: while the person looks at the
// colleague's version, or works on it, each save of the colleague's is taken
// into it. They also open another room and come back, and the connection goes
// and returns. A lifted table is returned as the planner returns it, by the
// difference, which can miss its place by the last bits of a number.
//
// The judge writes down each version the person has open or set aside, and
// what the server had where it began. What differs between the two is work of
// theirs that is unsaved. After every step it asks:
//
//  - a colleague's save changes on the screen what they changed, and nothing
//    else, unless the person has unsaved work on the same table;
//  - the planner says that work is unsaved wherever some is;
//  - when the page goes or another room is opened, everything unsaved is there
//    on coming back, in whichever version it is, unless the page said before
//    that it would not be; and it says so only where two versions hold some;
//  - "saved" is said of leaving only with nothing unsaved, and "kept" only
//    where all of it is then there again;
//  - Undo goes back to the person's own version as they left it, and past no
//    work of theirs on the newer one that is still unsaved.
//
// The person's own version may be let go in one way only: something they did
// on the newer one stands.
//
// It is walked twice. First each save is answered or never arrives. Then
// answers are lost after the save was stored, most of all those of a save that
// takes a table away, and some saves are slow. What such a save stored is on
// the server, whatever this page knows of it: it does not have to come back.
// ---------------------------------------------------------------------------

vi.mock("../../../api/spaces.js", () => ({ getSpace: vi.fn(async () => Promise.reject(new Error("no space in tests"))) }));

const PAGE: PlannerModules = { store, bridge, live, liveDocument, liveStore, selection, actionLog, authBridge, auth, configurations };
const ME = { userId: "planner-here", name: "Planner Here" };
const COLLEAGUE = "planner-there";
const SESSIONS = 160;
const STEPS = 20;
/** Of the saves that go while answers are lost, how many end so, each with those before it. */
const LOST: readonly (readonly [SaveFate, number])[] = [
  ["dropped-before-commit", 0.04], ["dropped-after-commit", 0.1], ["gateway-after-commit", 0.13], ["sent-twice-after-commit", 0.15], ["unavailable", 0.17],
];

/** A version on this page. `opened` is the newer version with nothing of the person's in it, for one opened over their own. */
interface Version { room: Room; base: number; opened: Room | null; /** The tables an Undo last changed there. */ readonly takenBack: Set<string>; /** The colleague did there just what the person had done: it stands as either's, and bringing back what both took away is theirs too. */ bothDidIt: boolean }

/** The tables that stand otherwise in the one than in the other, or in one only. */
function differing(one: Room, other: Room): string[] {
  const depth = (room: Room, table: string): string => room.get(table)?.toFixed(3) ?? "none";
  return [...new Set([...one.keys(), ...other.keys()])].filter((table) => depth(one, table) !== depth(other, table));
}

/** This room with these tables as the other has them. */
function withThose(room: Room, tables: readonly string[], as: Room): Room {
  const now = new Map(room);
  for (const table of tables) {
    const depth = as.get(table);
    if (depth === undefined) now.delete(table);
    else now.set(table, depth);
  }
  return now;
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

describe("the colleague's version is open, and they go on saving", () => {
  it.each([
    ["with each save answered or never arrived", false],
    ["with answers lost after the save was stored", true],
  ])("loses nothing the person did, in either version, that the page had not said it would lose, %s", async (_how, losesAnswers) => {
    const reached = new Map<string, number>();
    const reach = (what: string): void => { reached.set(what, (reached.get(what) ?? 0) + 1); };
    for (let seed = 1; seed <= SESSIONS; seed += 1) {
      localStorage.clear();
      const next = seeded(seed);
      const pick = <T>(from: readonly T[]): T | undefined => from[Math.floor(next() * from.length)];
      const steps: string[] = [];
      const say = (line: string): void => { steps.push(line); };
      const account = (): string => `session ${String(seed)}\n${steps.join("\n")}`;
      const server = new StandInServer({ rows: [1.234, 2.171, 3.618].map((depth, index) => storedTable(`00000000-0000-4000-8000-00000000000${String(index + 1)}`, index + 1, depth)) });
      const had = new Map<number, Room>([[server.revision, roomOf(server.rows)]]);
      let connected = true;
      let fateOfLast: SaveFate = "answered";
      const fateOfNext = (): SaveFate => {
        if (!losesAnswers) return connected && next() >= 0.05 ? "answered" : "dropped-before-commit";
        if (!connected) return "dropped-before-commit";
        const roll = next();
        if (unsavedIn(top()).some((table) => !top().room.has(table)) && roll < 0.5) return "dropped-after-commit";
        return LOST.find(([, below]) => roll < below)?.[0] ?? "answered";
      };
      server.fate = (): SaveFate => {
        fateOfLast = fateOfNext();
        if (losesAnswers && fateOfLast !== "answered") say(`  (a save of the person's: ${fateOfLast})`);
        return fateOfLast;
      };
      if (losesAnswers) server.slowerBy = () => (next() < 0.1 ? 2_500 : 0);
      server.readFails = () => !connected;
      /** The person's last save has had no answer: it is on its way, or was lost. */
      let unanswered = false;
      /** What the server had when it last refused a save of theirs. */
      let refusedAt = 0;
      /** What they changed while a save was out: whatever that save stored, these are theirs as they stand. */
      const meanwhile = new Set<string>();
      /** The saves of theirs whose answer reached the page that sent them: one that comes after they have left does not. */
      const heardHere = new Set<number>();
      let opening = 0;
      vi.stubGlobal("fetch", async (...asked: Parameters<typeof server.fetch>) => {
        const [address, sent] = asked;
        const isSave = sent?.method === "POST" && typeof address === "string" && address.endsWith("/objects/batch");
        const [lost, sentFrom] = [unanswered, opening];
        if (isSave) unanswered = true;
        const answer = await server.fetch(...asked);
        // A refusal says nothing of the save before it, whose answer was lost.
        if (isSave) unanswered = fateOfLast !== "answered" || (lost && answer.status === 409);
        if (isSave && answer.status === 409) refusedAt = server.revision;
        const stored = server.commits.filter((commit) => commit.by !== COLLEAGUE).at(-1);
        if (isSave && fateOfLast === "answered" && answer.ok && sentFrom === opening && stored !== undefined) heardHere.add(stored.revision);
        return answer;
      });
      const page = new Planner(PAGE, ME, server);
      planner = page;
      page.open();
      const state = (): ReturnType<typeof store.useEditorStore.getState> => store.useEditorStore.getState();
      const screen = (): Room => roomOf(state().objects);
      /** The person's versions, the one on the screen last. */
      let versions: Version[] = [{ room: screen(), base: server.revision, opened: null, takenBack: new Set(), bothDidIt: false }];
      const top = (): Version => {
        const last = versions.at(-1);
        if (last === undefined) throw new Error("no version is open");
        return last;
      };
      let depth = 4;
      let across = 100;
      /** A place nothing has stood in, to the millimetre, whose last bits a returned table can miss. */
      const somewhere = (): number => { depth += 1; return Number((depth * 0.0371).toFixed(3)); };
      const idOf = (table: string): string => state().objects.find((piece) => piece.positionX.toFixed(3) === table)?.id ?? "";

      const unsavedIn = (version: Version): string[] => differing(version.room, had.get(version.base) ?? new Map());
      const standsThere = (version: Version): boolean => version.opened !== null && (version.bothDidIt || differing(version.room, version.opened).length > 0);
      const savesUnheard = (after: number): (typeof server.commits) => (losesAnswers ? server.commits.filter((commit) => commit.by !== COLLEAGUE && !heardHere.has(commit.revision) && commit.revision > after) : []);
      /** A save of theirs that no page heard of stored the table as they left it there, whatever a colleague did to it since. */
      const storedUnheard = (version: Version, table: string): boolean => savesUnheard(version.base).some((commit) => !differing(version.room, roomOf(commit.rows)).includes(table));
      const owed = (version: Version): string[] => unsavedIn(version).filter((table) => !storedUnheard(version, table));
      /** The page cannot know yet what the server has: such a save, or one that was refused and the newer version not read yet. */
      const unheard = (): boolean => {
        const now = state().configRevision ?? 0;
        return unanswered || (losesAnswers && (state().isSaving || (refusedAt > now && (state().saveConflict === null || !connected)))) || savesUnheard(now).length > 0;
      };
      /** The versions that hold unsaved work which has to come back: the open one, and each beneath it over which nothing of the person's stands. */
      const holding = (): Version[] => {
        const all = owed(top()).length > 0 ? [top()] : [];
        for (let at = versions.length - 1; at > 0; at -= 1) {
          const [over, beneath] = [versions[at], versions[at - 1]];
          if (over === undefined || beneath === undefined || standsThere(over)) break;
          if (owed(beneath).length > 0) all.push(beneath);
        }
        return all;
      };

      /** How many versions hold unsaved work, whatever stands over them. The planner may count one more than has to come back (Undo having taken all steps on the newer one back), and one that a save no page heard of came after. */
      const holdingSome = (): number => versions.filter((version) => unsavedIn(version).length > 0 || savesUnheard(version.base).length > 0).length;

      /** Takes in what the server has stored and what this page has heard of it, and holds the screen to it. */
      const catchUp = (when: string): void => {
        for (const commit of server.commits) had.set(commit.revision, roomOf(commit.rows));
        const now = state().configRevision ?? 0;
        const version = top();
        const free = new Set<string>();
        // A save no page heard of left its tables unsaved for all the page knows: what a colleague did to one of them since gives way.
        const thought = savesUnheard(version.base).length > 0 ? unsavedIn(version) : [];
        for (const commit of server.commits.filter((one) => one.revision > version.base && one.revision <= now)) {
          const [before, after, unsaved] = [had.get(version.base), had.get(commit.revision), unsavedIn(version)];
          version.base = commit.revision;
          if (commit.by !== COLLEAGUE || before === undefined || after === undefined) continue;
          // Both made the same layout, as when each takes the one table away: what the person did stands, and it is saved.
          if (unsaved.length > 0 && differing(version.room, after).length === 0) {
            version.bothDidIt = true;
            continue;
          }
          const theirs = differing(before, after);
          for (const table of theirs) if (unsaved.includes(table) || thought.includes(table) || meanwhile.has(table)) free.add(table);
          version.room = withThose(version.room, theirs, after);
          if (version.opened === null) continue;
          reach(unsaved.length > 0 ? "a save of the colleague's taken into a newer version the person had changed" : "a save of the colleague's taken into the newer version");
          // A table the person placed there is their doing still, wherever the colleague has moved it.
          const { opened } = version;
          version.opened = withThose(opened, theirs.filter((table) => opened.has(table) || !before.has(table)), after);
        }
        const shown = screen();
        const wrong = differing(shown, version.room).filter((table) => !free.has(table));
        expect(wrong, `${when}: the screen has [${words(shown)}] and should have [${words(version.room)}]\n${account()}`).toEqual([]);
        version.room = shown;
        if (!unheard()) meanwhile.clear();
        const all = holding();
        if (all.length > 0) expect(store.hasUnsavedWork(state()), `${when}: work of the person's is unsaved, and the planner says that nothing is\n${account()}`).toBe(true);
        if (all.length > 1) expect(bridge.leaveLosesWork(state()), `${when}: two versions hold unsaved work, and the page would go without a word\n${account()}`).toBe(true);
        // Until a save is answered, what is taken back since may be unsaved for all the page knows.
        if (holdingSome() < 2 && !unheard()) expect(bridge.leaveLosesWork(state()), `${when}: the browser would ask, with nothing to lose\n${account()}`).toBe(false);
      };
      const pass = async (ms: number, when: string): Promise<void> => {
        await vi.advanceTimersByTimeAsync(ms);
        for (let turn = 0; turn < 40 && state().isSaving && ms >= 1_000; turn += 1) await vi.advanceTimersByTimeAsync(50);
        catchUp(when);
      };

      const move = (table: string, to: number): void => {
        say(`the person moves ${table} to ${to.toFixed(3)}`);
        page.move(idOf(table), to);
        top().room = withThose(top().room, [table], new Map([[table, to]]));
        top().takenBack.delete(table);
        catchUp("after a move");
      };
      const takeAway = (table: string): void => {
        say(`the person takes ${table} away`);
        page.takeAway(idOf(table));
        top().room = withThose(top().room, [table], new Map());
        top().takenBack.delete(table);
        catchUp("after a removal");
      };
      const colleague = (): void => {
        const rows = server.rows;
        const table = pick(rows);
        const to = somewhere().toFixed(3);
        const roll = next();
        if (table !== undefined && (roll < 0.6 || rows.length < 3)) server.commitAs(COLLEAGUE, (all) => all.map((row) => (row.id === table.id ? { ...row, positionZ: to } : row)));
        else if (roll < 0.8 || table === undefined) {
          across += 1;
          const made = { ...storedTable(`00000000-0000-4000-9000-${String(seed * 1000 + across).padStart(12, "0")}`, across), positionZ: to };
          server.commitAs(COLLEAGUE, (all) => [...all, made]);
        } else server.commitAs(COLLEAGUE, (all) => all.filter((row) => row.id !== table.id));
        say(`the colleague saves ${String(server.revision)}: ${words(roomOf(server.rows))}`);
      };
      /** As SelectionSystem's returnLiftedPiece: back by the difference, z + (origin - z). */
      const liftAndReturn = (table: string): void => {
        const id = idOf(table);
        const stood = state().objects.find((piece) => piece.id === id)?.positionZ ?? 0;
        let carried = stood + 0.3;
        for (let tries = 0; tries < 200 && carried + (stood - carried) === stood; tries += 1) carried += 0.0137;
        const token = state().beginHistoryGesture();
        if (token === null) return;
        for (const positionZ of [stood + 0.2, carried, carried + (stood - carried)]) state().replaceObjectsFromScene(state().objects.map((piece) => (piece.id === id ? { ...piece, positionZ } : piece)));
        state().endHistoryGesture(token);
        bridge.scheduleAutoSave(true);
        say(`the person lifts ${table}, and returns it to its place`);
        if (carried + (stood - carried) !== stood) reach("a table returned to its place but for the last bits of a number");
        catchUp("after a table lifted and returned");
      };
      const undo = (): void => {
        const [own, step] = [versions.at(-2), state().history.past.at(-1)];
        const [left, stays] = [top(), new Set(unsavedIn(top()))];
        state().undo();
        if (own !== undefined && step?.label === "Show the newer version" && state().history.past.at(-1) !== step) {
          say("the person presses Undo, back to their own version");
          // What an Undo had taken back already is nothing they did there, though the colleague has changed that table since.
          const work = differing(left.room, left.opened ?? new Map()).filter((table) => stays.has(table) && !left.takenBack.has(table));
          expect(work, `Undo went back past work of theirs that is unsaved\n${account()}`).toEqual([]);
          versions = versions.slice(0, -1);
          reach("the person's own version brought back by Undo");
        } else {
          bridge.scheduleAutoSave(true);
          say("the person presses Undo");
          const [saved, before] = [unsavedIn(left).length === 0, left.room];
          top().room = screen();
          for (const table of differing(before, top().room)) {
            top().takenBack.add(table);
            if (losesAnswers && unanswered) meanwhile.add(table);
          }
          const stored = savesUnheard(top().base).map((commit) => roomOf(commit.rows));
          if ([...top().room.keys()].some((table) => !before.has(table) && stored.some((room) => !room.has(table)))) reach("a table brought back by Undo, whose removal was stored without an answer");
          else if (stored.length > 0) reach("another change undone that was stored without an answer");
          if (saved && versions.length > 1 && unsavedIn(top()).length > 0 && !standsThere(top())) reach("a change on the newer version undone after it had saved");
        }
        catchUp("after Undo");
      };
      const redo = (): void => {
        if (state().history.future.length === 0) return;
        say("the person presses Redo");
        state().redo();
        bridge.scheduleAutoSave(true);
        for (const table of differing(top().room, screen())) top().takenBack.delete(table);
        top().room = screen();
        catchUp("after Redo");
      };
      const takeBackByHand = (): void => {
        const { opened, room } = top();
        const before = had.get(server.revision - 1);
        const last = server.commits.at(-1);
        if (opened === null || before === undefined || last?.by !== COLLEAGUE || last.revision !== top().base) return;
        const table = differing(before, opened).find((one) => room.get(one) === opened.get(one));
        if (table === undefined) return;
        const was = before.get(table);
        if (was !== undefined && !room.has(table)) return;
        if (was === undefined) takeAway(table);
        else move(table, was);
        reach("what the colleague's newest save did taken back by hand");
      };

      /** What was asked for, once it is answered: a slow save holds it up. */
      const answered = async <T>(asked: Promise<T>): Promise<T> => {
        let done = false;
        const noted = asked.finally(() => { done = true; });
        for (let turn = 0; turn < 60 && !done; turn += 1) await vi.advanceTimersByTimeAsync(500);
        expect(done, `no answer in half a minute\n${account()}`).toBe(true);
        return noted;
      };
      const showTheirs = async (): Promise<void> => {
        say("the person opens the newer version");
        const showing = state().showTheirVersion(true);
        await vi.advanceTimersByTimeAsync(1_000);
        if (!await answered(showing)) {
          say("  which could not be read");
          return;
        }
        for (const commit of server.commits) had.set(commit.revision, roomOf(commit.rows));
        const base = state().configRevision ?? 0;
        const opened = had.get(base) ?? new Map<string, number>();
        versions.push({ room: opened, base, opened, takenBack: new Set(), bothDidIt: false });
        if (versions.length > 2) reach("a newer version still opened from the newer one");
        catchUp("after opening the newer version");
      };
      const keepMine = async (): Promise<void> => {
        say("the person keeps theirs");
        const keeping = state().keepMine(true);
        await vi.advanceTimersByTimeAsync(1_000);
        say(await answered(keeping) ? "  and it is saved" : "  which did not go through");
        // They chose this version over the colleague's: nothing of that is to be put on the screen.
        top().base = state().configRevision ?? 0;
        for (const commit of server.commits) had.set(commit.revision, roomOf(commit.rows));
        catchUp("after Keep mine");
      };

      /** The layout opens again, `gone` telling how it went. What it opens on is one of the versions that held unsaved work, or the server's. */
      const opensAgain = async (gone: string, warned: boolean, held: readonly Version[], open: Version): Promise<void> => {
        if (!connected) reconnect();
        const kept = localStorage.length;
        opening += 1;
        const reopened = page.reopen();
        await vi.advanceTimersByTimeAsync(2_000);
        await reopened;
        const shown = words(screen());
        for (const commit of server.commits) had.set(commit.revision, roomOf(commit.rows));
        /** Every unsaved table of it stands as they left it, or was stored so. */
        const cameAsStored = (version: Version): boolean => differing(version.room, screen()).every((table) => !unsavedIn(version).includes(table) || storedUnheard(version, table));
        const came = held.filter((version) => words(version.room) === shown || (losesAnswers && cameAsStored(version)));
        if (held.length > 0) expect(came.length, `${gone}: ${warned ? "neither version is there" : "work is gone, and nothing had been said"}. It opens on [${shown}], ${String(kept)} kept\n${account()}`).toBeGreaterThan(0);
        const asStored = words(roomOf(server.rows));
        // One of theirs as they left it: an Undo of a save no page heard of is unsaved, for all the version it stands on has the table so.
        const asLeft = versions.some((version) => words(version.room) === shown && (losesAnswers && version === open || savesUnheard(version.base).length > 0));
        if (held.length === 0 && shown !== asStored && !asLeft) {
          // More careful than it has to be: something they did on the newer version stands, and their own is there all the same.
          const beneath = versions.slice(0, -1).filter((version) => unsavedIn(version).length > 0).map((version) => words(version.room));
          expect(beneath, `${gone}: it opens on what nobody left\n${account()}`).toContain(shown);
          reach("the person's own version there again, though something they did on the newer one stood");
        }
        // Their own version, from beneath the newer one: the choice between the two is asked again, where they differ.
        if (!came.includes(open) && shown !== asStored) expect(state().saveConflict, `${gone}: the choice is gone\n${account()}`).not.toBeNull();
        // One they asked to keep stands on the version it was kept over, though that did not go through and the page asks from the older one.
        const from = came[0] ?? (losesAnswers ? versions.find((version) => words(version.room) === shown) : undefined);
        versions = [{ room: screen(), base: Math.max(state().configRevision ?? 0, from?.base ?? 0), opened: null, takenBack: new Set(), bothDidIt: false }];
        unanswered = false;
        refusedAt = 0;
        catchUp("after opening again");
      };
      const reload = async (): Promise<void> => {
        const warned = bridge.leaveLosesWork(state());
        // Told that something would be lost, they find one of the versions that held work.
        const held = warned ? versions.filter((version) => unsavedIn(version).length > 0) : holding();
        if (warned) reach("the browser asked before the page went");
        else if (held.length > 0 && !held.includes(top())) reach("the page closed with the person's own version waiting, and it came back");
        else if (held.length > 0 && versions.length > 1) reach("the page closed with work on the newer version, and it came back");
        say(`the page closes${warned ? ", though the browser asked," : ""} and opens again`);
        store.keepUnsavedWorkOnDevice();
        await opensAgain("the page closed", warned, held, top());
      };
      const otherRoom = async (): Promise<void> => {
        const unsaved = unsavedIn(top()).length > 0;
        say("the person opens another room");
        // The slate goes on as soon as it is answered, and the planner closes the layout on arriving.
        const leaving = store.saveBeforeLayoutChange().then((outcome) => {
          catchUp("after leaving for another room");
          say(`  ${outcome}`);
          const [held, note] = [holding(), state().leftBehind];
          if (outcome !== "not-kept") {
            store.closeLayout();
            opening += 1;
          }
          return { outcome, held, note };
        });
        await vi.advanceTimersByTimeAsync(12_000);
        const { outcome, held, note } = await answered(leaving);
        if (outcome === "saved") expect(held.length, `"saved", with work unsaved\n${account()}`).toBe(0);
        if (outcome === "not-kept") {
          // The room stays open, and says why.
          if (!unheard()) expect(holdingSome(), `the room is held back, with nothing to lose\n${account()}`).toBeGreaterThan(1);
          reach("another room waited, with work in two versions");
          catchUp("after another room waited");
          return;
        }
        if (unsaved && versions.length > 1 && connected) reach("another room opened, and the work on the newer version saved first");
        if (outcome === "kept") expect(note?.kept, account()).toBe(true);
        if (next() < 0.4) colleague();
        await opensAgain("another room was opened", false, held, top());
      };
      const reconnect = (): void => {
        say("the connection is back");
        connected = true;
        server.restoreRoom(ME.userId);
        store.useEditorStore.setState({ isOnline: true });
      };
      const disconnect = (): void => {
        say("the connection goes");
        connected = false;
        server.dropRoom(ME.userId);
        store.useEditorStore.setState({ isOnline: false });
      };
      /** A change that has saved is undone with no connection, and another room is opened: that Undo and the person's own version are both unsaved. */
      const undoneOffline = async (table: string, when: string): Promise<void> => {
        move(table, somewhere());
        await pass(4_000, when);
        if (connected) disconnect();
        undo();
        catchUp(when);
        await otherRoom();
      };
      /** A table taken away and brought back while the save without it has gone, answered or not. */
      const broughtBack = async (table: string, when: string): Promise<void> => {
        takeAway(table);
        await pass(3_030, when);
        if (next() < 0.5) colleague();
        if (next() < 0.5) await pass(200, when);
        undo();
      };
      /** A change that does not get to the server before the page goes, and a colleague's save meanwhile: the choice is asked on opening. */
      const cutShort = async (): Promise<void> => {
        const table = pick([...top().room.keys()]);
        if (table === undefined) return;
        move(table, somewhere());
        const held = holding();
        say("the page closes before that is saved, and opens again");
        store.keepUnsavedWorkOnDevice();
        page.close();
        colleague();
        await opensAgain("the page closed", false, held, top());
        if (state().saveConflict !== null) await showTheirs();
      };

      await pass(1_000, "at the start");
      await cutShort();
      for (let step = 0; step < STEPS; step += 1) {
        const when = `after step ${String(step)}`;
        const roll = next();
        const here = pick([...top().room.keys()]);
        const opened = top().opened;
        if (state().saveConflict !== null && roll < 0.6) await (roll < 0.45 ? showTheirs() : keepMine());
        else if (versions.length === 1 && state().saveConflict === null && roll < 0.5) await cutShort();
        else if (roll < 0.2) colleague();
        else if (roll < 0.28) takeBackByHand();
        else if (here !== undefined && roll < 0.38) move(here, somewhere());
        else if (here !== undefined && roll < 0.45) {
          // There and back, with the keys: at once, or after the change has been saved.
          const back = opened?.get(here) ?? top().room.get(here);
          move(here, somewhere());
          if (next() < 0.5) await pass(4_000, when);
          if (back !== undefined && top().room.has(here)) move(here, back);
        } else if (here !== undefined && roll < 0.53) liftAndReturn(here);
        else if (here !== undefined && roll < 0.58 && top().room.size > 1) {
          if (losesAnswers && roll < 0.56) await broughtBack(here, when);
          else takeAway(here);
        }
        else if (roll < 0.62) {
          across += 1;
          const at = somewhere();
          say(`the person places ${across.toFixed(3)}`);
          page.place(ROUND_TABLE, across, at);
          top().room = withThose(top().room, [across.toFixed(3)], new Map([[across.toFixed(3), at]]));
          catchUp(when);
        } else if (roll < 0.74) undo();
        else if (roll < 0.77) redo();
        else if (roll < 0.83) await reload();
        else if (roll < 0.9) await (here !== undefined && versions.length > 1 && roll < 0.86 ? undoneOffline(here, when) : otherRoom());
        else if (roll < 0.93 || !connected) (connected ? disconnect : reconnect)();
        else if (roll < 0.96 && versions.length > 1) {
          // From here until it opens again the page hears of the colleague's saves only from a save of its own: then it asks.
          say("the live room closes to this page");
          page.client?.stop();
          page.client = null;
          colleague();
          void state().saveToServer(true);
          await pass(1_000, when);
        }
        else await pass(4_000, when);
        // The next act comes at once, or while a save is out, or after it.
        const pace = next();
        if (pace < 0.8) await pass(pace < 0.3 ? 4_000 : pace < 0.5 ? 3_030 : 200, when);
      }

      // The end of the day: the connection holds, and the person makes the choice that is left.
      if (!connected) reconnect();
      server.fate = () => { fateOfLast = "answered"; return fateOfLast; };
      await pass(40_000, "at the end");
      for (let tries = 0; tries < 6 && (state().saveConflict !== null || state().isDirty); tries += 1) {
        if (state().saveConflict !== null) await keepMine();
        else void state().saveToServer(true);
        await pass(1_000, "at the end");
      }
      expect(state(), account()).toMatchObject({ saveConflict: null, isDirty: false });
      // A page that is out of the live room can stand on an older save, with nothing of the person's unsaved.
      expect(words(had.get(state().configRevision ?? 0) ?? new Map()), account()).toBe(words(screen()));
      page.close();
      planner = null;
      await vi.advanceTimersByTimeAsync(1_000);
    }
    for (const what of [
      "a save of the colleague's taken into the newer version", "a save of the colleague's taken into a newer version the person had changed",
      "what the colleague's newest save did taken back by hand", "a table returned to its place but for the last bits of a number",
      "a change on the newer version undone after it had saved", "the person's own version brought back by Undo", "a newer version still opened from the newer one",
      "the browser asked before the page went", "the page closed with the person's own version waiting, and it came back", "the page closed with work on the newer version, and it came back",
      "another room opened, and the work on the newer version saved first", "another room waited, with work in two versions",
      ...(losesAnswers ? ["a table brought back by Undo, whose removal was stored without an answer", "another change undone that was stored without an answer"] : []),
    ]) expect(reached.get(what) ?? 0, `${what}: ${JSON.stringify([...reached])}`).toBeGreaterThan(4);
  }, 120_000);
});
