import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type Page } from "@playwright/test";
import { FIRST_ID, closeDatabase, createLayout, movePiece, note, openPlanner, person, sleep, storedLayout, viewOf, waitRested, type Person, type Planner, type Rest } from "./zz-lab-live-stack.js";

// ---------------------------------------------------------------------------
// Audit lab: a table carried by its top past each wall of the Grand Hall, by the mouse, at a low and a high camera,
// in Chromium on the live stack (.audit-lab/stack.sh: a database of its own, the API in test mode, the development
// server). Judged: mid-drag, the table's grabbed point is under the pointer; at the wall, the table stands in the
// room, against it; let go, it stands in the room, its save lands and nothing is refused. Then a projector screen
// grabbed near its top from eye height. Then a table put past the wall as an older page would (its store set
// directly), the save refused: the banner names it, once ended, and Show selects it; taken back, it saves. Stills of
// the table at the wall and of the banner at 1280 x 720 and at a phone's 390 x 844.
//
// Every case opens a layout and a browser context of its own, and none waits on another: one that fails hides
// nothing. The layout opens at rest (OpenOptions.atRest): its opening show holds the camera until it ends, and drops
// any view asked for meanwhile. What a case is about is asserted softly, so one run says everything that is wrong;
// what it needs first (the table in the page, the camera in its place, an open view) ends the case at once, in
// words of its own.
//
// Uses only what every version has (the stores the page serves, the database), so it runs on master's sources too,
// where it must fail. PROBE_LABEL names the run in the notes and stills.
// ---------------------------------------------------------------------------

const LABEL = process.env["PROBE_LABEL"] ?? "candidate";
const STILLS = join(process.env["LAB_OUT"] ?? "test-results", "stills");
/** The hall's stored outline (its row): the API refuses a centre more than a millimetre past it. */
const STORED = { x: 10.57, z: 5.295 } as const;
/** The hall's walls as the planner draws them: the scan's 21.135 x 10.59 m. */
const DRAWN = { x: 21.135 / 2, z: 10.59 / 2 } as const;
/** The 6 ft round: 1.83 m across; its top 0.74 m up. */
const ROUND_HALF = 1.83 / 2;
const TOP = 0.74;
const WINDOW = { width: 1280, height: 720 } as const;

// One after another in one worker; a case that fails leaves the next ones to run.
test.describe.configure({ mode: "default" });
test.setTimeout(4 * 60_000);

interface Spot { readonly x: number; readonly z: number }
interface Screen { readonly x: number; readonly y: number }
type Point = readonly [number, number, number];
interface Pose { readonly eye: Point; readonly look: Point }

let owner: Person;
test.beforeAll(async () => {
  owner = await person(FIRST_ID, "planner");
  mkdirSync(STILLS, { recursive: true });
});
test.afterAll(async () => { await closeDatabase(); });

/** The planner on a layout, at rest: the arrival's curtain gone, `pieces` in the page, everything saved. */
async function openAtRest(browser: Browser, configId: string, pieces: number): Promise<Planner> {
  const planner = await openPlanner(browser, owner, configId, { viewport: WINDOW, atRest: true });
  await expect(planner.page.getByTestId("planner-threshold"), "the arrival's curtain has gone").toHaveCount(0, { timeout: 60_000 });
  await holds(planner, pieces);
  return planner;
}

/** The page holds so many pieces and has nothing left to save. */
async function holds(planner: Planner, pieces: number): Promise<void> {
  await expect.poll(async () => (await viewOf(planner.page))?.scene.length ?? null, { timeout: 60_000, message: "the layout's pieces are in the page" }).toBe(pieces);
  const rest = await waitRested([planner], planner.configId, 60_000);
  expect(rest.rested, `the page is at rest before the case begins (${rest.state})`).toBe(true);
}

async function firstPiece(page: Page): Promise<string> {
  const id = (await viewOf(page))?.scene[0]?.id;
  if (id === undefined) throw new Error("the layout's pieces are in the page: none was read");
  return id;
}

interface CameraNow { readonly asked: boolean; readonly x: number; readonly y: number; readonly z: number }

