import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { FIRST_ID, closeDatabase, createLayout, movePiece, note, openPlanner, person, sleep, storedLayout, viewOf, waitRested, type Person, type Planner } from "./zz-lab-live-stack.js";

// ---------------------------------------------------------------------------
// Audit lab: a table carried by its top past each wall of the Grand Hall, by the mouse, at a low and a high camera,
// in Chromium on the live stack (.audit-lab/stack.sh: a database of its own, the API in test mode, the development
// server). Judged: mid-drag, the table's grabbed point is under the pointer; at the wall, the table stands in the
// room; let go, it stands in the room, its save lands and nothing is refused. Then a table put past the wall as an
// older page would (its store set directly), the save refused: the banner names it, once ended, and Show selects it;
// taken back, it saves. Stills of the table at the wall and of the banner at 1280 x 720 and at a phone's 390 x 844.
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

test.describe.configure({ mode: "serial" });
test.setTimeout(20 * 60_000);

interface Spot { readonly x: number; readonly z: number }
interface Screen { readonly x: number; readonly y: number }

let owner: Person;
test.beforeAll(async () => {
  owner = await person(FIRST_ID, "planner");
  mkdirSync(STILLS, { recursive: true });
});
test.afterAll(async () => { await closeDatabase(); });

/** The camera where a person would stand to watch the table go to the wall, moved there as the planner moves to a view. */
async function setCamera(page: Page, position: readonly [number, number, number], target: readonly [number, number, number]): Promise<number> {
  await page.evaluate(async ({ p, t }) => {
    interface Bookmarks {
      getState(): {
        readonly bookmarks: readonly { readonly id: string; readonly name: string }[];
        addBookmark(name: string, position: readonly [number, number, number], target: readonly [number, number, number]): void;
        requestNavigation(id: string): void;
      };
    }
    const module = (await import("/src/stores/bookmark-store.ts")) as { readonly useBookmarkStore: Bookmarks };
    const store = module.useBookmarkStore;
    const name = `lab view ${String(Date.now())}`;
    store.getState().addBookmark(name, p, t);
    const made = store.getState().bookmarks.find((bookmark) => bookmark.name === name);
    if (made !== undefined) store.getState().requestNavigation(made.id);
  }, { p: position, t: target });
  // The camera comes to rest: three looks in a row a fifth of a second apart, within a millimetre.
  let previous: readonly number[] = [];
  let still = 0;
  for (let look = 0; look < 60 && still < 3; look += 1) {
    await sleep(200);
    const now = await page.evaluate(() => {
      const camera = (Reflect.get(window, "__venPerf") as { camera: { position: { x: number; y: number; z: number } } } | undefined)?.camera;
      return camera === undefined ? [] : [camera.position.x, camera.position.y, camera.position.z];
    });
    still = now.length === 3 && previous.length === 3 && now.every((v, i) => Math.abs(v - (previous[i] ?? NaN)) < 0.001) ? still + 1 : 0;
    previous = now;
  }
  return previous[1] ?? NaN;
}

/** Where a world point at the table top's height shows in the window, and whether the canvas is what is there. */
async function screenOf(page: Page, spot: Spot): Promise<Screen | null> {
  return page.evaluate(({ x, z, top }) => {
    interface Vec { clone(): Vec; set(x: number, y: number, z: number): Vec; project(camera: unknown): Vec; readonly x: number; readonly y: number; readonly z: number }
    const bridge = Reflect.get(window, "__venPerf") as { camera: { position: Vec }; gl: { domElement: HTMLCanvasElement } } | undefined;
    if (bridge === undefined) return null;
    const canvas = bridge.gl.domElement;
    const rect = canvas.getBoundingClientRect();
    const v = bridge.camera.position.clone().set(x, top, z).project(bridge.camera);
    if (v.z < -1 || v.z > 1) return null;
    const point = { x: rect.left + (v.x * 0.5 + 0.5) * rect.width, y: rect.top + (-v.y * 0.5 + 0.5) * rect.height };
    const open = point.x > rect.left + 8 && point.x < rect.right - 8 && point.y > rect.top + 8 && point.y < rect.bottom - 8
      && document.elementFromPoint(point.x, point.y) === canvas;
    return open ? point : null;
  }, { x: spot.x, z: spot.z, top: TOP });
}

/** The pointer's ray at a window point: the eye, and a point further along it. */
interface Ray { readonly eye: readonly [number, number, number]; readonly far: readonly [number, number, number] }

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

