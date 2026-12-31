import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import type { Camera, Mesh, Scene, WebGLRenderer } from "three";
import { TRADES_HALL_ROOMS } from "@omnitwin/types";
import type { BatchObjectInput } from "../src/api/configurations.js";
import { E2E_SPLAT_REFUSAL_KEY } from "../src/lib/splat-access.js";
import { keepTheNextUndo } from "./support/placement-notice.js";
import { waitForCurtainGone } from "./support/plan-bootstrap.js";
import { expectPlanPictureSent, takePlanPictures } from "./support/plan-picture.js";

declare global {
  interface Window {
    __venPerf?: { gl: WebGLRenderer | import("three/webgpu").WebGPURenderer; scene: Scene; camera: Camera };
    /** Whether the planner's arrival, its lit still and its film have been in the page at all since it loaded. */
    __arrivalSeen?: { arrival: boolean; still: boolean; film: boolean };
  }
}

const API = "http://localhost:3001";
const CONFIG_ID = "e2e-mobile-config";
const VENUE_ID = "e2e-mobile-venue";
const SPACE_ID = "e2e-mobile-space";
const TABLE_ASSET_ID = "a1ef4d89-7786-5878-bee1-87b3fac28200";

const TRUTH_MODE_SUMMARY_FIXTURE = {
  targetType: "configuration",
  targetId: CONFIG_ID,
  source: "Planning context - not a measured source of record",
  confidence: "unknown",
  assumption: "Human review required before reliance",
  evidenceStatus: "not_checked",
  reviewGate: "Human review required",
  staleState: "unknown",
  safeWording: ["Planning evidence - human review required before operational reliance."],
  humanReviewRequired: true,
  counts: {
    evidenceItems: 0,
    checkResults: 0,
    assumptions: 0,
    reviewGates: 0,
    staleEvents: 0,
  },
} as const;

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** A control's box on the page, by its edges. */
interface ScreenBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

interface ViewportCase {
  readonly name: string;
  readonly width: number;
  readonly height: number;
}

const PHONE_VIEWPORTS: readonly ViewportCase[] = [
  { name: "phone 320", width: 320, height: 568 },
  { name: "phone 375", width: 375, height: 812 },
  { name: "phone 390", width: 390, height: 844 },
  { name: "phone 430", width: 430, height: 932 },
];

const TABLET_VIEWPORTS: readonly ViewportCase[] = [
  { name: "tablet portrait", width: 768, height: 1024 },
  { name: "tablet landscape", width: 1024, height: 768 },
];

const MOCK_OBJECT = {
  id: "e2e-mobile-obj-001",
  configurationId: CONFIG_ID,
  assetDefinitionId: TABLE_ASSET_ID,
  positionX: "0",
  positionY: "0",
  positionZ: "0",
  rotationX: "0",
  rotationY: "0",
  rotationZ: "0",
  scale: "1",
  sortOrder: 0,
  metadata: null,
};

const MOCK_CONFIG = {
  id: CONFIG_ID,
  spaceId: SPACE_ID,
  venueId: VENUE_ID,
  userId: null,
  name: "Mobile Layout",
  isPublicPreview: true,
  revision: 1,
  objects: [MOCK_OBJECT],
};

// The Grand Hall as production stores it: the registry's recorded row, centred on the origin, so the layout's table
// at (0, 0) stands in the middle of the hall (T-773 R3 draws any other row named "Grand Hall" as stored).
const MOCK_SPACE = {
  id: SPACE_ID,
  venueId: VENUE_ID,
  name: "Grand Hall",
  slug: "grand-hall",
  widthM: "21.14",
  lengthM: "10.59",
  heightM: "7",
  floorPlanOutline: TRADES_HALL_ROOMS[0].floorPlanOutline,
};

/** A stored piece, as the stand-in API answers with it. */
type StoredObject = Omit<typeof MOCK_OBJECT, "metadata"> & { readonly metadata: Readonly<Record<string, string>> | null };
/** A stored room. */
type StoredSpace = Omit<typeof MOCK_SPACE, "floorPlanOutline"> & { readonly floorPlanOutline: readonly { readonly x: number; readonly y: number }[] };
/** What a case puts in place of the layout's one table, or of the Grand Hall. */
interface StandIn {
  readonly objects?: readonly StoredObject[];
  readonly space?: StoredSpace;
}

function expectWithinViewport(box: Box | null, viewport: ViewportCase): void {
  expect(box).not.toBeNull();
  if (box === null) return;
  expect(box.x).toBeGreaterThanOrEqual(-1);
  expect(box.y).toBeGreaterThanOrEqual(-1);
  expect(box.x + box.width).toBeLessThanOrEqual(viewport.width + 1);
  expect(box.y + box.height).toBeLessThanOrEqual(viewport.height + 1);
}