/** Where the camera stands, and whether a view is still asked for or under way. */
async function cameraNow(page: Page): Promise<CameraNow | null> {
  return page.evaluate(async () => {
    interface Bookmarks { getState(): { readonly transition: unknown; readonly pendingNavigationId: string | null } }
    const module = (await import("/src/stores/bookmark-store.ts")) as { readonly useBookmarkStore: Bookmarks };
    const state = module.useBookmarkStore.getState();
    const camera = (Reflect.get(window, "__venPerf") as { camera: { position: { x: number; y: number; z: number } } } | undefined)?.camera;
    if (camera === undefined) return null;
    return { asked: state.pendingNavigationId !== null || state.transition !== null, x: camera.position.x, y: camera.position.y, z: camera.position.z };
  });
}

/**
 * The camera where a person would stand, moved there as the planner moves to a view. Waits until it is there, at
 * rest, twice in a row; a view the planner dropped is asked for again. Returns the camera's height.
 */
async function setCamera(page: Page, pose: Pose): Promise<number> {
  const until = Date.now() + 60_000;
  let now: CameraNow | null = null;
  while (Date.now() < until) {
    await page.evaluate(async ({ p, t }) => {
      interface Bookmarks {
        getState(): {
          readonly bookmarks: readonly { readonly id: string; readonly name: string }[];
          addBookmark(name: string, position: Point, target: Point): void;
          requestNavigation(id: string): void;
        };
      }
      const module = (await import("/src/stores/bookmark-store.ts")) as { readonly useBookmarkStore: Bookmarks };
      const store = module.useBookmarkStore;
      const name = `lab view ${String(performance.now())}`;
      store.getState().addBookmark(name, p, t);
      const made = store.getState().bookmarks.find((bookmark) => bookmark.name === name);
      if (made !== undefined) store.getState().requestNavigation(made.id);
    }, { p: pose.eye, t: pose.look });
    let there = 0;
    let dropped = 0;
    while (Date.now() < until && there < 2 && dropped < 3) {
      await sleep(100);
      const before = now;
      now = await cameraNow(page);
      if (now === null || now.asked) { there = 0; dropped = 0; continue; }
      const inPlace = Math.hypot(now.x - pose.eye[0], now.y - pose.eye[1], now.z - pose.eye[2]) < 0.05;
      const still = before !== null && Math.hypot(now.x - before.x, now.y - before.y, now.z - before.z) < 0.001;
      if (inPlace) { there = still ? there + 1 : 0; dropped = 0; }
      else { there = 0; dropped += 1; }
    }
    if (there >= 2 && now !== null) return now.y;
  }
  throw new Error(`the camera reached its place: asked for (${pose.eye.join(", ")}), it stands at ${now === null ? "no place read" : `(${now.x.toFixed(2)}, ${now.y.toFixed(2)}, ${now.z.toFixed(2)})`} after 60 s`);
}

interface Shown extends Screen {
  /** The canvas is what is there: on the screen, with nothing over it. */
  readonly open: boolean;
  /** What is there instead, in words. */
  readonly over: string;
}

/** Where world points show in the window, from the camera as it stands, or as it would stand in `pose`. */
async function shown(page: Page, points: readonly Point[], pose: Pose | null): Promise<readonly Shown[]> {
  return page.evaluate(({ at, from }) => {
    interface Vec { clone(): Vec; set(x: number, y: number, z: number): Vec; project(camera: unknown): Vec; readonly x: number; readonly y: number; readonly z: number }
    interface Lens { clone(): Lens; readonly position: Vec; lookAt(x: number, y: number, z: number): void; updateMatrixWorld(force: boolean): void }
    const bridge = Reflect.get(window, "__venPerf") as { camera: Lens; gl: { domElement: HTMLCanvasElement } } | undefined;
    if (bridge === undefined) return at.map(() => ({ x: 0, y: 0, open: false, over: "no scene to read" }));
    const canvas = bridge.gl.domElement;
    const rect = canvas.getBoundingClientRect();
    let camera = bridge.camera;
    if (from !== null) {
      camera = bridge.camera.clone();
      camera.position.set(from.eye[0], from.eye[1], from.eye[2]);
      camera.lookAt(from.look[0], from.look[1], from.look[2]);
      camera.updateMatrixWorld(true);
    }
    return at.map(([x, y, z]) => {
      const v = camera.position.clone().set(x, y, z).project(camera);
      const point = { x: rect.left + (v.x * 0.5 + 0.5) * rect.width, y: rect.top + (-v.y * 0.5 + 0.5) * rect.height };
      if (v.z < -1 || v.z > 1) return { ...point, open: false, over: "behind the camera" };
      if (point.x < rect.left + 8 || point.x > rect.right - 8 || point.y < rect.top + 8 || point.y > rect.bottom - 8) return { ...point, open: false, over: "off the screen" };
      const top = document.elementFromPoint(point.x, point.y);
      if (top === canvas) return { ...point, open: true, over: "" };
      const named = top?.closest("[data-testid]")?.getAttribute("data-testid") ?? null;
      return { ...point, open: false, over: top === null ? "nothing" : `${top.tagName.toLowerCase()}${named === null ? "" : ` in ${named}`}` };
    });
  }, { at: points, from: pose });
}

