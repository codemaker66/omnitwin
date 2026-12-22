import { expect, test } from "@playwright/test";
import {
  API, FIRST_ID, SECOND_ID, closeDatabase, createLayout, movePiece, note, openPlanner, person, reload, sleep, storedLayout,
  waitLive, waitRested, type Person, type Planner,
} from "./zz-lab-live-stack.js";

// ---------------------------------------------------------------------------
// Audit lab: how often a page reads its whole layout (GET /configurations/<id>), and which part of the page asked, from
// the browser's own request events and their call stacks. A table is moved, the page saves by itself, everyone rests,
// and the reads since the move are counted; eight times over. Alone, then beside a colleague.
//
// The live client's reads, with the new client: none for one's own save, one for one save of a colleague's. With
// today's client the same counts are written down and not judged. Reads another part of the page asks for (the record
// of the gangway check reads the layout once, after the first change) are named and counted apart.
// ---------------------------------------------------------------------------

const CLIENT = process.env["LAB_CLIENT"] ?? "unnamed";
const FILE = `reads-${CLIENT}.txt`;
const LAYOUT_PATH = /^\/configurations\/[0-9a-f-]{36}$/u;
/** The parts of the page that ask for the layout; the nearest one in the call stack is the one that asked. */
const ASKERS: readonly (readonly [string, string])[] = [
  ["/layout-live/live-client.ts", "live client"],
  ["/gangway-review-record.ts", "gangway record"],
  ["/editor-store.ts", "opening"],
  ["/EditorPage.tsx", "opening"],
];
const SAVE = "POST /configurations/:id/objects/batch";
const SAVES = 8;
/** After everyone rests: long enough for a late announcement's read to be sent. */
const QUIET_MS = 2_500;

test.describe.configure({ timeout: 400_000 });

let first: Person;
let second: Person;

test.beforeAll(async () => {
  first = await person(FIRST_ID, "first planner");
  second = await person(SECOND_ID, "second planner");
});

test.afterAll(async () => {
  await closeDatabase();
});

function sentOf(planner: Planner, kind: string): number {
  return planner.traffic.sent.filter((request) => request.kind === kind).length;
}

interface StackFrame { readonly url: string; readonly functionName: string }
interface CallStack { readonly callFrames: readonly StackFrame[]; readonly parent?: CallStack }

/** Who asked for the layout, one entry a read, from here on. */
async function readsOf(planner: Planner): Promise<string[]> {
  const asked: string[] = [];
  const session = await planner.context.newCDPSession(planner.page);
  await session.send("Network.enable");
  await session.send("Debugger.enable");
  await session.send("Debugger.setAsyncCallStackDepth", { maxDepth: 32 });
  session.on("Network.requestWillBeSent", (event) => {
    const url = event.request.url;
    if (event.request.method !== "GET" || !url.startsWith(API) || !LAYOUT_PATH.test(new URL(url).pathname)) return;
    const frames: StackFrame[] = [];
    for (let stack = event.initiator.stack as CallStack | undefined; stack !== undefined; stack = stack.parent) frames.push(...stack.callFrames);
    for (const frame of frames) {
      const asker = ASKERS.find(([file]) => frame.url.includes(file));
      if (asker !== undefined) {
        asked.push(asker[1]);
        return;
      }
    }
    asked.push(`unknown (${frames.slice(0, 6).map((frame) => `${frame.url.split("/").at(-1) ?? ""}:${frame.functionName}`).join(" < ")})`);
  });
  return asked;
}

interface Turn { readonly revisions: number; readonly saves: number; readonly ownReads: readonly string[]; readonly othersReads: readonly string[] }
interface Watched { readonly planner: Planner; readonly asked: string[] }

/** One table moved by the first page, saved by itself, and everyone at rest again. */
async function oneSave(mover: Watched, other: Watched | null, configId: string, table: string, x: number): Promise<Turn> {
  const everyone = other === null ? [mover.planner] : [mover.planner, other.planner];
  const before = await storedLayout(configId);
  const own = mover.asked.length;
  const others = other?.asked.length ?? 0;
  const saves = sentOf(mover.planner, SAVE);
  await movePiece(mover.planner.page, table, x, 1);
  const rest = await waitRested(everyone, configId, 90_000);
  expect(rest.rested, `everyone at rest after the move to ${String(x)}: ${rest.state}`).toBe(true);
  await sleep(QUIET_MS);
  const after = await storedLayout(configId);
  expect(after.pieces.find((piece) => piece.id === table)?.x, "the move is stored").toBeCloseTo(x, 6);
  return {
    revisions: after.revision - before.revision,
    saves: sentOf(mover.planner, SAVE) - saves,
    ownReads: mover.asked.slice(own),
    othersReads: other?.asked.slice(others) ?? [],
  };
}

