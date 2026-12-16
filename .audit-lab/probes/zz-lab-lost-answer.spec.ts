import { test } from "@playwright/test";
import {
  FIRST_ID, SECOND_ID, Story, closeDatabase, comeBack, createLayout, goAway, lostAnswer, movePiece, openPlanner,
  person, phase, pieceAt, piecesAt, placeTable, reload, removePiece, sleep, tell, viewOf, waitLive, waitRested,
  type Person, type Planner, type Spot,
} from "./zz-lab-live-stack.js";

// ---------------------------------------------------------------------------
// Audit lab: a save's answer lost on the way back, as a person meets it. A real browser, the real API and database:
// the planner's save reaches the server and is stored, and the browser's own routing drops the answer. Then the
// planner goes on, and each story reads what is stored and what each screen and editor holds, at every step.
//
// The judge: each piece placed stands once, in the database and on each screen, where its person left it. Pieces
// standing twice are counted. A story never stops at its first finding: it tells every step, then is judged.
// Today's default branch is expected to fail these; the fix is expected to pass them.
// ---------------------------------------------------------------------------

const FILE = "lost-answer";

test.describe.configure({ timeout: 480_000 });

let first: Person;
let second: Person;

test.beforeAll(async () => {
  first = await person(FIRST_ID, "first planner");
  second = await person(SECOND_ID, "second planner");
});

test.afterAll(async () => {
  await closeDatabase();
});

async function open(story: Story, browser: Parameters<typeof openPlanner>[0], who: Person, configId: string, routeSocket = false): Promise<Planner> {
  const planner = await openPlanner(browser, who, configId, { routeSocket });
  story.planners.push(planner);
  return planner;
}

/** Before anything is done: the page has nothing unsaved and holds what the database holds. */
async function ready(story: Story, planners: readonly Planner[], configId: string): Promise<void> {
  const rest = await waitRested(planners, configId, 30_000);
  if (!rest.rested) story.say(`not at rest before the story began: ${rest.state}`);
}

/** The person moves the piece standing at a spot: the first, if two stand there. */
async function moveFrom(story: Story, planner: Planner, from: Spot, to: Spot): Promise<void> {
  const view = await viewOf(planner.page);
  const editor = view?.editor ?? [];
  const piece = pieceAt(editor, from);
  const there = piecesAt(editor, from);
  if (there > 1) story.say(`${String(there)} pieces stood at (${String(from.x)}, ${String(from.z)}) on ${planner.person.label}'s editor; one was moved`);
  if (piece === null) {
    story.say(`no piece stood at (${String(from.x)}, ${String(from.z)}) on ${planner.person.label}'s editor to move`);
    return;
  }
  await movePiece(planner.page, piece.id, to.x, to.z);
}

async function removeFrom(story: Story, planner: Planner, at: Spot): Promise<void> {
  const view = await viewOf(planner.page);
  const editor = view?.editor ?? [];
  const piece = pieceAt(editor, at);
  const there = piecesAt(editor, at);
  if (there > 1) story.say(`${String(there)} pieces stood at (${String(at.x)}, ${String(at.z)}) on ${planner.person.label}'s editor; one was taken away`);
  if (piece === null) {
    story.say(`no piece stood at (${String(at.x)}, ${String(at.z)}) on ${planner.person.label}'s editor to take away`);
    return;
  }
  await removePiece(planner.page, piece.id);
}

test("alone: one table, its answer lost, the planner left to itself, then reloaded", async ({ browser }) => {
  const story = new Story(FILE, "alone, left to itself", "one person alone places a table; the answer is lost; nothing more is done; then a reload");
  await tell(story, async () => {
    const layout = await createLayout(first, [[-7, 3]], "Lost answer, alone, left to itself");
    const a = await open(story, browser, first, layout.id);
    await waitLive(a, 1);
    await ready(story, [a], layout.id);
    const left: Spot[] = [{ x: -7, z: 3 }, { x: 2, z: 1 }];
    a.drop.arm(1);
    await placeTable(a.page, 2, 1);
    await lostAnswer(story, a);
    await phase(story, "left to itself", layout.id, left, await waitRested([a], layout.id, 15_000));
    await reload(a);
    await phase(story, "after a reload", layout.id, left, await waitRested([a], layout.id, 30_000));
  });
});

test("alone: one table, its answer lost, then the next autosave", async ({ browser }) => {
  const story = new Story(FILE, "alone, then the next autosave", "one person alone places a table; the answer is lost; they place another at once, which the next autosave sends; then a reload");
  await tell(story, async () => {
    const layout = await createLayout(first, [[-7, 3]], "Lost answer, alone, next autosave");
    const a = await open(story, browser, first, layout.id);
    await waitLive(a, 1);
    await ready(story, [a], layout.id);
    const left: Spot[] = [{ x: -7, z: 3 }, { x: 2, z: 1 }];
    a.drop.arm(1);
    await placeTable(a.page, 2, 1);
    await lostAnswer(story, a);
    await placeTable(a.page, -3, -1);
    left.push({ x: -3, z: -1 });
    await phase(story, "after the next autosave", layout.id, left, await waitRested([a], layout.id, 30_000));
    await reload(a);
    await phase(story, "after a reload", layout.id, left, await waitRested([a], layout.id, 30_000));
  });
});