interface Carry { readonly cameraY: number; readonly press: Screen; readonly middle: Screen; readonly past: Screen; readonly view: string }

/**
 * A clear view of a carry past the wall: the table's top, the middle of the way and a spot 1.5 m past the wall, each
 * on the open canvas. The places a person would stand (behind the table from the wall, to one side or the other,
 * or straight behind it) and the ways along the wall are tried in turn: first reckoned from where each would show
 * them, then stood in and looked again. Only where none is clear does the case end, saying what covers each.
 */
async function clearView(page: Page, start: Spot, out: Spot, up: number, back: number): Promise<Carry> {
  const met: string[] = [];
  for (const side of [1, -1, 2, 0]) {
    const pose: Pose = {
      eye: [start.x - out.x * back + (out.x === 0 ? side : 0), up, start.z - out.z * back + (out.z === 0 ? side : 0)],
      look: [start.x + out.x * 2, 0, start.z + out.z * 2],
    };
    for (const sideways of [0.6, -0.6, 0]) {
      const along: Spot = { x: out.x === 0 ? sideways : 0, z: out.z === 0 ? sideways : 0 };
      const points: readonly Point[] = [
        [start.x, TOP, start.z],
        [start.x + out.x * 1.5 + along.x * 0.5, TOP, start.z + out.z * 1.5 + along.z * 0.5],
        [start.x + out.x * 4.5 + along.x, TOP, start.z + out.z * 4.5 + along.z],
      ];
      const view = `${String(side)} m to the side, ${String(sideways)} m along`;
      const covered = (seen: readonly Shown[]): string => seen.map((one, index) => (one.open ? null : `${["the table", "the middle of the way", "the spot past the wall"][index] ?? ""}: ${one.over}`))
        .filter((line) => line !== null).join(", ");
      const reckoned = await shown(page, points, pose);
      if (!reckoned.every((one) => one.open)) { met.push(`${view}: ${covered(reckoned)}`); continue; }
      const cameraY = await setCamera(page, pose);
      const seen = await shown(page, points, null);
      const [press, middle, past] = seen;
      if (press === undefined || middle === undefined || past === undefined || !seen.every((one) => one.open)) { met.push(`${view}, stood in: ${covered(seen)}`); continue; }
      return { cameraY, press, middle, past, view };
    }
  }
  throw new Error(`a clear view of the table, the middle of the way and a spot past the wall: none of those tried (${met.join("; ")})`);
}

/** The pointer's ray at a window point: the eye, and a point further along it. */
interface Ray { readonly eye: Point; readonly far: Point }