/** How the table stands against the room: through the drawn walls by how much, and whether a save keeps its centre. */
function against(spot: Spot): { readonly through: number; readonly saves: boolean } {
  const through = Math.max(0, Math.abs(spot.x) + ROUND_HALF - DRAWN.x, Math.abs(spot.z) + ROUND_HALF - DRAWN.z);
  const saves = Math.abs(spot.x) <= STORED.x + 0.001 && Math.abs(spot.z) <= STORED.z + 0.001;
  return { through, saves };
}

const mm = (metres: number): string => `${(metres * 1000).toFixed(1)} mm`;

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
      // The table starts 3 m in from the wall it is carried to, a little off the middle along it.
      const reach = out.x === 0 ? DRAWN.z : DRAWN.x;
      const start: Spot = out.x === 0 ? { x: 1.5, z: out.z * (reach - 3) } : { x: out.x * (reach - 3), z: 0.8 };
      const layout = await createLayout(owner, [[start.x, start.z]], `${LABEL} ${wall} ${camera}`);
      const planner: Planner = await openPlanner(browser, owner, layout.id);
      const page = planner.page;
      try {
        await page.setViewportSize({ width: 1280, height: 720 });
        await waitRested([planner], layout.id, 60_000);
        const id = (await viewOf(page))?.scene[0]?.id;
        expect(id, "the layout's table is in the page").toBeDefined();
        const table = id ?? "";
        // Behind the table from the wall, a little to one side, looking past the table at the wall.
        const eye: readonly [number, number, number] = [start.x - out.x * back + (out.x === 0 ? 1 : 0), up, start.z - out.z * back + (out.z === 0 ? 1 : 0)];
        const look: readonly [number, number, number] = [start.x + out.x * 2, 0, start.z + out.z * 2];
        const cameraY = await setCamera(page, eye, look);
        const along = { x: out.z === 0 ? 0 : 0.6, z: out.x === 0 ? 0 : 0.6 };
        const press = await screenOf(page, start);
        const middle: Spot = { x: start.x + out.x * 1.5 + along.x * 0.5, z: start.z + out.z * 1.5 + along.z * 0.5 };
        const past: Spot = { x: start.x + out.x * 4.5 + along.x, z: start.z + out.z * 4.5 + along.z };
        const middleAt = await screenOf(page, middle);
        const pastAt = await screenOf(page, past);
        expect([press, middleAt, pastAt].every((point) => point !== null), "the table, the middle of the way and a spot past the wall are in open view").toBe(true);
        if (press === null || middleAt === null || pastAt === null) return;
        const pressRay = await rayAt(page, press);
        const middleRay = await rayAt(page, middleAt);

        await page.mouse.move(press.x, press.y);
        await page.mouse.down();
        await page.mouse.move(middleAt.x, middleAt.y, { steps: 12 });
        await sleep(150);
        const midTable = await tableIn(page, table);
        // The plane the drag held the table on, from how far it went for how far the pointer went.
        const fit = midTable === null || pressRay === null || middleRay === null
          ? { height: NaN, residual: NaN }
          : heldHeight(pressRay, middleRay, { x: midTable.x - start.x, z: midTable.z - start.z });
        await page.mouse.move(pastAt.x, pastAt.y, { steps: 24 });
        await sleep(150);
        const atWall = await tableIn(page, table);
        await page.mouse.up();
        await sleep(300);
        const letGo = await tableIn(page, table);
        if (wall === "west" && camera === "low") await page.screenshot({ path: join(STILLS, `${LABEL}-table-at-the-west-wall-1280x720.png`) });
        const rest = await waitRested([planner], layout.id, 30_000);
        const stored = await storedLayout(layout.id);
        const storedTable = stored.pieces[0] ?? null;
        const refused = [...planner.traffic.refused].map(([what, n]) => `${what} x${String(n)}`).join(", ") || "none";
        const wallAt = atWall === null ? null : against(atWall);
        const letGoAt = letGo === null ? null : against(letGo);
        note("table-in-room.txt", `${LABEL} | ${wall} wall, ${camera} camera ${cameraY.toFixed(2)} m up: mid-drag the table went as the pointer's path at ${Number.isFinite(fit.height) ? `${fit.height.toFixed(3)} m` : "no height"} up (to ${Number.isFinite(fit.residual) ? mm(fit.residual) : "unread"}; its top is ${TOP.toFixed(2)} m); `
          + `at the wall ${atWall === null ? "unread" : `(${atWall.x.toFixed(3)}, ${atWall.z.toFixed(3)}), through it ${mm(wallAt?.through ?? NaN)}`}; `
          + `let go at ${letGo === null ? "unread" : `(${letGo.x.toFixed(3)}, ${letGo.z.toFixed(3)}), through ${mm(letGoAt?.through ?? NaN)}`}; `
          + `stored ${storedTable === null ? "nothing" : `(${storedTable.x.toFixed(3)}, ${storedTable.z.toFixed(3)})`} at revision ${String(stored.revision)}; refused ${refused}; ${rest.rested ? "rested" : `not rested: ${rest.state}`}`);
        // Held where it was pressed: at its top, or the pick box a few centimetres above it; never on the floor.
        expect(fit.height, "mid-drag, the table is held at the height its top was pressed").toBeGreaterThan(0.65);
        expect(fit.height, "mid-drag, the table is held at the height its top was pressed").toBeLessThan(0.85);
        expect(fit.residual, "and its grabbed point stays under the pointer (within 5 mm)").toBeLessThan(0.005);
        expect(wallAt?.through, "in the hand at the wall, the table stands in the room").toBeLessThan(1e-6);
        expect(letGoAt?.through, "let go, the table stands in the room").toBeLessThan(1e-6);
        expect(letGoAt?.saves, "let go, a save keeps it").toBe(true);
        expect(refused, "no save was refused").toBe("none");
        expect(rest.rested, "the page rests with its work saved").toBe(true);
        expect(storedTable === null || letGo === null ? Infinity : Math.hypot(storedTable.x - letGo.x, storedTable.z - letGo.z), "what is stored is where it was let go").toBeLessThan(0.001);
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
  const layout = await createLayout(owner, [], `${LABEL} eye level`);
  const planner = await openPlanner(browser, owner, layout.id);
  const page = planner.page;
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    const start: Spot = { x: -4, z: 0 };
    await page.evaluate(async ({ asset, x, z }) => {
      interface Editor { getState(): { beginHistoryGesture(): symbol | null; endHistoryGesture(token: symbol): void; addObject(asset: string, x: number, y: number, z: number): void } }
      const store = ((await import("/src/stores/editor-store.ts")) as { readonly useEditorStore: Editor }).useEditorStore.getState();
      const token = store.beginHistoryGesture();
      store.addObject(asset, x, 0, z);
      if (token !== null) store.endHistoryGesture(token);
    }, { asset: PROJECTOR_SCREEN, x: start.x, z: start.z });
    await waitRested([planner], layout.id, 60_000);
    const id = (await viewOf(page))?.scene[0]?.id ?? "";
    // A standing person's eye, 4 m in front of the screen, looking level but for a little.
    const cameraY = await setCamera(page, [start.x, 1.65, start.z + 4], [start.x, 1.25, start.z - 2]);
    const aim = await page.evaluate(({ x, z }) => {
      interface Vec { clone(): Vec; set(x: number, y: number, z: number): Vec; project(camera: unknown): Vec; readonly x: number; readonly y: number; readonly z: number }
      const bridge = Reflect.get(window, "__venPerf") as { camera: { position: Vec }; gl: { domElement: HTMLCanvasElement } } | undefined;
      if (bridge === undefined) return null;
      const rect = bridge.gl.domElement.getBoundingClientRect();
      const v = bridge.camera.position.clone().set(x, 1.7, z).project(bridge.camera);
      const point = { x: rect.left + (v.x * 0.5 + 0.5) * rect.width, y: rect.top + (-v.y * 0.5 + 0.5) * rect.height };
      return document.elementFromPoint(point.x, point.y) === bridge.gl.domElement ? point : null;
    }, start);
    expect(aim, "the screen's top is in open view").not.toBeNull();
    if (aim === null) return;
    const eye = await page.evaluate(() => {
      const camera = (Reflect.get(window, "__venPerf") as { camera: { position: { x: number; z: number } } } | undefined)?.camera;
      return camera === undefined ? null : { x: camera.position.x, z: camera.position.z };
    });
    const fromEye = (spot: Spot): number => (eye === null ? NaN : Math.hypot(spot.x - eye.x, spot.z - eye.z));
    await page.mouse.move(aim.x, aim.y);
    await page.mouse.down();
    // 100 px down the window, toward the person.
    await page.mouse.move(aim.x, aim.y + 100, { steps: 10 });
    await sleep(150);
    const carried = await tableIn(page, id);
    await page.mouse.up();
    const rest = await waitRested([planner], layout.id, 30_000);
    const travel = carried === null ? NaN : Math.hypot(carried.x - start.x, carried.z - start.z);
    const nearer = carried === null ? NaN : fromEye(start) - fromEye(carried);
    const refused = [...planner.traffic.refused].map(([what, n]) => `${what} x${String(n)}`).join(", ") || "none";
    await page.screenshot({ path: join(STILLS, `${LABEL}-screen-carried-from-eye-level-1280x720.png`) });
    note("table-in-room.txt", `${LABEL} | a projector screen grabbed at 1.7 m from an eye ${cameraY.toFixed(2)} m up, 4 m away: 100 px down the window carried it ${Number.isFinite(travel) ? `${travel.toFixed(2)} m` : "nowhere"}, `
      + `${Number.isFinite(nearer) ? `${nearer.toFixed(2)} m nearer` : "unread"}; refused ${refused}; ${rest.rested ? "rested" : `not rested: ${rest.state}`}`);
    expect(travel, "the screen moves with the pointer").toBeGreaterThan(0.05);
    expect(nearer, "pointer down brings it nearer").toBeGreaterThan(0.05);
    expect(travel, "calmly: no more than 3 m for 100 px").toBeLessThan(3);
    expect(refused, "no save was refused").toBe("none");
    expect(rest.rested, "the page rests with its work saved").toBe(true);
  } finally {
    await planner.context.close();
  }
});

