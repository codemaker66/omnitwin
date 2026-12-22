import { expect, test } from "@playwright/test";
import {
  FIRST_ID, SECOND_ID, closeDatabase, createLayout, movePiece, note, openPlanner, person, sleep, storedLayout,
  waitLive, waitRested, type Person, type Planner,
} from "./zz-lab-live-stack.js";

// ---------------------------------------------------------------------------
// Audit lab: how often a page reads its whole layout (GET /configurations/<id>), counted from the browser's own
// request events. A table is moved, the page saves by itself, everyone rests, and the reads since the move are
// counted; eight times over. Alone, then beside a colleague.
//
// With the new client: none for one's own save, one for one save of a colleague's. With today's client the same
// counts are written down and not judged.
// ---------------------------------------------------------------------------

const CLIENT = process.env["LAB_CLIENT"] ?? "unnamed";
const FILE = `reads-${CLIENT}.txt`;
const READ = "GET /configurations/:id";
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

interface Turn { readonly revisions: number; readonly saves: number; readonly ownReads: number; readonly othersReads: number }

/** One table moved by the first page, saved by itself, and everyone at rest again. */
async function oneSave(mover: Planner, other: Planner | null, configId: string, table: string, x: number): Promise<Turn> {
  const everyone = other === null ? [mover] : [mover, other];
  const before = await storedLayout(configId);
  const own = sentOf(mover, READ);
  const others = other === null ? 0 : sentOf(other, READ);
  const saves = sentOf(mover, SAVE);
  await movePiece(mover.page, table, x, 1);
  const rest = await waitRested(everyone, configId, 90_000);
  expect(rest.rested, `everyone at rest after the move to ${String(x)}: ${rest.state}`).toBe(true);
  await sleep(QUIET_MS);
  const after = await storedLayout(configId);
  expect(after.pieces.find((piece) => piece.id === table)?.x, "the move is stored").toBeCloseTo(x, 6);
  return {
    revisions: after.revision - before.revision,
    saves: sentOf(mover, SAVE) - saves,
    ownReads: sentOf(mover, READ) - own,
    othersReads: other === null ? 0 : sentOf(other, READ) - others,
  };
}

function told(turns: readonly Turn[], pick: (turn: Turn) => number): string {
  return turns.map((turn) => String(pick(turn))).join(" ");
}

test("alone: the reads after each of one's own saves", async ({ browser }) => {
  const layout = await createLayout(first, [[-4, 0], [4, 0]], "Reads, alone");
  const table = (await storedLayout(layout.id)).pieces[0]?.id ?? "";
  const planner = await openPlanner(browser, first, layout.id);
  await waitLive(planner, 1, 120_000);
  await waitRested([planner], layout.id, 90_000);
  await sleep(QUIET_MS);
  const opening = sentOf(planner, READ);
  const turns: Turn[] = [];
  for (let step = 0; step < SAVES; step += 1) turns.push(await oneSave(planner, null, layout.id, table, -6 + step));
  note(FILE, `alone, ${CLIENT} client: reads while opening ${String(opening)}; after each own save ${told(turns, (t) => t.ownReads)}; `
    + `saves sent ${told(turns, (t) => t.saves)}; revisions ${told(turns, (t) => t.revisions)}`);
  await planner.context.close();
  expect(turns.every((turn) => turn.saves === 1 && turn.revisions === 1), "one save for each move").toBe(true);
  if (CLIENT === "new") expect(turns.map((turn) => turn.ownReads), "reads after one's own saves").toEqual(turns.map(() => 0));
});

test("beside a colleague: the saver's reads and the colleague's", async ({ browser }) => {
  const layout = await createLayout(first, [[-4, 0], [4, 0]], "Reads, beside a colleague");
  const table = (await storedLayout(layout.id)).pieces[0]?.id ?? "";
  const mover = await openPlanner(browser, first, layout.id);
  const other = await openPlanner(browser, second, layout.id);
  await waitLive(mover, 2, 120_000);
  await waitLive(other, 2, 120_000);
  await waitRested([mover, other], layout.id, 90_000);
  await sleep(QUIET_MS);
  const turns: Turn[] = [];
  for (let step = 0; step < SAVES; step += 1) turns.push(await oneSave(mover, other, layout.id, table, -6 + step));
  note(FILE, `beside a colleague, ${CLIENT} client: the saver's reads ${told(turns, (t) => t.ownReads)}; `
    + `the colleague's reads ${told(turns, (t) => t.othersReads)}; saves sent ${told(turns, (t) => t.saves)}; revisions ${told(turns, (t) => t.revisions)}`);
  await mover.context.close();
  await other.context.close();
  expect(turns.every((turn) => turn.saves === 1 && turn.revisions === 1), "one save for each move").toBe(true);
  if (CLIENT === "new") {
    expect(turns.map((turn) => turn.ownReads), "the saver's reads").toEqual(turns.map(() => 0));
    expect(turns.map((turn) => turn.othersReads), "the colleague's reads").toEqual(turns.map(() => 1));
  }
});