/** Presses Tab until `target` has focus, the way a keyboard user reaches it. */
async function tabTo(page: Page, target: Locator, maxPresses = 80): Promise<void> {
  for (let press = 0; press < maxPresses; press += 1) {
    if (await target.evaluate((element) => element === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expect(target).toBeFocused();
}

/**
 * One tool's card shows, placed on the side its toolbar's layout opens toward, wholly on
 * screen, covering none of the toolbar's tools, and it stays.
 */
async function expectCardBesideToolbar(card: Locator, toolbar: Locator, side: "left" | "right"): Promise<void> {
  // Tab ran through other tools on its way; their cards are gone, not stacked with this
  // one (that they go at once is the unit test's: "shows one card at a time").
  await expect(card).toHaveCount(1);
  // Placed (an unplaced card waits with visibility: hidden), on its layout's side: the More
  // panel's `--tool-cards: left` (ReferenceViewer.css), over the room, not the dock.
  await expect(card).toBeVisible();
  await expect(card).toHaveAttribute("data-side", side);
  await expect(card).toBeInViewport({ ratio: 1 });
  const cardBox = await card.boundingBox();
  const barBox = await toolbar.boundingBox();
  expect(cardBox).not.toBeNull();
  expect(barBox).not.toBeNull();
  if (cardBox === null || barBox === null) return;
  const clear = cardBox.x >= barBox.x + barBox.width || cardBox.x + cardBox.width <= barBox.x;
  expect(clear, `card ${JSON.stringify(cardBox)} overlaps toolbar ${JSON.stringify(barBox)}`).toBe(true);
  // And it stays: past a card's 250 ms exit it is still there, still shown.
  await card.page().waitForTimeout(400);
  await expect(card).toHaveCount(1);
  await expect(card).toBeVisible();
}

/**
 * A button's description in Chromium's own accessibility tree, the one a screen reader is
 * given. Searched within one test id's element: the tool pill has a Rotate button too.
 */
async function chromiumDescription(page: Page, withinTestId: string, name: string): Promise<string | null> {
  const cdp = await page.context().newCDPSession(page);
  try {
    const { root } = await cdp.send("DOM.getDocument", { depth: 0 });
    const { nodeId } = await cdp.send("DOM.querySelector", { nodeId: root.nodeId, selector: `[data-testid="${withinTestId}"]` });
    const { nodes } = await cdp.send("Accessibility.queryAXTree", { nodeId, accessibleName: name, role: "button" });
    const exposed = nodes.filter((node) => !node.ignored);
    expect(exposed, `exposed buttons named ${name}`).toHaveLength(1);
    const value: unknown = exposed[0]?.description?.value;
    return typeof value === "string" ? value : null;
  } finally {
    await cdp.detach();
  }
}

function expectOutsideSceneCenter(box: Box | null, viewport: ViewportCase): void {
  expect(box).not.toBeNull();
  if (box === null) return;
  const center = {
    x: viewport.width * 0.26,
    y: viewport.height * 0.18,
    width: viewport.width * 0.48,
    height: viewport.height * 0.58,
  };
  const overlaps =
    box.x < center.x + center.width
    && box.x + box.width > center.x
    && box.y < center.y + center.height
    && box.y + box.height > center.y;
  expect(overlaps).toBe(false);
}

async function mockPlannerApis(page: Page, onSave?: (objects: readonly BatchObjectInput[]) => void, standIn: StandIn = {}): Promise<void> {
  const space: StoredSpace = standIn.space ?? MOCK_SPACE;
  const config = { ...MOCK_CONFIG, objects: standIn.objects ?? MOCK_CONFIG.objects };
  await page.route(`${API}/venues/${VENUE_ID}`, (route) => {
    void route.fulfill({ json: { data: {
      id: VENUE_ID, name: "Trades Hall", slug: "trades-hall",
      address: "85 Glassford Street", logoUrl: null, brandColour: null,
      spaces: [space],
    } } });
  });
  await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => {
    void route.fulfill({ json: { data: config } });
  });
  await page.route(`${API}/venues/${VENUE_ID}/spaces/${SPACE_ID}`, (route) => {
    void route.fulfill({ json: { data: space } });
  });
  await page.route(`${API}/public/configurations/${CONFIG_ID}/objects/batch`, (route) => {
    const body = route.request().postDataJSON() as { readonly objects: readonly BatchObjectInput[] };
    onSave?.(body.objects);
    const objects = body.objects.map((object, index) => ({
      ...object, id: object.id ?? `e2e-saved-${String(index)}`, configurationId: CONFIG_ID,
      positionX: String(object.positionX), positionY: String(object.positionY), positionZ: String(object.positionZ),
      rotationX: String(object.rotationX), rotationY: String(object.rotationY), rotationZ: String(object.rotationZ),
      scale: String(object.scale), metadata: object.metadata ?? null,
    }));
    void route.fulfill({ json: { data: { objects, revision: 2 } } });
  });
  await takePlanPictures(page, `${API}/public/configurations/${CONFIG_ID}/thumbnail`, config);
  await page.route(`${API}/assets/runtime-packages/latest*`, (route) => {
    void route.fulfill({ json: { data: null } });
  });
  await page.route(`${API}/truth-mode/summary*`, (route) => {
    void route.fulfill({ json: { data: TRUTH_MODE_SUMMARY_FIXTURE } });
  });
}

async function openPlanner(page: Page, viewport: ViewportCase): Promise<readonly string[]> {
  const consoleErrors: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") consoleErrors.push(message.text());
  });
  page.on("pageerror", (error) => { consoleErrors.push(error.message); });
  await page.setViewportSize({ width: viewport.width, height: viewport.height });
  await mockPlannerApis(page);
  await page.goto(`/plan/${CONFIG_ID}`);
  await page.waitForSelector("canvas", { timeout: 15_000 });
  return consoleErrors;
}

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const hasOverflow = await page.evaluate(() => (
    document.documentElement.scrollWidth > window.innerWidth + 1
  ));
  expect(hasOverflow).toBe(false);
}

// These cases open a furnished Grand Hall layout to test the shell at rest. The Grand Assembly plays a layout the
// first time it opens on a device, with the chrome stepped back (grand-assembly.spec.ts); it is turned off on this
// one (flag.ts).
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => { window.localStorage.setItem("venviewer.assembly", "off"); });
});