test("a save refused for a table past the wall names it, ends its sentence once, shows it, and saves once it is back", async ({ browser }) => {
  const layout = await createLayout(owner, [[-2, -1], [3, 1]], `${LABEL} banner`);
  const planner = await openPlanner(browser, owner, layout.id);
  const page = planner.page;
  try {
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitRested([planner], layout.id, 60_000);
    const id = (await viewOf(page))?.scene[0]?.id ?? "";
    // Named as the planner names a table; then set past the west wall as an older page's drag left the run's table.
    await page.evaluate(async (pid) => {
      const module = (await import("/src/stores/placement-store.ts")) as { readonly usePlacementStore: { getState(): { setItemLabel(id: string, label: string): void } } };
      module.usePlacementStore.getState().setItemLabel(pid, "Table 3");
    }, id);
    await waitRested([planner], layout.id, 30_000);
    await movePiece(page, id, -11, 1);
    await expect.poll(async () => (await viewOf(page))?.saveErrorCode ?? null, { timeout: 30_000, message: "the save is refused for the table past the wall" }).toBe("PLACEMENT_OUT_OF_BOUNDS");
    const banner = page.getByRole("status").filter({ hasText: "Couldn't save" });
    await expect(banner).toBeVisible();
    const words = (await banner.textContent()) ?? "";
    await page.screenshot({ path: join(STILLS, `${LABEL}-banner-names-the-table-1280x720.png`) });
    await page.setViewportSize({ width: 390, height: 844 });
    await sleep(800);
    await page.screenshot({ path: join(STILLS, `${LABEL}-banner-names-the-table-390x844.png`) });
    await page.setViewportSize({ width: 1280, height: 720 });
    const show = page.getByRole("button", { name: "Show" });
    const offered = await show.count() > 0;
    if (offered) await show.first().click();
    const selected = await page.evaluate(async () => {
      const module = (await import("/src/stores/selection-store.ts")) as { readonly useSelectionStore: { getState(): { readonly selectedIds: ReadonlySet<string> } } };
      return [...module.useSelectionStore.getState().selectedIds];
    });
    note("table-in-room.txt", `${LABEL} | banner: "${words.replace(/\s+/gu, " ").trim().slice(0, 240)}"; Show ${offered ? `offered, selects ${selected.includes(id) ? "the table" : `${String(selected.length)} other piece(s)`}` : "not offered"}`);
    expect(words, "the banner names the table").toContain("Table 3 stands outside the room's walls");
    expect(words, "each sentence ends once").not.toMatch(/\.\./u);
    expect(offered && selected.includes(id), "Show selects the table").toBe(true);
    // Taken back inside, the next save lands.
    await movePiece(page, id, -2, 1);
    const rest = await waitRested([planner], layout.id, 30_000);
    const stored = await storedLayout(layout.id);
    note("table-in-room.txt", `${LABEL} | taken back: ${rest.rested ? "rested" : `not rested: ${rest.state}`}; stored ${stored.pieces.map((piece) => `(${piece.x.toFixed(3)}, ${piece.z.toFixed(3)})`).join(" ")}`);
    expect(rest.rested, "taken back, the page saves").toBe(true);
    expect(stored.pieces.some((piece) => Math.abs(piece.x + 2) < 0.001 && Math.abs(piece.z - 1) < 0.001), "the table is stored where it was taken back to").toBe(true);
  } finally {
    await planner.context.close();
  }
});