async function rayAt(page: Page, at: Screen): Promise<Ray | null> {
  return page.evaluate(({ sx, sy }) => {
    interface Vec { clone(): Vec; set(x: number, y: number, z: number): Vec; unproject(camera: unknown): Vec; readonly x: number; readonly y: number; readonly z: number }
    const bridge = Reflect.get(window, "__venPerf") as { camera: { position: Vec }; gl: { domElement: HTMLCanvasElement } } | undefined;
    if (bridge === undefined) return null;
    const rect = bridge.gl.domElement.getBoundingClientRect();
    const ndcX = ((sx - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((sy - rect.top) / rect.height) * 2 + 1;
    const eye = bridge.camera.position;
    const far = eye.clone().set(ndcX, ndcY, 0.5).unproject(bridge.camera);
    return { eye: [eye.x, eye.y, eye.z] as const, far: [far.x, far.y, far.z] as const };
  }, { sx: at.x, sy: at.y });
}

/** Where a ray meets the level plane `height` metres up. */
function onPlane(ray: Ray, height: number): Spot | null {
  const t = (height - ray.eye[1]) / (ray.far[1] - ray.eye[1]);
  if (!Number.isFinite(t) || t <= 0) return null;
  return { x: ray.eye[0] + (ray.far[0] - ray.eye[0]) * t, z: ray.eye[2] + (ray.far[2] - ray.eye[2]) * t };
}

/**
 * The height of the level plane the drag held the table on, read from how far it went: the table moved by `moved`
 * while the pointer went from `from` to `to`, and on the plane h metres up the pointer's rays meet h-plane points
 * that far apart. The height that fits best, from the floor to 1.5 m, and how far off it still is. A drag measured
 * on the floor fits 0; one holding the table where its top was pressed fits about the top's height.
 */
function heldHeight(from: Ray, to: Ray, moved: Spot): { readonly height: number; readonly residual: number } {
  let best = { height: NaN, residual: Infinity };
  for (let step = 0; step <= 1500; step += 1) {
    const height = step / 1000;
    const a = onPlane(from, height);
    const b = onPlane(to, height);
    if (a === null || b === null) continue;
    const residual = Math.hypot(b.x - a.x - moved.x, b.z - a.z - moved.z);
    if (residual < best.residual) best = { height, residual };
  }
  return best;
}

async function tableIn(page: Page, id: string): Promise<Spot | null> {
  const view = await viewOf(page);
  const piece = view?.scene.find((one) => one.id === id) ?? null;
  return piece === null ? null : { x: piece.x, z: piece.z };
}

/** Where the piece stands once two reads in a row agree: the page has answered every move of the pointer. At most 10 s. */
async function tableSettled(page: Page, id: string): Promise<Spot | null> {
  const until = Date.now() + 10_000;
  let before = await tableIn(page, id);
  while (Date.now() < until) {
    await sleep(100);
    const now = await tableIn(page, id);
    if (before !== null && now !== null && now.x === before.x && now.z === before.z) return now;
    before = now;
  }
  return before;
}

/** At rest with the work saved, or a save refused (which never rests): whichever comes first, within the limit. */
async function restedOrRefused(planner: Planner, limitMs: number): Promise<Rest> {
  const until = Date.now() + limitMs;
  for (;;) {
    const rest = await waitRested([planner], planner.configId, Math.min(6_000, Math.max(0, until - Date.now())));
    if (rest.rested || planner.traffic.refused.size > 0 || Date.now() >= until) return rest;
  }
}

function refusedBy(planner: Planner): string {
  return [...planner.traffic.refused].map(([what, n]) => `${what} x${String(n)}`).join(", ") || "none";
}

/** How the table stands against the room: through the drawn walls by how much, and whether a save keeps its centre. */
function against(spot: Spot): { readonly through: number; readonly saves: boolean } {
  const through = Math.max(0, Math.abs(spot.x) + ROUND_HALF - DRAWN.x, Math.abs(spot.z) + ROUND_HALF - DRAWN.z);
  const saves = Math.abs(spot.x) <= STORED.x + 0.001 && Math.abs(spot.z) <= STORED.z + 0.001;
  return { through, saves };
}

const mm = (metres: number): string => `${(metres * 1000).toFixed(1)} mm`;
const since = (began: number): string => `${((Date.now() - began) / 1000).toFixed(0)} s`;

const WALLS = [
  { wall: "west", out: { x: -1, z: 0 } },
  { wall: "east", out: { x: 1, z: 0 } },
  { wall: "north", out: { x: 0, z: -1 } },
  { wall: "south", out: { x: 0, z: 1 } },
] as const;
const CAMERAS = [
  { camera: "low", up: 1.7, back: 3.5 },
  { camera: "high", up: 9, back: 6 },
] as const;

for (const { wall, out } of WALLS) {
  for (const { camera, up, back } of CAMERAS) {
    test(`a table carried by its top past the ${wall} wall at a ${camera} camera stops in the room, and saves`, async ({ browser }) => {
      const began = Date.now();
      // The table starts 3 m in from the wall it is carried to, a little off the middle along it.
      const reach = out.x === 0 ? DRAWN.z : DRAWN.x;
      const start: Spot = out.x === 0 ? { x: 1.5, z: out.z * (reach - 3) } : { x: out.x * (reach - 3), z: 0.8 };
      const layout = await createLayout(owner, [[start.x, start.z]], `${LABEL} ${wall} ${camera}`);
      const planner = await openAtRest(browser, layout.id, 1);
      const page = planner.page;
      try {
        const table = await firstPiece(page);
        const { cameraY, press, middle, past, view } = await clearView(page, start, out, up, back);
        const pressRay = await rayAt(page, press);
        const middleRay = await rayAt(page, middle);

        await page.mouse.move(press.x, press.y);
        await page.mouse.down();
        await page.mouse.move(middle.x, middle.y, { steps: 4 });
        const midTable = await tableSettled(page, table);
        // The plane the drag held the table on, from how far it went for how far the pointer went.
        const went = midTable === null ? NaN : Math.hypot(midTable.x - start.x, midTable.z - start.z);
        const fit = midTable === null || pressRay === null || middleRay === null
          ? { height: NaN, residual: NaN }
          : heldHeight(pressRay, middleRay, { x: midTable.x - start.x, z: midTable.z - start.z });
        await page.mouse.move(past.x, past.y, { steps: 8 });
        const atWall = await tableSettled(page, table);
        await page.mouse.up();
        const letGo = await tableSettled(page, table);
        if (wall === "west" && camera === "low") await page.screenshot({ path: join(STILLS, `${LABEL}-table-at-the-west-wall-1280x720.png`) });
        const rest = await restedOrRefused(planner, 30_000);
        const stored = await storedLayout(layout.id);
        const storedTable = stored.pieces[0] ?? null;
        const refused = refusedBy(planner);
        const wallAt = atWall === null ? null : against(atWall);
        const letGoAt = letGo === null ? null : against(letGo);
        // How far short of the wall it was carried to the table's edge stands; less than nothing where it is through it.
        const short = atWall === null ? NaN : reach - ROUND_HALF - (atWall.x * out.x + atWall.z * out.z);
        note("table-in-room.txt", `${LABEL} | ${wall} wall, ${camera} camera ${cameraY.toFixed(2)} m up (${view}): mid-drag the table went ${Number.isFinite(went) ? `${went.toFixed(2)} m` : "unread"}, as the pointer's path at ${Number.isFinite(fit.height) ? `${fit.height.toFixed(3)} m` : "no height"} up (to ${Number.isFinite(fit.residual) ? mm(fit.residual) : "unread"}; its top is ${TOP.toFixed(2)} m); `
          + `at the wall ${atWall === null ? "unread" : `(${atWall.x.toFixed(3)}, ${atWall.z.toFixed(3)}), through it ${mm(wallAt?.through ?? NaN)}`}; `
          + `let go at ${letGo === null ? "unread" : `(${letGo.x.toFixed(3)}, ${letGo.z.toFixed(3)}), through ${mm(letGoAt?.through ?? NaN)}`}; `
          + `stored ${storedTable === null ? "nothing" : `(${storedTable.x.toFixed(3)}, ${storedTable.z.toFixed(3)})`} at revision ${String(stored.revision)}; refused ${refused}; ${rest.rested ? "rested" : `not rested: ${rest.state}`}; ${since(began)}`);
        // The press took hold of the table: without this nothing below says anything of a carry.
        expect(went, "the table is carried: it moved with the pointer").toBeGreaterThan(0.5);
        // Held where it was pressed: at its top, or the pick box a few centimetres above it; never on the floor.
        expect.soft(fit.height, "mid-drag, the table is held at the height its top was pressed").toBeGreaterThan(0.65);
        expect.soft(fit.height, "mid-drag, the table is held no higher than its top was pressed").toBeLessThan(0.85);
        expect.soft(fit.residual, "and its grabbed point stays under the pointer (within 5 mm)").toBeLessThan(0.005);
        expect.soft(wallAt?.through, "in the hand at the wall, the table stands in the room").toBeLessThan(1e-6);
        expect.soft(short, "in the hand at the wall, the table stands against it").toBeLessThan(0.01);
        expect.soft(letGoAt?.through, "let go, the table stands in the room").toBeLessThan(1e-6);
        expect.soft(letGoAt?.saves, "let go, a save keeps it").toBe(true);
        expect.soft(refused, "no save was refused").toBe("none");
        expect.soft(rest.rested, "the page rests with its work saved").toBe(true);
        expect.soft(storedTable === null || letGo === null ? Infinity : Math.hypot(storedTable.x - letGo.x, storedTable.z - letGo.z), "what is stored is where it was let go").toBeLessThan(0.001);
        if (wall === "north" && camera === "high") {
          await page.setViewportSize({ width: 390, height: 844 });
          await sleep(800);
          await page.screenshot({ path: join(STILLS, `${LABEL}-table-at-the-north-wall-390x844.png`) });
        }
      } finally {
        await planner.context.close();
      }
    });
  }
}

/** The catalogue's projector screen: 2.5 m wide, 1.8 m high, the tallest piece a mouse meets in a level view. */
const PROJECTOR_SCREEN = "26e25cd4-ae3e-537d-9ac0-66021f925cdd";

test("a screen grabbed near its top from eye height is carried calmly, the way the pointer goes, and saves", async ({ browser }) => {
  const began = Date.now();
  const layout = await createLayout(owner, [], `${LABEL} eye level`);
  const planner = await openAtRest(browser, layout.id, 0);
  const page = planner.page;
  try {
    const start: Spot = { x: -4, z: 0 };
    await page.evaluate(async ({ asset, x, z }) => {
      interface Editor { getState(): { beginHistoryGesture(): symbol | null; endHistoryGesture(token: symbol): void; addObject(asset: string, x: number, y: number, z: number): void } }
      const store = ((await import("/src/stores/editor-store.ts")) as { readonly useEditorStore: Editor }).useEditorStore.getState();
      const token = store.beginHistoryGesture();
      store.addObject(asset, x, 0, z);
      if (token !== null) store.endHistoryGesture(token);
    }, { asset: PROJECTOR_SCREEN, x: start.x, z: start.z });
    await holds(planner, 1);
    const id = await firstPiece(page);
    // A standing person's eye, 4 m in front of the screen, looking level but for a little.
    const eye: Point = [start.x, 1.65, start.z + 4];
    const cameraY = await setCamera(page, { eye, look: [start.x, 1.25, start.z - 2] });
    const [aim] = await shown(page, [[start.x, 1.7, start.z]], null);
    if (aim === undefined || !aim.open) throw new Error(`a clear view of the screen's top: it is covered (${aim?.over ?? "unread"})`);
    const fromEye = (spot: Spot): number => Math.hypot(spot.x - eye[0], spot.z - eye[2]);
    await page.mouse.move(aim.x, aim.y);
    await page.mouse.down();
    // 100 px down the window, toward the person.
    await page.mouse.move(aim.x, aim.y + 100, { steps: 5 });
    const carried = await tableSettled(page, id);
    await page.mouse.up();
    const rest = await restedOrRefused(planner, 30_000);
    const travel = carried === null ? NaN : Math.hypot(carried.x - start.x, carried.z - start.z);
    const nearer = carried === null ? NaN : fromEye(start) - fromEye(carried);
    const refused = refusedBy(planner);
    await page.screenshot({ path: join(STILLS, `${LABEL}-screen-carried-from-eye-level-1280x720.png`) });
    note("table-in-room.txt", `${LABEL} | a projector screen grabbed at 1.7 m from an eye ${cameraY.toFixed(2)} m up, 4 m away: 100 px down the window carried it ${Number.isFinite(travel) ? `${travel.toFixed(2)} m` : "nowhere"}, `
      + `${Number.isFinite(nearer) ? `${nearer.toFixed(2)} m nearer` : "unread"}; refused ${refused}; ${rest.rested ? "rested" : `not rested: ${rest.state}`}; ${since(began)}`);
    expect.soft(travel, "the screen moves with the pointer").toBeGreaterThan(0.05);
    expect.soft(nearer, "pointer down brings the screen nearer").toBeGreaterThan(0.05);
    expect.soft(travel, "the screen is carried calmly: no more than 3 m for 100 px").toBeLessThan(3);
    expect.soft(refused, "no save was refused").toBe("none");
    expect.soft(rest.rested, "the page rests with its work saved").toBe(true);
  } finally {
    await planner.context.close();
  }
});

test("a save refused for a table past the wall names it, ends its sentence once, shows it, and saves once it is back", async ({ browser }) => {
  const began = Date.now();
  const layout = await createLayout(owner, [[-2, -1], [3, 1]], `${LABEL} banner`);
  const planner = await openAtRest(browser, layout.id, 2);
  const page = planner.page;
  try {
    const id = await firstPiece(page);
    // Named as the planner names a table; then set past the west wall as an older page's drag left the run's table.
    await page.evaluate(async (pid) => {
      const module = (await import("/src/stores/placement-store.ts")) as { readonly usePlacementStore: { getState(): { setItemLabel(id: string, label: string): void } } };
      module.usePlacementStore.getState().setItemLabel(pid, "Table 3");
    }, id);
    await waitRested([planner], layout.id, 30_000);
    await movePiece(page, id, -11, 1);
    await expect.poll(async () => (await viewOf(page))?.saveErrorCode ?? null, { timeout: 30_000, message: "the save is refused for the table past the wall" }).toBe("PLACEMENT_OUT_OF_BOUNDS");
    const banner = page.getByRole("status").filter({ hasText: "Couldn't save" });
    await expect(banner, "the banner of the refused save is there").toBeVisible({ timeout: 20_000 });
    const words = (await banner.textContent()) ?? "";
    await page.screenshot({ path: join(STILLS, `${LABEL}-banner-names-the-table-1280x720.png`) });
    await page.setViewportSize({ width: 390, height: 844 });
    await sleep(800);
    await page.screenshot({ path: join(STILLS, `${LABEL}-banner-names-the-table-390x844.png`) });
    await page.setViewportSize(WINDOW);
    const show = banner.getByRole("button", { name: "Show", exact: true });
    const offered = await show.count() > 0;
    if (offered) await show.first().click({ timeout: 20_000 });
    const selected = await page.evaluate(async () => {
      const module = (await import("/src/stores/selection-store.ts")) as { readonly useSelectionStore: { getState(): { readonly selectedIds: ReadonlySet<string> } } };
      return [...module.useSelectionStore.getState().selectedIds];
    });
    note("table-in-room.txt", `${LABEL} | banner: "${words.replace(/\s+/gu, " ").trim().slice(0, 240)}"; Show ${offered ? `offered, selects ${selected.includes(id) ? "the table" : `${String(selected.length)} other piece(s)`}` : "not offered"}`);
    expect.soft(words, "the banner names the table").toContain("Table 3 stands outside the room's walls");
    expect.soft(words, "each sentence ends once").not.toMatch(/\.\./u);
    expect.soft(offered && selected.includes(id), "Show selects the table").toBe(true);
    // Taken back inside, the next save lands.
    await movePiece(page, id, -2, 1);
    const rest = await waitRested([planner], layout.id, 30_000);
    const stored = await storedLayout(layout.id);
    note("table-in-room.txt", `${LABEL} | taken back: ${rest.rested ? "rested" : `not rested: ${rest.state}`}; stored ${stored.pieces.map((piece) => `(${piece.x.toFixed(3)}, ${piece.z.toFixed(3)})`).join(" ")}; ${since(began)}`);
    expect.soft(rest.rested, "taken back, the page saves").toBe(true);
    expect.soft(stored.pieces.some((piece) => Math.abs(piece.x + 2) < 0.001 && Math.abs(piece.z - 1) < 0.001), "the table is stored where it was taken back to").toBe(true);
  } finally {
    await planner.context.close();
  }
});
