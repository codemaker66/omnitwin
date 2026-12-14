import { expect, test, type Locator, type Page, type TestInfo } from "@playwright/test";
import type { Camera, Mesh, Scene, WebGLRenderer } from "three";
import type { BatchObjectInput } from "../src/api/configurations.js";

declare global {
  interface Window {
    __venPerf?: { gl: WebGLRenderer | import("three/webgpu").WebGPURenderer; scene: Scene; camera: Camera };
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

const MOCK_SPACE = {
  id: SPACE_ID,
  venueId: VENUE_ID,
  name: "Grand Hall",
  slug: "grand-hall",
  widthM: "21",
  lengthM: "10.5",
  heightM: "7",
  floorPlanOutline: [
    { x: 0, y: 0 },
    { x: 21, y: 0 },
    { x: 21, y: 10.5 },
    { x: 0, y: 10.5 },
  ],
};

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

async function mockPlannerApis(page: Page, onSave?: (objects: readonly BatchObjectInput[]) => void): Promise<void> {
  await page.route(`${API}/venues/${VENUE_ID}`, (route) => {
    void route.fulfill({ json: { data: {
      id: VENUE_ID, name: "Trades Hall", slug: "trades-hall",
      address: "85 Glassford Street", logoUrl: null, brandColour: null,
      spaces: [MOCK_SPACE],
    } } });
  });
  await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => {
    void route.fulfill({ json: { data: MOCK_CONFIG } });
  });
  await page.route(`${API}/venues/${VENUE_ID}/spaces/${SPACE_ID}`, (route) => {
    void route.fulfill({ json: { data: MOCK_SPACE } });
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
  await page.route(`${API}/public/configurations/${CONFIG_ID}/thumbnail`, (route) => {
    void route.fulfill({ json: { data: MOCK_CONFIG } });
  });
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

// T-876 probe only: what the page does between the room appearing and the first action landing. Never to be merged.
test.beforeEach(async ({ page }) => {
  if (process.env["T876_FRAMES"] === undefined) return;
  await page.addInitScript(() => {
    const record = {
      frames: [] as number[], long: [] as [number, number][], boxes: [] as [number, string][], events: [] as [number, string][],
      canvasAt: null as number | null, animations: [] as [number, number][],
    };
    (window as unknown as { __t876frames: typeof record }).__t876frames = record;
    try {
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) record.long.push([Math.round(entry.startTime), Math.round(entry.duration)]);
      }).observe({ entryTypes: ["longtask"] });
    } catch { /* no long tasks here */ }
    for (const type of ["pointerdown", "touchstart", "click"]) {
      window.addEventListener(type, () => { record.events.push([Math.round(performance.now()), type]); }, true);
    }
    const describe = (element: Element | null): string => {
      if (element === null) return "none";
      const box = element.getBoundingClientRect();
      const style = getComputedStyle(element);
      const over = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      const top = over === null ? "nothing" : element.contains(over) ? "itself"
        : `${over.tagName.toLowerCase()}.${String(over.getAttribute("data-testid") ?? over.className).slice(0, 40)}`;
      return `${box.x.toFixed(0)},${box.y.toFixed(0)},${box.width.toFixed(0)},${box.height.toFixed(0)} o${Number(style.opacity).toFixed(2)} ${style.visibility} pe:${style.pointerEvents} top:${top}`;
    };
    let last = "";
    const frame = (): void => {
      const now = Math.round(performance.now());
      if (record.frames.length < 500) record.frames.push(now);
      if (record.canvasAt === null && document.querySelector("canvas") !== null) record.canvasAt = now;
      const buttons = Array.from(document.querySelectorAll("button"));
      const named = (name: string): Element | null => buttons.find((button) => (button.getAttribute("aria-label") ?? button.textContent ?? "").trim() === name) ?? null;
      const state = `more[${describe(named("More planner tools"))}] add[${describe(named("Add"))}] toolbar[${describe(document.querySelector('[data-testid="planner-toolbar"]'))}]`;
      if (state !== last && record.boxes.length < 400) { record.boxes.push([now, state]); last = state; }
      const running = document.getAnimations().filter((animation) => animation.playState === "running").length;
      const before = record.animations.at(-1);
      if ((before === undefined || before[1] !== running) && record.animations.length < 300) record.animations.push([now, running]);
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  });
});
test.afterEach(async ({ page }, testInfo) => {
  if (process.env["T876_FRAMES"] === undefined) return;
  const record = await page.evaluate(() => (window as unknown as { __t876frames?: unknown }).__t876frames ?? null).catch(() => null);
  (await import("node:fs")).appendFileSync("t876-frames.ndjson", `${JSON.stringify({ label: process.env["T876_LABEL"] ?? "", title: testInfo.title, status: testInfo.status, duration: testInfo.duration, record })}\n`);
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

  // T-876 probe only, never to be merged: the larger half of a split in TWO, to time it against the split in three.
  test("T-876 probe two-way: desktop hints by keyboard, then in a narrow window", async ({ page }) => {
    const { consoleErrors, more, toolbar, rotate, card } = await openDesktopTools(page);
    const tableRow = page.getByTestId("reference-scene-outliner").getByRole("button", { name: /Table 1/u });
    await tableRow.click();
    await expect(tableRow).toHaveAttribute("aria-pressed", "true");
    await tabTo(page, rotate);
    await expect(card.getByText("Q / E", { exact: true })).toBeInViewport({ ratio: 1 });
    await expectCardBesideToolbar(card, toolbar, "left");
    await page.keyboard.press("Escape");
    await expect(card).toHaveCount(0);
    await expect(rotate).toBeFocused();
    await expect(tableRow).toHaveAttribute("aria-pressed", "true");
    await page.keyboard.press("Escape");
    await expect(tableRow).toHaveAttribute("aria-pressed", "false");
    await page.setViewportSize({ width: 683, height: 320 });
    await expect(toolbar).toBeVisible();
    const select = toolbar.getByRole("button", { name: "Select & Move", exact: true });
    await toolbar.evaluate((element) => { element.scrollTop = element.scrollHeight; });
    await expect(select).not.toBeInViewport();
    await more.focus();
    await page.keyboard.press("Tab");
    await expect(select).toBeFocused();
    await expect(card).toContainText("Select & Move");
    await expectCardBesideToolbar(card, toolbar, "left");
    await tabTo(page, rotate);
    await expect(card.getByText("Q / E", { exact: true })).toBeInViewport({ ratio: 1 });
    await expectCardBesideToolbar(card, toolbar, "left");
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

  // A signed-out visitor's journey on a small phone, in three cases that each open the planner afresh. As one case it
  // ran within three seconds of its limit on slower hosted runners, where opening the planner alone takes a third of
  // that limit. Nothing it checked is dropped.

  // An answer is tapped only once the browser's double-tap window has passed. A second tap inside it, close to
  // the first, is the second half of a double tap, and the question takes no answer from that either.
  const pastTheDoubleTapWindow = 800;

  /** Opens the planner as a signed-out visitor and returns the toolbar's Add. */
  async function openAsVisitor(page: Page, onSave?: (objects: readonly BatchObjectInput[]) => void): Promise<Locator> {
    await mockPlannerApis(page, onSave);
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
    await expect(page.getByRole("dialog")).toBeVisible();
    await testInfo.attach("small-phone-placed-table", { body: await page.screenshot(), contentType: "image/png" });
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

  // T-876 probe only, never to be merged: the larger half of a split in TWO, to time it against the split in three.
  test("T-876 probe two-way: the whole placement journey but for the catalogue's Close", async ({ page }, testInfo) => {
    let savedObjects: readonly BatchObjectInput[] = [];
    const add = await openAsVisitor(page, (objects) => { savedObjects = objects; });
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

    await chairs.getByRole("button", { name: "Table only", exact: true }).tap();
    await expect(chairs).toBeHidden();
    await page.getByRole("button", { name: "Send to Events Team" }).tap();
    await expect.poll(() => savedObjects.length).toBe(2);
    expect(savedObjects.every((object) => object.assetDefinitionId === TABLE_ASSET_ID)).toBe(true);
    expect(savedObjects.some((object) => object.id === MOCK_OBJECT.id)).toBe(true);
    await expect(page.getByRole("dialog")).toBeVisible();
    await testInfo.attach("small-phone-placed-table", { body: await page.screenshot(), contentType: "image/png" });
  });

  /** Watches, from the page's first moment, for the planner's arrival and for its film. */
  async function watchTheArrival(page: Page): Promise<() => Promise<{ arrival: boolean; film: boolean }>> {
    await page.addInitScript(() => {
      const seen = { arrival: false, film: false };
      (window as unknown as { __arrivalSeen: typeof seen }).__arrivalSeen = seen;
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="planner-threshold"]') !== null) seen.arrival = true;
        if (document.querySelector("video.vv-arrival__video") !== null) seen.film = true;
      }).observe(document, { childList: true, subtree: true });
    });
    return () => page.evaluate(() => (window as unknown as { __arrivalSeen: { arrival: boolean; film: boolean } }).__arrivalSeen);
  }

  test("a visitor who asks for reduced motion is shown the arrival without its film, and places and saves a table", async ({ page }, testInfo) => {
    // Windows with Animation effects off and a phone with Reduce Motion on both answer the planner like this.
    await page.emulateMedia({ reducedMotion: "reduce" });
    const arrivalSeen = await watchTheArrival(page);
    let savedObjects: readonly BatchObjectInput[] = [];
    const add = await openAsVisitor(page, (objects) => { savedObjects = objects; });
    const chairs = await tapTheFloorWithATable(page, testInfo, add);
    // The arrival came, as a still: its film was never in the page.
    expect(await arrivalSeen()).toEqual({ arrival: true, film: false });
    await page.waitForTimeout(pastTheDoubleTapWindow);
    await chairs.getByRole("button", { name: "Table only", exact: true }).tap();
    await expect(chairs).toBeHidden();
    await page.getByRole("button", { name: "Send to Events Team" }).tap();
    await expect.poll(() => savedObjects.length).toBe(2);
    expect(savedObjects.every((object) => object.assetDefinitionId === TABLE_ASSET_ID)).toBe(true);
    expect(savedObjects.some((object) => object.id === MOCK_OBJECT.id)).toBe(true);
  });

  // T-876 probe only, never to be merged: the same watch with motion allowed must see the film, or the case above proves nothing.
  test("T-876 probe: with motion allowed the arrival's film is in the page", async ({ page }) => {
    const arrivalSeen = await watchTheArrival(page);
    const add = await openAsVisitor(page);
    await add.tap();
    expect(await arrivalSeen()).toEqual({ arrival: true, film: true });
  });
});

// T-876 probe only: the planner's arrival under the CPU profiler, from the canvas showing to two seconds after the
// first press, split at the moment the curtain stops covering the first target. Never to be merged.
interface T876Node { readonly id: number; readonly callFrame: { readonly functionName: string; readonly url: string; readonly lineNumber: number }; readonly children?: readonly number[] }
interface T876Profile { readonly nodes: readonly T876Node[]; readonly samples?: readonly number[]; readonly timeDeltas?: readonly number[]; readonly startTime: number; readonly endTime: number }
interface T876Frames { readonly boxes: ReadonlyArray<readonly [number, string]>; readonly events: ReadonlyArray<readonly [number, string]>; readonly long: ReadonlyArray<readonly [number, number]>; readonly canvasAt: number | null }

function t876Windows(profile: T876Profile, startedAtMs: number, liftAtMs: number): unknown {
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const parent = new Map<number, number>();
  for (const node of profile.nodes) for (const child of node.children ?? []) parent.set(child, node.id);
  const label = (node: T876Node): string => {
    const short = node.callFrame.url.split("?")[0]?.split("/").slice(-2).join("/") ?? "";
    return `${node.callFrame.functionName === "" ? "(anonymous)" : node.callFrame.functionName} @ ${short}:${String(node.callFrame.lineNumber + 1)}`;
  };
  const fileOf = (node: T876Node): string => node.callFrame.url === "" ? node.callFrame.functionName : (node.callFrame.url.split("?")[0]?.split("/").slice(-3).join("/") ?? "");
  // The deepest frame of the app's own source on a sample's stack: who asked for the work.
  const owner = (id: number): string => {
    for (let at: number | undefined = id; at !== undefined; at = parent.get(at)) {
      const node = byId.get(at);
      if (node !== undefined && node.callFrame.url.includes("/src/")) return label(node);
    }
    const node = byId.get(id);
    return node === undefined ? "?" : `[no app frame] ${node.callFrame.functionName}`;
  };
  const names = ["covered", "three seconds from the lift", "after that"] as const;
  const windows = names.map(() => ({ ms: 0, self: new Map<string, number>(), files: new Map<string, number>(), owners: new Map<string, number>() }));
  let clock = 0;
  (profile.samples ?? []).forEach((id, index) => {
    const delta = (profile.timeDeltas ?? [])[index] ?? 0;
    clock += delta;
    const pageMs = startedAtMs + clock / 1000;
    const which = pageMs < liftAtMs ? 0 : pageMs < liftAtMs + 3000 ? 1 : 2;
    const node = byId.get(id);
    const into = windows[which];
    if (node === undefined || into === undefined) return;
    into.ms += delta / 1000;
    into.self.set(label(node), (into.self.get(label(node)) ?? 0) + delta / 1000);
    into.files.set(fileOf(node), (into.files.get(fileOf(node)) ?? 0) + delta / 1000);
    into.owners.set(owner(id), (into.owners.get(owner(id)) ?? 0) + delta / 1000);
  });
  const top = (map: Map<string, number>, count: number): ReadonlyArray<readonly [string, number]> =>
    [...map].sort((a, b) => b[1] - a[1]).slice(0, count).map(([name, ms]) => [name, Math.round(ms)] as const);
  return windows.map((into, index) => ({ window: names[index], ms: Math.round(into.ms), self: top(into.self, 22), files: top(into.files, 14), owners: top(into.owners, 18) }));
}

for (const size of [{ name: "desktop", width: 1280, height: 800, first: "More planner tools" }, { name: "phone", width: 320, height: 568, first: "Add" }] as const) {
  test(`T-876 probe: the ${size.name} arrival under the profiler`, async ({ page }, testInfo) => {
    test.setTimeout(150_000);
    await page.setViewportSize({ width: size.width, height: size.height });
    await mockPlannerApis(page);
    await page.goto(`/plan/${CONFIG_ID}`);
    await page.waitForSelector("canvas", { timeout: 30_000 });
    const client = await page.context().newCDPSession(page);
    await client.send("Profiler.enable");
    await client.send("Profiler.setSamplingInterval", { interval: 1000 });
    const startedAtMs = await page.evaluate(() => performance.now());
    await client.send("Profiler.start");
    await page.getByRole("button", { name: size.first, exact: true }).first().click({ timeout: 90_000 });
    await page.waitForTimeout(2000);
    const { profile } = await client.send("Profiler.stop") as unknown as { profile: T876Profile };
    const frames = await page.evaluate(() => (window as unknown as { __t876frames?: T876Frames }).__t876frames ?? null);
    const fs = await import("node:fs");
    fs.writeFileSync(testInfo.outputPath(`t876-arrival-${size.name}.cpuprofile`), JSON.stringify(profile));
    if (frames === null) throw new Error("no page record: run with T876_FRAMES");
    const key = size.first === "Add" ? "add" : "more";
    const press = frames.events.find(([, type]) => type === "pointerdown")?.[0] ?? Number.POSITIVE_INFINITY;
    let liftAtMs = frames.canvasAt ?? 0;
    frames.boxes.forEach(([at, state], index) => {
      const mine = new RegExp(`${key}\\[([^\\]]*)\\]`, "u").exec(state)?.[1] ?? "none";
      if (at <= press && mine !== "none" && !mine.includes("top:itself")) liftAtMs = frames.boxes[index + 1]?.[0] ?? liftAtMs;
    });
    fs.appendFileSync("t876-profile.ndjson", `${JSON.stringify({ size: size.name, startedAtMs, liftAtMs, press, canvasAt: frames.canvasAt, long: frames.long, windows: t876Windows(profile, startedAtMs, liftAtMs) })}\n`);
  });
}