test.describe("3D planner mobile shell", () => {
  for (const viewport of PHONE_VIEWPORTS) {
    test(`${viewport.name} uses touch-native chrome without clipped controls`, async ({ page }, testInfo) => {
      const consoleErrors = await openPlanner(page, viewport);

      await expectNoHorizontalOverflow(page);
      await expect(page.getByTestId("planner-3d-shell")).toBeVisible();

      await expect(page.getByText("Click", { exact: true })).not.toBeVisible();
      await expect(page.getByText("Q", { exact: true })).not.toBeVisible();
      await expect(page.getByText("E", { exact: true })).not.toBeVisible();
      await expect(page.getByText("Esc", { exact: true })).not.toBeVisible();

      const sendButton = page.getByRole("button", { name: "Send to Events Team" });
      await expect(sendButton).toBeVisible();
      const sendBox = await sendButton.boundingBox();
      expectWithinViewport(sendBox, viewport);
      expectOutsideSceneCenter(sendBox, viewport);

      const topBar = page.getByTestId("mobile-planner-topbar");
      await expect(topBar).toBeVisible();
      expectWithinViewport(await topBar.boundingBox(), viewport);

      const toolbar = page.getByTestId("planner-toolbar");
      await expect(toolbar).toBeVisible();
      expectWithinViewport(await toolbar.boundingBox(), viewport);

      await expect(topBar.getByText("Layout saved", { exact: true })).toBeVisible();
      await expect(toolbar.getByRole("button", { name: "Add" })).toBeVisible();
      await expect(toolbar.getByRole("button", { name: "View" })).toBeVisible();
      await expect(toolbar.getByRole("button", { name: "More" })).toBeVisible();

      const add = toolbar.getByRole("button", { name: "Add", exact: true });
      await add.click();
      const catalogue = page.getByRole("region", { name: "Furniture catalogue", exact: true });
      await expect(catalogue).toBeVisible();
      // Measure the settled sheet, not its intentional entrance translation.
      await expect.poll(async () => {
        const box = await catalogue.boundingBox();
        return box !== null && box.x >= -1 && box.y >= -1
          && box.x + box.width <= viewport.width + 1
          && box.y + box.height <= viewport.height + 1;
      }, { message: "catalogue entrance settles fully inside the viewport" }).toBe(true);
      await catalogue.getByRole("button", { name: "Close furniture catalogue" }).click();
      await expect(catalogue).toBeHidden();
      await expect(add).toBeFocused();
      await add.click();
      // The clicks above landed once the curtain let the pointer through; its keys stay held through the dissolve.
      await waitForCurtainGone(page);
      await catalogue.getByRole("textbox", { name: "Search furniture" }).focus();
      await page.keyboard.press("Escape");
      await expect(catalogue).toBeHidden();
      await expect(add).toBeFocused();
      await add.click();
      const item = catalogue.getByText("6ft Round Table", { exact: true });
      await item.scrollIntoViewIfNeeded();
      await expect.poll(() => item.evaluate((element) => {
        const box = element.getBoundingClientRect();
        return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
      }), { message: "catalogue item must receive the pointer above the planner chrome" }).toBe(true);
      if (viewport.width === 320) {
        await testInfo.attach("small-phone-catalogue", { body: await page.screenshot(), contentType: "image/png" });
      }
      await item.click();
      const placingSheet = page.getByTestId("mobile-planner-sheet");
      await expect(placingSheet).toBeVisible();
      await expect(page.getByText("Tap to place 6ft Round Table")).toBeVisible();
      await expect(toolbar.getByRole("button", { name: "Rotate" })).toBeVisible();
      await expect(toolbar.getByRole("button", { name: "Cancel" })).toBeVisible();
      await expect(page.getByText("Don't show again")).not.toBeVisible();
      await expect(page.getByTestId("placement-hint")).not.toBeVisible();
      expectWithinViewport(await placingSheet.boundingBox(), viewport);

      expect(consoleErrors).toEqual([]);
    });
  }

  for (const viewport of TABLET_VIEWPORTS) {
    test(`${viewport.name} keeps a roomy planner layout`, async ({ page }) => {
      const consoleErrors = await openPlanner(page, viewport);

      await expectNoHorizontalOverflow(page);
      const tools = page.getByRole("toolbar", { name: "Planner tools" });
      await expect(tools).toBeVisible();
      expectWithinViewport(await tools.boundingBox(), viewport);
      for (const name of ["Select", "Move", "Rotate", "Measure"]) {
        const tool = tools.getByRole("button", { name, exact: true });
        await expect(tool).toBeVisible();
        expectWithinViewport(await tool.boundingBox(), viewport);
      }
      // Catalogue pieces have real sizes, so Scale is gone (spec D10, QoL B-07).
      await expect(tools.getByRole("button", { name: "Scale", exact: true })).toHaveCount(0);
      // The current reference viewer discloses extra tools instead of using
      // the retired full-height rail. Verify the real controls remain usable.
      const more = page.getByRole("button", { name: "More planner tools", exact: true });
      await more.click();
      await expect(more).toHaveAttribute("aria-expanded", "true");
      const toolbar = page.getByTestId("planner-toolbar");
      await expect(toolbar).toBeVisible();
      expectWithinViewport(await toolbar.boundingBox(), viewport);
      await expect(toolbar.getByRole("button", { name: "Add Furniture", exact: true })).toBeVisible();
      await more.click();
      await expect(toolbar).toBeHidden();

      const sendButton = page.getByRole("button", { name: "Send to Events Team" });
      await expect(sendButton).toBeVisible();
      expectWithinViewport(await sendButton.boundingBox(), viewport);
      await expect(page.getByTestId("mobile-planner-topbar")).not.toBeVisible();

      expect(consoleErrors).toEqual([]);
    });
  }

  // The desktop hints are three cases that each open the planner afresh. As one case they ran within a few seconds
  // of the limit on slower hosted runners, where opening the planner alone takes a third of it. Nothing is dropped.
  const ROTATE_SPOKEN = "Rotate selected furniture in 15° steps. Shortcut: Q / E.";

  /** Opens the planner at desktop size with More open, which is where each hints case starts. */
  async function openDesktopTools(page: Page): Promise<{ consoleErrors: readonly string[]; more: Locator; toolbar: Locator; rotate: Locator; card: Locator }> {
    const consoleErrors = await openPlanner(page, { name: "desktop", width: 1280, height: 800 });
    await expectNoHorizontalOverflow(page);
    const more = page.getByRole("button", { name: "More planner tools", exact: true });
    await more.click();
    const toolbar = page.getByTestId("planner-toolbar");
    // The card, not each tool's hidden description, which says "Shortcut: Q / E." for a screen reader.
    return { consoleErrors, more, toolbar, rotate: toolbar.getByRole("button", { name: "Rotate", exact: true }), card: page.getByTestId("toolbox-tooltip") };
  }

  test("desktop keeps keyboard shortcut hints", async ({ page }) => {
    const { consoleErrors, toolbar, rotate, card } = await openDesktopTools(page);
    await rotate.hover();
    await expect(card.getByText("SHORTCUT", { exact: true })).toBeVisible();
    // Visible is not readable: in the scrolling panel the card was cut off at its edge. An
    // IntersectionObserver counts an ancestor's clip, so the whole badge must be on screen.
    await expect(card.getByText("Q / E", { exact: true })).toBeInViewport({ ratio: 1 });
    await expectCardBesideToolbar(card, toolbar, "left");
    // Playwright's own accessible-description computation, run in Chromium...
    await expect(rotate).toHaveAccessibleDescription(ROTATE_SPOKEN);
    // ...and Chromium's accessibility tree, which is what a screen reader is given.
    expect(await chromiumDescription(page, "planner-toolbar", "Rotate")).toBe(ROTATE_SPOKEN);

    // The card goes when the pointer leaves.
    await page.mouse.move(640, 760);
    await expect(card).toHaveCount(0);

    // A click's focus shows no card.
    const snap = toolbar.getByRole("button", { name: "Grid Snap", exact: true });
    const snapWas = await snap.getAttribute("aria-pressed");
    await snap.click();
    await expect(snap).not.toHaveAttribute("aria-pressed", snapWas ?? "");
    await page.waitForTimeout(600);
    await expect(card).toHaveCount(0);
    expect(consoleErrors).toEqual([]);
  });

  test("desktop shows a tool's hint on keyboard focus, and Escape takes it down before the selection", async ({ page }) => {
    const { consoleErrors, toolbar, rotate, card } = await openDesktopTools(page);
    // A keyboard user, with a piece selected: the selection is a lower layer of the one Escape order.
    const tableRow = page.getByTestId("reference-scene-outliner").getByRole("button", { name: /Table 1/u });
    await tableRow.click();
    await expect(tableRow).toHaveAttribute("aria-pressed", "true");
    // Tab onto Rotate and its whole card shows at once.
    await tabTo(page, rotate);
    await expect(card.getByText("Q / E", { exact: true })).toBeInViewport({ ratio: 1 });
    await expectCardBesideToolbar(card, toolbar, "left");
    // The clicks above landed once the curtain let the pointer through; its keys stay held through the dissolve.
    await waitForCurtainGone(page);
    // Escape takes the card down and nothing else: the piece stays selected, Rotate keeps focus...
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(rotate).toBeFocused();
    await expect(tableRow).toHaveAttribute("aria-pressed", "true");
    // ...and the next Escape reaches the selection, so the first one stopped at the card.
    await page.keyboard.press("Escape");
    await expect(tableRow).toHaveAttribute("aria-pressed", "false");
    expect(consoleErrors).toEqual([]);
  });

  test("desktop keeps a tool's hint whole beside the scrolling panel of a narrow window", async ({ page }) => {
    const { consoleErrors, more, toolbar, rotate, card } = await openDesktopTools(page);
    // A narrow window: 683 x 320 is a 1366 x 641 laptop window at 200 % zoom (WCAG 1.4.4). The
    // panel scrolls, and the room beside it, 190 px, is narrower than a card.
    await page.setViewportSize({ width: 683, height: 320 });
    await expect(toolbar).toBeVisible();
    const select = toolbar.getByRole("button", { name: "Select & Move", exact: true });
    await toolbar.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect(select).not.toBeInViewport();
    // Tab from More onto Select & Move, out of view until focus brings it in: its card shows, whole.
    await more.focus();
    await page.keyboard.press("Tab");
    await expect(select).toBeFocused();
    await expect(card).toContainText("Select & Move");
    await expectCardBesideToolbar(card, toolbar, "left");
    // Rotate's card narrows to the room beside the panel, rather than lie over the panel and Rotate.
    await tabTo(page, rotate);
    await expect(card.getByText("Q / E", { exact: true })).toBeInViewport({ ratio: 1 });
    await expectCardBesideToolbar(card, toolbar, "left");
    expect(consoleErrors).toEqual([]);
  });
});