function told(turns: readonly Turn[], pick: (turn: Turn) => number): string {
  return turns.map((turn) => String(pick(turn))).join(" ");
}

/** Reads by asker, a number a turn: "live client 1 1 1; gangway record 1 0 0". */
function byAsker(turns: readonly (readonly string[])[]): string {
  const askers = [...new Set(["live client", ...turns.flat()])];
  return askers.map((asker) => `${asker} ${turns.map((asked) => String(asked.filter((one) => one === asker).length)).join(" ")}`).join(", ");
}

function live(turns: readonly (readonly string[])[]): number[] {
  return turns.map((asked) => asked.filter((asker) => asker === "live client").length);
}

test("alone: the reads after each of one's own saves", async ({ browser }) => {
  const layout = await createLayout(first, [[-4, 0], [4, 0]], "Reads, alone");
  const table = (await storedLayout(layout.id)).pieces[0]?.id ?? "";
  const planner = await openPlanner(browser, first, layout.id);
  const asked = await readsOf(planner);
  await reload(planner);
  await waitLive(planner, 1, 120_000);
  await waitRested([planner], layout.id, 90_000);
  await sleep(QUIET_MS);
  const opening = byAsker([[...asked]]);
  const turns: Turn[] = [];
  for (let step = 0; step < SAVES; step += 1) turns.push(await oneSave({ planner, asked }, null, layout.id, table, -6 + step));
  note(FILE, `alone, ${CLIENT} client: reads while the page loads again: ${opening}; after each own save: ${byAsker(turns.map((t) => t.ownReads))}; `
    + `saves sent ${told(turns, (t) => t.saves)}; revisions ${told(turns, (t) => t.revisions)}`);
  await planner.context.close();
  expect(turns.every((turn) => turn.saves === 1 && turn.revisions === 1), "one save for each move").toBe(true);
  if (CLIENT === "new") expect(live(turns.map((turn) => turn.ownReads)), "the live client's reads after one's own saves").toEqual(turns.map(() => 0));
});

test("beside a colleague: the saver's reads and the colleague's", async ({ browser }) => {
  const layout = await createLayout(first, [[-4, 0], [4, 0]], "Reads, beside a colleague");
  const table = (await storedLayout(layout.id)).pieces[0]?.id ?? "";
  const mover = await openPlanner(browser, first, layout.id);
  const other = await openPlanner(browser, second, layout.id);
  const moversReads = await readsOf(mover);
  const othersReads = await readsOf(other);
  await waitLive(mover, 2, 120_000);
  await waitLive(other, 2, 120_000);
  await waitRested([mover, other], layout.id, 90_000);
  await sleep(QUIET_MS);
  const turns: Turn[] = [];
  for (let step = 0; step < SAVES; step += 1) {
    turns.push(await oneSave({ planner: mover, asked: moversReads }, { planner: other, asked: othersReads }, layout.id, table, -6 + step));
  }
  note(FILE, `beside a colleague, ${CLIENT} client: the saver's reads: ${byAsker(turns.map((t) => t.ownReads))}; `
    + `the colleague's reads: ${byAsker(turns.map((t) => t.othersReads))}; saves sent ${told(turns, (t) => t.saves)}; revisions ${told(turns, (t) => t.revisions)}`);
  await mover.context.close();
  await other.context.close();
  expect(turns.every((turn) => turn.saves === 1 && turn.revisions === 1), "one save for each move").toBe(true);
  if (CLIENT === "new") {
    expect(live(turns.map((turn) => turn.ownReads)), "the saver's live client").toEqual(turns.map(() => 0));
    expect(live(turns.map((turn) => turn.othersReads)), "the colleague's live client").toEqual(turns.map(() => 1));
  }
});