test("alone: one table, its answer lost, then a reload at once", async ({ browser }) => {
  const story = new Story(FILE, "alone, then a reload at once", "one person alone places a table; the answer is lost; they reload at once; then they place another");
  await tell(story, async () => {
    const layout = await createLayout(first, [[-7, 3]], "Lost answer, alone, reload");
    const a = await open(story, browser, first, layout.id);
    await waitLive(a, 1);
    await ready(story, [a], layout.id);
    const left: Spot[] = [{ x: -7, z: 3 }, { x: 2, z: 1 }];
    a.drop.arm(1);
    await placeTable(a.page, 2, 1);
    await lostAnswer(story, a);
    await reload(a);
    await phase(story, "after a reload at once", layout.id, left, await waitRested([a], layout.id, 30_000));
    await placeTable(a.page, -3, -1);
    left.push({ x: -3, z: -1 });
    await phase(story, "after the next autosave", layout.id, left, await waitRested([a], layout.id, 30_000));
  });
});

test("alone: three tables, their answer lost, one moved and one taken away since", async ({ browser }) => {
  const story = new Story(FILE, "three tables, one moved and one taken away", "one person alone, a table already there, places three tables in one save; the answer is lost; they move one and take one away; then a reload");
  await tell(story, async () => {
    const layout = await createLayout(first, [[-6, 0]], "Lost answer, three tables");
    const a = await open(story, browser, first, layout.id);
    await waitLive(a, 1);
    await ready(story, [a], layout.id);
    a.drop.arm(1);
    await placeTable(a.page, 0, 0);
    await sleep(150);
    await placeTable(a.page, 2, 2);
    await sleep(150);
    await placeTable(a.page, 4, -2);
    await lostAnswer(story, a);
    await moveFrom(story, a, { x: 2, z: 2 }, { x: 2, z: -3 });
    await sleep(150);
    await removeFrom(story, a, { x: 4, z: -2 });
    const left: Spot[] = [{ x: -6, z: 0 }, { x: 0, z: 0 }, { x: 2, z: -3 }];
    await phase(story, "after the next autosave", layout.id, left, await waitRested([a], layout.id, 30_000));
    await reload(a);
    await phase(story, "after a reload", layout.id, left, await waitRested([a], layout.id, 30_000));
  });
});

test("beside a colleague: a table, its answer lost, while the colleague works on", async ({ browser }) => {
  const story = new Story(FILE, "beside a colleague who works on", "two people in one layout with two tables; the first places a table and its answer is lost; the second moves a table and places another; then the first reloads");
  await tell(story, async () => {
    const layout = await createLayout(first, [[-4, 0], [4, 0]], "Lost answer, beside a colleague");
    const a = await open(story, browser, first, layout.id);
    const b = await open(story, browser, second, layout.id);
    await waitLive(a, 2);
    await waitLive(b, 2);
    await ready(story, [a, b], layout.id);
    a.drop.arm(1);
    await placeTable(a.page, 0, 3);
    await lostAnswer(story, a);
    await moveFrom(story, b, { x: 4, z: 0 }, { x: 5, z: -2 });
    await sleep(600);
    await placeTable(b.page, -6, -3);
    const left: Spot[] = [{ x: -4, z: 0 }, { x: 5, z: -2 }, { x: 0, z: 3 }, { x: -6, z: -3 }];
    await phase(story, "after the colleague works on", layout.id, left, await waitRested([a, b], layout.id, 40_000));
    await reload(a);
    await waitLive(a, 2);
    await phase(story, "after the first reloads", layout.id, left, await waitRested([a, b], layout.id, 30_000));
  });
});

test("the connection dropped with the answer, and back", async ({ browser }) => {
  const story = new Story(FILE, "the connection dropped with the answer, and back", "two people in one layout with a table; the first places a table, the save is stored, and the connection drops with its answer (API requests fail, the room's socket closes and is refused, the browser says offline); eight seconds later it comes back; then the first reloads");
  await tell(story, async () => {
    const layout = await createLayout(first, [[-4, 0]], "Lost answer, connection dropped");
    const a = await open(story, browser, first, layout.id, true);
    const b = await open(story, browser, second, layout.id);
    await waitLive(a, 2);
    await waitLive(b, 2);
    await ready(story, [a, b], layout.id);
    a.drop.arm(1, async () => { await goAway(a); });
    await placeTable(a.page, 2, 2);
    await lostAnswer(story, a);
    const left: Spot[] = [{ x: -4, z: 0 }, { x: 2, z: 2 }];
    await sleep(8_000);
    await phase(story, "while away", layout.id, left, { rested: false, waitedMs: 8_000, state: "the first planner is away by design" }, false);
    await comeBack(a);
    await waitLive(a, 2, 90_000);
    await phase(story, "back", layout.id, left, await waitRested([a, b], layout.id, 40_000));
    await reload(a);
    await waitLive(a, 2);
    await phase(story, "after the first reloads", layout.id, left, await waitRested([a, b], layout.id, 30_000));
  });
});