test.describe("Small phone canvas placement", () => {
  test.use({ viewport: { width: 320, height: 568 }, hasTouch: true });

  // A signed-out visitor's journey on a small phone, in four cases that each open the planner afresh. As one case it
  // ran within three seconds of its limit on slower hosted runners, where opening the planner and taking a table in
  // hand alone take half of that limit. Nothing it checked is dropped: the saved layout is checked both on the
  // journey that answers the first question and on the one that cancels it first.

  // An answer is tapped only once the browser's double-tap window has passed. A second tap inside it, close to
  // the first, is the second half of a double tap, and the question takes no answer from that either.
  const pastTheDoubleTapWindow = 800;

  /** Opens the planner as a signed-out visitor and returns the toolbar's Add. */
  async function openAsVisitor(page: Page, onSave?: (objects: readonly BatchObjectInput[]) => void, standIn: StandIn = {}): Promise<Locator> {
    await mockPlannerApis(page, onSave, standIn);
    await page.goto(`/plan/${CONFIG_ID}`);
    await expect(page.locator("canvas").first()).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("cockpit-shell")).toBeVisible();
    return page.getByTestId("planner-toolbar").getByRole("button", { name: "Add", exact: true });
  }

  // Read actual floor triangles and project interior samples through the live
  // camera. This chooses a visible floor point without moving the camera,
  // seeding placed objects, forcing input or closing any planner panel.
  // `within` keeps the point to the inside of one of these boxes, sampled more finely: a floor point over which
  // something else will stand.
  async function visibleFloorPoint(page: Page, within: readonly ScreenBox[] | null = null): Promise<{ x: number; y: number } | null> {
    return page.evaluate((boxes) => {
      const steps = boxes === null ? 8 : 40;
      const runtime = window.__venPerf;
      if (runtime === undefined) return null;
      const floor = runtime.scene.getObjectByName("planner-interaction-floor") as Mesh | undefined;
      if (floor === undefined) return null;
      const positions = floor.geometry.getAttribute("position");
      const indices = floor.geometry.getIndex();
      const count = indices?.count ?? positions.count;
      const bounds = runtime.gl.domElement.getBoundingClientRect();
      const obstructions = Array.from(document.querySelectorAll(".generated-furniture-proxy-badge, .room-resolve-caption, .mobile-planner-utilities, [data-testid=mobile-planner-sheet], [data-testid=mobile-planner-topbar], .client-event-dock, [data-testid=planner-toolbar]"))
        .filter((element) => {
          const style = getComputedStyle(element);
          return style.visibility !== "hidden" && style.display !== "none" && Number(style.opacity) > 0;
        }).map((element) => element.getBoundingClientRect());
      for (let offset = 0; offset + 2 < count; offset += 3) {
        for (let a = 1; a < steps; a += 1) {
          for (let b = 1; b < steps - a; b += 1) {
            const weights = [a / steps, b / steps, 1 - (a + b) / steps];
            const point = runtime.camera.position.clone().set(0, 0, 0);
            for (let corner = 0; corner < 3; corner += 1) {
              const index = indices?.getX(offset + corner) ?? offset + corner;
              const weight = weights[corner] ?? 0;
              point.x += positions.getX(index) * weight;
              point.y += positions.getY(index) * weight;
              point.z += positions.getZ(index) * weight;
            }
            point.applyMatrix4(floor.matrixWorld).project(runtime.camera);
            const x = bounds.x + (point.x + 1) * bounds.width / 2;
            const y = bounds.y + (1 - point.y) * bounds.height / 2;
            // A touch needs useful clear space, not a one-pixel gap between overlays.
            const offsets = [-22, 0, 22];
            const clearTouchArea = offsets.every((dx) => offsets.every((dy) => (
              document.elementFromPoint(x + dx, y + dy) === runtime.gl.domElement
            )));
            const visuallyClear = obstructions.every((box) => (
              x + 22 <= box.left || x - 22 >= box.right || y + 22 <= box.top || y - 22 >= box.bottom
            ));
            const inside = boxes === null || boxes.some((box) => (
              x >= box.left + 8 && x <= box.right - 8 && y >= box.top + 8 && y <= box.bottom - 8
            ));
            if (point.z >= -1 && point.z <= 1 && clearTouchArea && visuallyClear && inside) return { x, y };
          }
        }
      }
      return null;
    }, within);
  }

  /** Takes the 6ft round table from the catalogue, taps a clear point of the floor with it, and returns the seats question that opens. */
  async function tapTheFloorWithATable(page: Page, testInfo: TestInfo, add: Locator): Promise<Locator> {
    await add.tap();
    await page.getByRole("region", { name: "Furniture catalogue" }).getByText("6ft Round Table", { exact: true }).tap();
    await expect(page.getByTestId("mobile-planner-sheet")).toBeVisible();
    await testInfo.attach("small-phone-placement-geometry", {
      body: JSON.stringify(await page.evaluate(() => {
        const runtime = window.__venPerf;
        const floor = runtime?.scene.getObjectByName("planner-interaction-floor") as Mesh | undefined;
        return {
          runtimePresent: runtime !== undefined,
          floorPresent: floor !== undefined,
          positionCount: floor?.geometry.getAttribute("position").count,
          camera: runtime?.camera.position.toArray(),
          surfaces: Array.from(document.querySelectorAll("canvas, .cockpit-stage, .client-event-dock, [data-testid=mobile-planner-sheet], [role=status]")).map((element) => {
            const { x, y, width, height } = element.getBoundingClientRect();
            return {
              tag: element.tagName, name: element.getAttribute("aria-label"), className: element.className,
              text: element.tagName === "CANVAS" ? "" : element.textContent?.slice(0, 100),
              bounds: { x, y, width, height },
            };
          }),
        };
      }), null, 2),
      contentType: "application/json",
    });
    await expect.poll(() => visibleFloorPoint(page), { message: "the planner chrome leaves a clear 44px floor target available for touch placement" }).not.toBeNull();
    const point = await visibleFloorPoint(page);
    expect(point).not.toBeNull();
    if (point === null) throw new Error("No visible floor point");
    await testInfo.attach("small-phone-clear-floor", { body: JSON.stringify({ point, touchTargetSizePx: 44 }), contentType: "application/json" });
    await testInfo.attach("small-phone-before-touch", { body: await page.screenshot(), contentType: "image/png" });
    await page.touchscreen.tap(point.x, point.y);
    const chairs = page.getByRole("dialog");
    await expect(chairs.getByRole("button", { name: "Table only", exact: true })).toBeVisible();
    return chairs;
  }

  test("a signed-out visitor's catalogue keeps Close within reach on a small phone", async ({ page }) => {
    const add = await openAsVisitor(page);
    // A signed-out visitor with no event link has no schedule to act on, so
    // the "No event linked" card no longer takes the bottom of the phone.
    await expect(page.getByRole("contentinfo", { name: "Your event schedule" })).toHaveCount(0);
    await add.tap();
    const catalogue = page.getByRole("region", { name: "Furniture catalogue" });
    const table = catalogue.getByText("6ft Round Table", { exact: true });
    await table.scrollIntoViewIfNeeded();
    const close = catalogue.getByRole("button", { name: "Close furniture catalogue" });
    expectWithinViewport(await close.boundingBox(), { name: "small phone", width: 320, height: 568 });
    await expect.poll(() => close.evaluate((element) => {
      const box = element.getBoundingClientRect();
      return element.contains(document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2));
    }), { message: "Close stays reachable after catalogue scrolling" }).toBe(true);
    await close.tap();
    await expect(catalogue).toBeHidden();
    // Closed by touch, it opens by touch again, and a piece can be taken from it.
    await add.tap();
    await expect(catalogue).toBeVisible();
    await table.tap();
    await expect(page.getByTestId("mobile-planner-sheet")).toBeVisible();
  });

  test("a signed-out visitor places and saves a table through touch", async ({ page }, testInfo) => {
    let savedObjects: readonly BatchObjectInput[] = [];
    const add = await openAsVisitor(page, (objects) => { savedObjects = objects; });
    const chairs = await tapTheFloorWithATable(page, testInfo, add);
    await page.waitForTimeout(pastTheDoubleTapWindow);
    await chairs.getByRole("button", { name: "Table only", exact: true }).tap();
    await expect(chairs).toBeHidden();
    await page.getByRole("button", { name: "Send to Events Team" }).tap();
    await expect.poll(() => savedObjects.length).toBe(2);
    expect(savedObjects.every((object) => object.assetDefinitionId === TABLE_ASSET_ID)).toBe(true);
    expect(savedObjects.some((object) => object.id === MOCK_OBJECT.id)).toBe(true);
    await expectPlanPictureSent(page);
    await expect(page.getByRole("dialog")).toBeVisible();
    await testInfo.attach("small-phone-placed-table", { body: await page.screenshot(), contentType: "image/png" });
  });

  test("a tap that can set nothing down says why above the bar and its card, where it can be read", async ({ page }, testInfo) => {
    const add = await openAsVisitor(page);
    const chairs = await tapTheFloorWithATable(page, testInfo, add);
    await page.waitForTimeout(pastTheDoubleTapWindow);
    await chairs.getByRole("button", { name: "Table only", exact: true }).tap();
    await expect(chairs).toBeHidden();

    // The next table is in hand already. It is put where that one stands: the first clear floor point is the same one again.
    const card = page.getByTestId("mobile-planner-sheet");
    await expect(card).toBeVisible();
    const taken = await visibleFloorPoint(page);
    if (taken === null) throw new Error("No visible floor point where the first table stands");
    await page.touchscreen.tap(taken.x, taken.y);
    const line = page.getByTestId("placement-notice");
    await expect(line).toBeVisible();
    await expect(line).not.toHaveText("");

    // It takes no pointer, so what is drawn over it is asked about with the pointer let through to it for a moment.
    const stands = await line.evaluate((node) => {
      node.style.pointerEvents = "auto";
      const box = node.getBoundingClientRect();
      const across = [0.04, 0.27, 0.5, 0.73, 0.96].map((share) => document.elementFromPoint(box.left + box.width * share, box.top + box.height / 2));
      node.style.pointerEvents = "";
      return {
        words: node.textContent,
        nothingOverIt: across.every((one) => one !== null && (one === node || node.contains(one))),
        insideTheWindow: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
        foot: box.bottom,
      };
    });
    // Measured first: the line clears itself after six seconds, and a screenshot can take that long on a busy runner.
    await testInfo.attach("small-phone-refused-tap", { body: await page.screenshot(), contentType: "image/png" });
    expect(stands, JSON.stringify(stands)).toMatchObject({ nothingOverIt: true, insideTheWindow: true });
    // The notice about a table before a door, when there is one, stands in the same column and has no place of its own.
    await expect(page.getByTestId("door-clear-notice-region")).toHaveCSS("position", "static");
    // Nor does it cover the card that says what to do next.
    expect(stands.foot).toBeLessThanOrEqual((await card.boundingBox())?.y ?? 0);
    // It stands one step of the column above that card and not two: the distance the card keeps from the bar.
    const steps = await card.evaluate((sheet, lineFoot) => {
      const bar = sheet.nextElementSibling;
      const box = sheet.getBoundingClientRect();
      return bar === null ? null : { lineToCard: box.top - lineFoot, cardToBar: bar.getBoundingClientRect().top - box.bottom };
    }, stands.foot);
    if (steps === null) throw new Error("The card of the piece in hand has no bar under it");
    expect(Math.abs(steps.lineToCard - steps.cardToBar), JSON.stringify(steps)).toBeLessThan(1);
  });

  test("the tap that opens the seats question does not answer it", async ({ page }, testInfo) => {
    const add = await openAsVisitor(page);
    const chairs = await tapTheFloorWithATable(page, testInfo, add);

    // The tap's own click must not answer the question it opens (T-823). A browser sends a tap's mouse events and
    // click to whatever is under the finger once it has lifted, and by then that is the question. So the table is
    // set down once more, on the floor exactly where one of the question's answers will stand.
    const answers: readonly ScreenBox[] = await chairs
      .getByRole("button", { name: /^(Place with \d+ seats?|Table only|Cancel)$/u })
      .evaluateAll((buttons) => buttons.map((button) => {
        const { left, top, right, bottom } = button.getBoundingClientRect();
        return { left, top, right, bottom };
      }));
    expect(answers).toHaveLength(3);
    await page.waitForTimeout(pastTheDoubleTapWindow);
    await chairs.getByRole("button", { name: "Cancel", exact: true }).tap();
    await expect(chairs).toBeHidden();
    await expect(page.getByText("Tap to place 6ft Round Table")).toBeVisible();
    const underAnAnswer = await visibleFloorPoint(page, answers);
    if (underAnAnswer === null) throw new Error("No clear floor point lies under one of the seats question's answers");
    await testInfo.attach("small-phone-floor-under-an-answer", { body: JSON.stringify({ underAnAnswer, answers }), contentType: "application/json" });
    await page.touchscreen.tap(underAnAnswer.x, underAnAnswer.y);
    await expect(chairs.getByRole("button", { name: "Table only", exact: true })).toBeVisible();
    // Had the tap's click answered, the question would be gone by now: a placed table closes it at once, and a
    // cancel fades it over 90 ms. The wait also takes the next tap out of the double-tap window.
    await page.waitForTimeout(pastTheDoubleTapWindow);
    await expect(chairs.getByRole("button", { name: "Table only", exact: true })).toBeVisible();

    // The question that outlived the tap is then answered on purpose, and goes.
    await chairs.getByRole("button", { name: "Table only", exact: true }).tap();
    await expect(chairs).toBeHidden();
  });

  test("a table set down after the seats question was cancelled is the only one saved", async ({ page }, testInfo) => {
    let savedObjects: readonly BatchObjectInput[] = [];
    const add = await openAsVisitor(page, (objects) => { savedObjects = objects; });
    const chairs = await tapTheFloorWithATable(page, testInfo, add);
    await page.waitForTimeout(pastTheDoubleTapWindow);
    await chairs.getByRole("button", { name: "Cancel", exact: true }).tap();
    await expect(chairs).toBeHidden();
    await expect(page.getByText("Tap to place 6ft Round Table")).toBeVisible();
    // The table is still in hand: it is set down again, and this time the question is answered.
    const again = await visibleFloorPoint(page);
    if (again === null) throw new Error("No visible floor point after the cancel");
    await page.touchscreen.tap(again.x, again.y);
    await expect(chairs.getByRole("button", { name: "Table only", exact: true })).toBeVisible();
    await page.waitForTimeout(pastTheDoubleTapWindow);
    await chairs.getByRole("button", { name: "Table only", exact: true }).tap();
    await expect(chairs).toBeHidden();
    await page.getByRole("button", { name: "Send to Events Team" }).tap();
    // The cancelled question left nothing behind: what is saved is the layout's own piece and the one table.
    await expect.poll(() => savedObjects.length).toBe(2);
    expect(savedObjects.every((object) => object.assetDefinitionId === TABLE_ASSET_ID)).toBe(true);
    expect(savedObjects.some((object) => object.id === MOCK_OBJECT.id)).toBe(true);
  });

  /**
   * Watches, from the page's first moment, for three things: the planner's arrival, the lit still it shows in place of
   * its film where motion is reduced (the arrival's picture naming the Grand Hall's end still), and the film itself.
   */
  async function watchTheArrival(page: Page): Promise<() => Promise<{ arrival: boolean; still: boolean; film: boolean } | undefined>> {
    await page.addInitScript(() => {
      const seen = { arrival: false, still: false, film: false };
      window.__arrivalSeen = seen;
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="planner-threshold"]') !== null) seen.arrival = true;
        if (document.querySelector('img.vv-arrival__plate--start[src*="/images/arrival/grand-hall-end-"]') !== null) seen.still = true;
        if (document.querySelector("video.vv-arrival__video") !== null) seen.film = true;
      }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ["src"] });
    });
    return () => page.evaluate(() => window.__arrivalSeen);
  }

  test("a visitor who asks for reduced motion is shown the arrival without its film, and places and saves a table", async ({ page }, testInfo) => {
    // Windows with Animation effects off and a phone with Reduce Motion on both answer the planner like this.
    await page.emulateMedia({ reducedMotion: "reduce" });
    // This journey is made as a visitor to the product makes it: splats are refused, as a product host refuses them,
    // so the drawn hall follows the arrival with no splat welcome between. The key must be there before the page's
    // first script, and the page is then asked whether it took.
    await page.addInitScript((key) => { window.localStorage.setItem(key, "off"); }, E2E_SPLAT_REFUSAL_KEY);
    const arrivalSeen = await watchTheArrival(page);
    let savedObjects: readonly BatchObjectInput[] = [];
    const add = await openAsVisitor(page, (objects) => { savedObjects = objects; });
    expect(await page.evaluate<unknown>('import("/src/lib/splat-access.ts").then((access) => access.gaussianSplatsAvailable())')).toBe(false);
    const chairs = await tapTheFloorWithATable(page, testInfo, add);
    // The arrival came and showed its picture as the lit still, its film was never in the page, and by the time a
    // tap has landed it has gone.
    expect(await arrivalSeen()).toEqual({ arrival: true, still: true, film: false });
    await expect(page.getByTestId("planner-threshold")).toHaveCount(0);
    await page.waitForTimeout(pastTheDoubleTapWindow);
    await chairs.getByRole("button", { name: "Table only", exact: true }).tap();
    await expect(chairs).toBeHidden();
    await page.getByRole("button", { name: "Send to Events Team" }).tap();
    await expect.poll(() => savedObjects.length).toBe(2);
    expect(savedObjects.every((object) => object.assetDefinitionId === TABLE_ASSET_ID)).toBe(true);
    expect(savedObjects.some((object) => object.id === MOCK_OBJECT.id)).toBe(true);
    await expectPlanPictureSent(page);
    // The confirmation has a reduced-motion entrance of its own.
    await expect(page.getByRole("dialog")).toBeVisible();
  });

  test.describe("as a phone's own browser answers", () => {
    // What a phone's browser says of itself, which the cases above do not ask of it: a coarse pointer that cannot
    // hover, and the viewport the page asks for. The planner's sentences and the foot of its screen follow those.
    test.use({ isMobile: true });

    // The fire exit is in the wall a phone's first view of the Grand Hall faces. Its clear space reaches 1.5 m into
    // the room (lib/door-clear-spaces), and this table stands in it.
    const TABLE_BEFORE_THE_FIRE_EXIT: StoredObject = {
      ...MOCK_OBJECT, id: "e2e-mobile-obj-door", positionX: "-9.6", positionZ: "-3.235", metadata: { displayLabel: "Table 1" },
    };

    // Nothing in the list's case looks at the room, so its room is a plain one: the hall and its capture take most
    // of a case's thirty seconds to draw on a busy runner.
    const PLAIN_ROOM: StoredSpace = {
      ...MOCK_SPACE, name: "List Room", slug: "list-room", widthM: "21", lengthM: "10",
      floorPlanOutline: [{ x: -10.5, y: -5 }, { x: 10.5, y: -5 }, { x: 10.5, y: 5 }, { x: -10.5, y: 5 }],
    };

    /** The round table's top above the floor, metres (the catalogue's height for it). */
    const TABLE_TOP_M = 0.76;

    /** Where the camera draws a point of the room, if that is on the canvas with nothing over it. */
    function drawnAt(page: Page, x: number, y: number, z: number): Promise<{ x: number; y: number } | null> {
      return page.evaluate(async (world) => {
        // Two frames on: the camera's own numbers change only as the room is drawn.
        await new Promise<void>((drawn) => { requestAnimationFrame(() => { requestAnimationFrame(() => { drawn(); }); }); });
        const runtime = window.__venPerf;
        if (runtime === undefined) return null;
        const bounds = runtime.gl.domElement.getBoundingClientRect();
        const point = runtime.camera.position.clone().set(world.x, world.y, world.z).project(runtime.camera);
        const at = { x: bounds.x + (point.x + 1) * bounds.width / 2, y: bounds.y + (1 - point.y) * bounds.height / 2 };
        return point.z >= -1 && point.z <= 1 && document.elementFromPoint(at.x, at.y) === runtime.gl.domElement ? at : null;
      }, { x, y, z });
    }

    test("the notice of a table before a door stands whole above that table's card, and its button moves the table clear", async ({ page }) => {
      // As a visitor to the product meets the hall: its capture is refused, and the drawn hall is on screen sooner.
      await page.addInitScript((key) => { window.localStorage.setItem(key, "off"); }, E2E_SPLAT_REFUSAL_KEY);
      await openAsVisitor(page, undefined, { objects: [TABLE_BEFORE_THE_FIRE_EXIT] });
      const notice = page.getByTestId("door-clear-notice");
      await expect(notice).toBeVisible({ timeout: 15_000 });
      await expect(page.getByTestId("door-clear-notice-line")).toHaveText("Table 1 is in front of the fire exit.");

      // The table is chosen as a finger chooses it, with a tap where the camera draws the middle of its top, once
      // the arrival's curtain has gone and the camera has come to rest: the same place twice, a quarter of a second apart.
      await waitForCurtainGone(page);
      let tableTop = await drawnAt(page, -9.6, TABLE_TOP_M, -3.235);
      await expect.poll(async () => {
        const was = tableTop;
        await page.waitForTimeout(250);
        tableTop = await drawnAt(page, -9.6, TABLE_TOP_M, -3.235);
        return was !== null && tableTop !== null && Math.hypot(tableTop.x - was.x, tableTop.y - was.y) < 1;
      }, { message: "the table before the fire exit is in view with nothing over it, and the camera is at rest" }).toBe(true);
      if (tableTop === null) throw new Error("The table before the fire exit is not in view");
      await page.touchscreen.tap(tableTop.x, tableTop.y);
      const tablesCard = page.getByTestId("mobile-object-sheet");
      await expect(tablesCard).toBeVisible();

      const stands = await notice.evaluate(async (card) => {
        await Promise.allSettled(card.getAnimations().map((animation) => animation.finished));
        const box = card.getBoundingClientRect();
        // Fifteen points: five across, near its top, through its middle and near its foot.
        const points = [0.15, 0.5, 0.85].flatMap((down) => [0.04, 0.27, 0.5, 0.73, 0.96].map((across) => (
          document.elementFromPoint(box.left + box.width * across, box.top + box.height * down)
        )));
        const sheet = document.querySelector("[data-testid=mobile-object-sheet]");
        const under = sheet?.getBoundingClientRect();
        const bar = sheet?.nextElementSibling?.getBoundingClientRect();
        return {
          box: { left: box.left, top: box.top, right: box.right, bottom: box.bottom },
          nothingOverIt: points.every((one) => one !== null && (one === card || card.contains(one))),
          insideTheWindow: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
          aboveTheTablesCard: under !== undefined && box.bottom <= under.top,
          stepToTheCard: under === undefined ? null : under.top - box.bottom,
          stepToTheBar: under === undefined || bar === undefined ? null : bar.top - under.bottom,
        };
      });
      // No frame is attached: one of the hall can take seconds on a busy runner, and a failure brings its own.
      expect(stands, JSON.stringify(stands)).toMatchObject({ nothingOverIt: true, insideTheWindow: true, aboveTheTablesCard: true });
      // It stands one step of the column above that card: the distance the card keeps from the bar.
      if (stands.stepToTheCard === null || stands.stepToTheBar === null) throw new Error("The chosen table's card has no bar under it");
      expect(Math.abs(stands.stepToTheCard - stands.stepToTheBar), JSON.stringify(stands)).toBeLessThan(1);
      // That card is the taller one a phone is shown: it says how a finger moves the table, which a mouse is not told.
      await expect(tablesCard).toContainText("To move: hold for a moment, then drag.");

      // Its one button is under a finger and does what it says: the table slides clear, and the notice goes.
      await page.getByTestId("door-clear-notice-move").tap();
      await expect(notice).toHaveCount(0);
    });

    // A table taken away by mistake (T-906). The line that says what went takes no pointer, so that a tap meant for
    // the room behind it reaches the room; its Undo is the one part of it that does, by the stylesheet alone. On a
    // phone the planner's own Undo is folded away under More, which is not offered while a piece is chosen.
    test("a table removed on a phone is told of above the bar, and the Undo beside it takes a press and puts the table back", async ({ page }) => {
      // A name long enough that the words wrap beside the key on a phone's width.
      const table: StoredObject = { ...MOCK_OBJECT, id: "e2e-mobile-obj-removed", positionX: "0", positionZ: "0", metadata: { displayLabel: "The top table by the tall windows" } };
      await openAsVisitor(page, () => undefined, { space: PLAIN_ROOM, objects: [table] });
      await waitForCurtainGone(page);

      // The table is chosen as a finger chooses it: a tap where the camera draws the middle of its top, once the
      // camera has come to rest (the same place twice, a quarter of a second apart).
      let tableTop = await drawnAt(page, 0, TABLE_TOP_M, 0);
      await expect.poll(async () => {
        const was = tableTop;
        await page.waitForTimeout(250);
        tableTop = await drawnAt(page, 0, TABLE_TOP_M, 0);
        return was !== null && tableTop !== null && Math.hypot(tableTop.x - was.x, tableTop.y - was.y) < 1;
      }, { message: "the table is in view with nothing over it, and the camera is at rest" }).toBe(true);
      if (tableTop === null) throw new Error("The table is not in view");
      await page.touchscreen.tap(tableTop.x, tableTop.y);
      await expect(page.getByTestId("mobile-object-sheet")).toBeVisible();

      const bar = page.getByTestId("planner-toolbar");
      await keepTheNextUndo(page);
      await bar.getByRole("button", { name: "Delete", exact: true }).tap();
      const line = page.getByTestId("placement-notice");
      await expect(line.locator("span")).toHaveText("Removed The top table by the tall windows");
      const undo = line.getByRole("button", { name: "Undo", exact: true });
      await expect(undo).toBeVisible();

      const stands = await line.evaluate(async (said) => {
        await Promise.allSettled(said.getAnimations().map((animation) => animation.finished));
        const box = said.getBoundingClientRect();
        const key = said.querySelector("button");
        const keyBox = key?.getBoundingClientRect();
        // Five points across the key: each must be the key itself, since the line around it lets a pointer through.
        const onTheKey = keyBox === undefined || key === null ? [] : [0.1, 0.3, 0.5, 0.7, 0.9].map((across) => {
          const hit = document.elementFromPoint(keyBox.left + keyBox.width * across, keyBox.top + keyBox.height / 2);
          return hit !== null && (hit === key || key.contains(hit));
        });
        const words = said.querySelector("span")?.getBoundingClientRect();
        const dock = document.querySelector(".mobile-planner-dock")?.getBoundingClientRect();
        return {
          insideTheWindow: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
          aboveTheBar: dock !== undefined && box.bottom <= dock.top,
          keyTakesAPress: onTheKey.length === 5 && onTheKey.every(Boolean),
          keyIsFingerSized: keyBox !== undefined && keyBox.width >= 44 && keyBox.height >= 44,
          // The words wrap; the key keeps its size, beside them and inside the line.
          keyBesideTheWords: keyBox !== undefined && words !== undefined && keyBox.left >= words.right - 0.5 && keyBox.right <= box.right + 0.5 && keyBox.top >= box.top - 0.5 && keyBox.bottom <= box.bottom + 0.5,
          wordsWrap: words !== undefined && words.height > 30,
          // The words themselves let a tap through to what is behind them.
          wordsLetATapThrough: words !== undefined && !said.contains(document.elementFromPoint(words.left + words.width / 2, words.top + words.height / 2)),
        };
      });
      expect(stands).toEqual({ insideTheWindow: true, aboveTheBar: true, keyTakesAPress: true, keyIsFingerSized: true, keyBesideTheWords: true, wordsWrap: true, wordsLetATapThrough: true });

      // The removal is one step of the layout's history, and the key takes that step back: the table is in the
      // layout again, and the line has gone.
      const pieces = (): Promise<number> => page.evaluate(async () => {
        const editor = await import("/src/stores/editor-store.ts") as { readonly useEditorStore: { getState(): { readonly objects: readonly unknown[] } } };
        return editor.useEditorStore.getState().objects.length;
      });
      expect(await pieces()).toBe(0);
      await undo.tap();
      await expect(line).toHaveCount(0);
      expect(await pieces()).toBe(1);
    });

    test("the furniture list scrolls under a finger that lands on a row, and the finger picks nothing up", async ({ page }, testInfo) => {
      const add = await openAsVisitor(page, undefined, { space: PLAIN_ROOM });
      await add.tap();
      const list = page.getByRole("region", { name: "Furniture catalogue" });
      await expect(list).toBeVisible();
      // The list has slid in, and its rows have settled, before a finger lands on one.
      await list.evaluate(async (panel) => { await Promise.allSettled(panel.getAnimations({ subtree: true }).map((animation) => animation.finished)); });

      /** Brings `target` to the middle of the list's window. Where its centre then is, how far the list has gone, and how much of the list lies above it. */
      const landOn = (target: Locator): Promise<{ x: number; y: number; scrolled: number; listAbove: number } | null> => target.evaluate(async (node) => {
        node.scrollIntoView({ block: "center" });
        // Two frames on: the browser's own input code learns where the list now is, and what may pan there, as it draws.
        await new Promise<void>((drawn) => { requestAnimationFrame(() => { requestAnimationFrame(() => { drawn(); }); }); });
        const panel = node.closest("[data-testid=furniture-panel]");
        const scroller = panel === null ? undefined : [panel, ...Array.from(panel.querySelectorAll("*"))].find((one) => /auto|scroll/u.test(getComputedStyle(one).overflowY) && one.scrollHeight > one.clientHeight + 1);
        if (panel === null || scroller === undefined) return null;
        const box = node.getBoundingClientRect();
        const at = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
        if (!node.contains(document.elementFromPoint(at.x, at.y))) return null;
        return { ...at, scrolled: scroller.scrollTop, listAbove: at.y - panel.getBoundingClientRect().top };
      });
      /** How far down the list has gone now. */
      const scrolledTo = (): Promise<number> => list.evaluate((panel) => (
        [panel, ...Array.from(panel.querySelectorAll("*"))].find((one) => /auto|scroll/u.test(getComputedStyle(one).overflowY) && one.scrollHeight > one.clientHeight + 1)?.scrollTop ?? -1
      ));
      const cdp = await page.context().newCDPSession(page);
      // A finger lands, goes 168 px up the screen in fourteen steps, rests and lifts, so nothing is flung. The touch
      // is given to the browser's own input code, which scrolls or does not, as it would under a hand.
      const TRAVEL = 168;
      const swipeUpFrom = async (from: { readonly x: number; readonly y: number }): Promise<void> => {
        const finger = (type: "touchStart" | "touchMove" | "touchEnd", y: number): Promise<unknown> => cdp.send("Input.dispatchTouchEvent", {
          type, touchPoints: type === "touchEnd" ? [] : [{ x: Math.round(from.x), y: Math.round(y), id: 1 }],
        });
        await finger("touchStart", from.y);
        for (let step = 1; step <= 14; step += 1) {
          await finger("touchMove", from.y - step * (TRAVEL / 14));
          await page.waitForTimeout(16);
        }
        await page.waitForTimeout(60);
        await finger("touchEnd", 0);
      };
      /** How far the list went from `before`: read once it has gone further than a wobble, or after three seconds, and then at rest. */
      const wentBy = async (before: number): Promise<number> => {
        let now = await scrolledTo();
        for (let waited = 0; waited < 3_000 && now - before <= 60; waited += 200) {
          await page.waitForTimeout(200);
          now = await scrolledTo();
        }
        let last: number;
        do {
          last = now;
          await page.waitForTimeout(200);
          now = await scrolledTo();
        } while (now !== last);
        return now - before;
      };

      const row = await landOn(list.getByTestId("catalogue-item-round-table-6ft"));
      if (row === null) throw new Error("No furniture row is under a finger in the list's window");
      // The whole of the finger's way up lies over the list.
      expect(row.listAbove).toBeGreaterThan(TRAVEL + 8);
      // Whether a piece is picked up at any moment of the swipe: the browser's own scroll would put it back at once,
      // and a look afterwards would find nothing.
      const watch = await page.evaluateHandle(() => {
        const seen = { pickedUp: false };
        const dragging = "omni-catalogue-dragging";
        new MutationObserver((changes) => {
          if (document.body.classList.contains(dragging) || changes.some((change) => (change.oldValue ?? "").includes(dragging))) seen.pickedUp = true;
        }).observe(document.body, { attributes: true, attributeFilter: ["class"], attributeOldValue: true });
        return seen;
      });
      await swipeUpFrom(row);
      const went = await wentBy(row.scrolled);
      await testInfo.attach("small-phone-list-swipe", { body: JSON.stringify({ from: row, fingerWentUpPx: TRAVEL, listWentPx: went }), contentType: "application/json" });
      if (went <= 60) {
        // A section's name has always let the list scroll. If the list goes from there, the rows are what stop it;
        // if it does not go from there either, the browser never took the swipe and this run says nothing of rows.
        const name = await landOn(list.getByTestId("category-header-chair"));
        if (name === null) throw new Error("No section's name is under a finger in the list's window");
        await swipeUpFrom(name);
        const control = await wentBy(name.scrolled);
        throw new Error(control > 60
          ? `The furniture list went ${String(went)} px under a finger on a row, and ${String(control)} px under one on a section's name: its rows stop the scroll`
          : `The browser scrolled the furniture list from nowhere (${String(went)} px from a row, ${String(control)} px from a section's name): it did not take the swipe, so this run says nothing of the rows`);
      }

      // The finger picked nothing up, at any moment of the swipe or after it: no piece is being dragged or is in hand,
      // and the list is still open.
      expect(await watch.evaluate((seen) => seen.pickedUp), "a piece was picked up during the swipe").toBe(false);
      expect(await page.evaluate(() => document.body.classList.contains("omni-catalogue-dragging"))).toBe(false);
      await expect(page.getByTestId("catalogue-drag-preview")).toHaveCount(0);
      await expect(page.getByTestId("mobile-planner-sheet")).toHaveCount(0);
      await expect(list).toBeVisible();
      // And what the list says to a finger: what a tap sets down, and nothing of the brush, which a finger cannot paint.
      const cards = page.getByTestId("catalogue-workflow-cards");
      await expect(cards.getByText("Chairs", { exact: true })).toBeVisible();
      await expect(cards.getByText("one per tap", { exact: true })).toBeVisible();
      await expect(page.getByTestId("chair-brush-hint")).toHaveCount(0);
    });
  });
});
