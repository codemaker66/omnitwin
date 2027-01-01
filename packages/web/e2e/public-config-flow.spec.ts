import { test, expect, type Locator, type Page, type Route } from "@playwright/test";
import { TRADES_HALL_ROOMS } from "@omnitwin/types";
import { captureLaunchOptions } from "./support/capture-launch";
import { keepTheNextUndo } from "./support/placement-notice";
import { waitForCurtainGone } from "./support/plan-bootstrap";

// ---------------------------------------------------------------------------
// E2E: Public configuration flow
//   space picker → config creation → save state → events sheet → enquiry
//
// Selector strategy:
//   - Space cards:        getByTestId("space-card-<slug>")
//   - SaveSendPanel:      getByTestId("save-send-panel")
//   - Enquiry form:       getByTestId("guest-enquiry-form")
//   - Toolbar buttons:    getByRole("button", { name: "…" }) via aria-label
//
// Configuration, venue and enquiry requests use page.route() fixtures; the
// rendered planner and its real controls remain active. API base URL matches
// the VITE_API_URL default.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const VENUE_ID = "e2e-venue-001";
const SPACE_ID = "e2e-space-001";
const CONFIG_ID = "e2e-config-001";

// Keep this file's real R3F canvases sequential without cascading one failure
// into unrelated unrun cases. Each test creates its own page and API fixtures.
test.describe.configure({ mode: "default" });

test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: null });
  });
  await mockSpacePickerApis(page);
});

// ---------------------------------------------------------------------------
// Typed mock fixtures
// ---------------------------------------------------------------------------

interface MockPlacedObject {
  readonly id: string;
  readonly configurationId: string;
  readonly assetDefinitionId: string;
  readonly positionX: string;
  readonly positionY: string;
  readonly positionZ: string;
  readonly rotationX: string;
  readonly rotationY: string;
  readonly rotationZ: string;
  readonly scale: string;
  readonly sortOrder: number;
  readonly metadata: null;
}

/** The planner's own store, as the page's module serves it: enough of it to make a change that has not been saved. */
interface SendEditorModule {
  readonly useEditorStore: {
    getState(): {
      readonly objects: readonly { readonly id: string }[];
      beginHistoryGesture(): symbol | null;
      endHistoryGesture(token: symbol): void;
      updateObject(id: string, patch: { positionX: number }): void;
    };
  };
}

/** How Send's words stand on the page, measured in one browser task. */
interface SendWordsStanding {
  readonly insideTheWindow: boolean;
  /** What is drawn over the words, by name: nothing should be. */
  readonly drawnOver: readonly string[];
  /** What the words lie over that a person presses or reads, by name: nothing should be. */
  readonly liesOver: readonly string[];
  readonly overTheButton: boolean;
  /** The view switch stands a gap above the words: it stepped up by their height and no more. */
  readonly switchJustAbove: boolean;
  /** The Send button's own box, in whole pixels. */
  readonly send: { readonly x: number; readonly y: number; readonly width: number; readonly height: number } | null;
  readonly pressed: { readonly send: boolean; readonly switches: boolean; readonly retry: boolean; readonly cardKey: boolean };
  readonly rise: string;
}

interface MockConfig {
  readonly id: string;
  readonly spaceId: string;
  readonly venueId: string;
  readonly userId: string | null;
  readonly name: string;
  readonly isPublicPreview: boolean;
  readonly revision: number;
  readonly objects: readonly MockPlacedObject[];
}

const MOCK_VENUE = {
  id: VENUE_ID,
  name: "Trades Hall Glasgow",
  slug: "trades-hall-glasgow",
  address: "85 Glassford Street, Glasgow G1 1UH",
  logoUrl: null,
  brandColour: null,
};

// The Grand Hall as production stores it: the registry's recorded row, centred on the origin, so the planner opens
// it as the modelled hall with its arrival (T-773 R3: any other row named "Grand Hall" is a plain room).
const MOCK_SPACE = {
  id: SPACE_ID,
  venueId: VENUE_ID,
  name: "Grand Hall",
  slug: "grand-hall",
  widthM: "21.14",
  lengthM: "10.59",
  heightM: "7",
  floorPlanOutline: [...TRADES_HALL_ROOMS[0].floorPlanOutline],
};

const MOCK_OBJECT: MockPlacedObject = {
  id: "e2e-obj-001",
  configurationId: CONFIG_ID,
  assetDefinitionId: "round-table-6ft",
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

function mockRoundTables(count: number): readonly MockPlacedObject[] {
  return Array.from({ length: count }, (_, i) => ({
    ...MOCK_OBJECT,
    id: `e2e-round-table-${String(i + 1)}`,
    positionX: String(i * 8),
    sortOrder: i,
  }));
}

function mockSeatedRoundTables(tableCount: number, chairsPerTable: number): readonly MockPlacedObject[] {
  const tables = mockRoundTables(tableCount);
  const chairs = Array.from({ length: tableCount * chairsPerTable }, (_, i) => {
    const tableIndex = Math.floor(i / chairsPerTable);
    const seatIndex = i % chairsPerTable;
    const angle = (Math.PI * 2 * seatIndex) / chairsPerTable;
    const tableX = tableIndex * 8;
    return {
      ...MOCK_OBJECT,
      id: `e2e-banquet-chair-${String(i + 1)}`,
      assetDefinitionId: "banquet-chair",
      positionX: (tableX + Math.cos(angle) * 1.45).toFixed(2),
      positionZ: (Math.sin(angle) * 1.45).toFixed(2),
      sortOrder: tableCount + i,
    };
  });
  return [...tables, ...chairs];
}

const MOCK_CONFIG_EMPTY: MockConfig = {
  id: CONFIG_ID,
  spaceId: SPACE_ID,
  venueId: VENUE_ID,
  userId: null,
  name: "My Layout",
  isPublicPreview: true,
  revision: 1,
  objects: [],
};

const MOCK_CONFIG_WITH_OBJECTS: MockConfig = {
  ...MOCK_CONFIG_EMPTY,
  objects: [MOCK_OBJECT],
};

// ---------------------------------------------------------------------------
// Route-mock helpers
// ---------------------------------------------------------------------------

async function mockConfigLoad(page: Page, config: MockConfig = MOCK_CONFIG_EMPTY): Promise<void> {
  await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => {
    void route.fulfill({ json: { data: config } });
  });
}

async function mockSpacePickerApis(page: Page): Promise<void> {
  // As the API answers it: a page of the list and how many there are.
  await page.route(`${API}/venues`, (route) => {
    void route.fulfill({ json: { data: [MOCK_VENUE], meta: { total: 1, limit: 20, offset: 0 } } });
  });
  await page.route(`${API}/venues/${VENUE_ID}`, (route) => {
    void route.fulfill({ json: { data: { ...MOCK_VENUE, spaces: [MOCK_SPACE] } } });
  });
  await page.route(`${API}/venues/${VENUE_ID}/spaces`, (route) => {
    void route.fulfill({ json: [MOCK_SPACE] });
  });
  await page.route(`${API}/venues/${VENUE_ID}/spaces/${SPACE_ID}`, (route) => {
    void route.fulfill({ json: { data: MOCK_SPACE } });
  });
}

/**
 * Wait for the requested configuration to own the interactive planner shell.
 *
 * A visible canvas is not an editor-readiness signal: R3F may replace it while
 * WebGL starts, and the planner deliberately keeps its non-3D controls usable
 * independently of renderer warm-up. The configuration id proves bootstrap
 * completed for the requested draft; the toolbar proves its actions are ready.
 */
async function waitForPlannerReady(page: Page, configId = CONFIG_ID): Promise<void> {
  const plannerShell = page.getByTestId("planner-3d-shell");
  await expect(plannerShell).toHaveAttribute("data-planner-config-id", configId, {
    timeout: 15_000,
  });
  await expect(page.getByRole("toolbar", { name: "Planner tools", exact: true })).toBeVisible({ timeout: 15_000 });
}

async function openPlannerTools(page: Page): Promise<Locator> {
  const toggle = page.getByRole("button", { name: "More planner tools", exact: true });
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const tools = page.getByTestId("planner-toolbar");
  await expect(tools).toBeVisible();
  return tools;
}

async function expectClear(a: Locator, b: Locator, gap = 8): Promise<void> {
  await expectClearPairs([[a, b]], gap);
}

async function expectClearPairs(pairs: readonly (readonly [Locator, Locator])[], gap = 8): Promise<void> {
  const locators = [...new Set(pairs.flatMap(([a, b]) => [a, b]))];
  await Promise.all(locators.map(async (locator) => { await expect(locator).toBeVisible(); }));
  const handles = await Promise.all(locators.map(async (locator) => locator.elementHandle()));
  try {
    const elements = handles.map((handle) => {
      if (handle === null) throw new Error("Visible panels must remain attached");
      return handle;
    });
    const first = elements[0];
    if (first === undefined) throw new Error("At least one clearance pair is required");
    // Keep the exact role/test-id locator identities. Measure every concurrently
    // visible pair in one browser task, so graphics work cannot separate boxes.
    const boxes = await first.evaluate((element, remaining) => [element, ...remaining].map((panel) => {
      const style = getComputedStyle(panel);
      const rect = panel.getBoundingClientRect();
      if (!panel.isConnected || panel.getClientRects().length === 0
        || style.visibility === "hidden" || style.visibility === "collapse"
        || rect.width <= 0 || rect.height <= 0) {
        throw new Error("Visible panels must have nonempty bounds");
      }
      return { x: rect.x, y: rect.y, width: rect.width, height: rect.height };
    }), elements.slice(1));
    expect(boxes).toHaveLength(locators.length);
    for (const [a, b] of pairs) {
      const aBox = boxes[locators.indexOf(a)];
      const bBox = boxes[locators.indexOf(b)];
      if (aBox === undefined || bBox === undefined) throw new Error("Missing panel bounds");
      const clearance = Math.max(
        aBox.x - bBox.x - bBox.width,
        bBox.x - aBox.x - aBox.width,
        aBox.y - bBox.y - bBox.height,
        bBox.y - aBox.y - aBox.height,
      );
      expect(clearance).toBeGreaterThanOrEqual(gap);
    }
  } finally {
    await Promise.all(handles.map(async (handle) => { await handle?.dispose(); }));
  }
}

async function expectPanelCopyContained(panel: Locator, childSelectors: readonly string[]): Promise<void> {
  // Every row still scrolls into the live dock and forces layout. Read its
  // element/text bounds and the panel in the same browser task, avoiding
  // graphics work between separate protocol round trips for the same check.
  const measurements = await panel.evaluate((panelElement, selectors) => selectors.flatMap((selector) => {
    const children = [...panelElement.querySelectorAll(selector)];
    if (children.length === 0) throw new Error(`No panel children match ${selector}`);
    return children.map((element, index) => {
      element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      const style = getComputedStyle(panelElement);
      if (panelElement.getClientRects().length === 0 || style.visibility === "hidden" || style.visibility === "collapse") {
        throw new Error("Panel must have visible bounds");
      }
      const panelBox = panelElement.getBoundingClientRect();
      // A fixed-width child can fit while its text overflows.
      const range = document.createRange();
      range.selectNodeContents(element);
      const rect = element.getBoundingClientRect();
      const text = range.getBoundingClientRect();
      return {
        label: `${selector} [${String(index)}]`,
        panel: { left: panelBox.left, right: panelBox.right, top: panelBox.top, bottom: panelBox.bottom },
        left: Math.min(rect.left, text.left),
        right: Math.max(rect.right, text.right),
        top: Math.min(rect.top, text.top),
        bottom: Math.max(rect.bottom, text.bottom),
      };
    });
  }), childSelectors);
  expect(measurements.length).toBeGreaterThan(0);
  for (const bounds of measurements) {
    expect(bounds.left, bounds.label).toBeGreaterThanOrEqual(bounds.panel.left + 8);
    expect(bounds.right, bounds.label).toBeLessThanOrEqual(bounds.panel.right - 8);
    expect(bounds.top, bounds.label).toBeGreaterThanOrEqual(bounds.panel.top + 8);
    expect(bounds.bottom, bounds.label).toBeLessThanOrEqual(bounds.panel.bottom - 8);
  }
}

// ---------------------------------------------------------------------------
// Space picker — venue landing page
// ---------------------------------------------------------------------------

// Skipped after the rebrand: `/editor` now renders the public LandingPage
// (Trades Hall marketing site) rather than the SpacePicker splash. The
// planner app moved to `/plan`, which auto-creates a Grand Hall config
// and never surfaces SpacePicker on the happy path. SpacePicker itself
// is still in the codebase as a fallback when auto-create fails —
// covered by its unit tests in components/editor/__tests__/SpacePicker.test.ts.
test.describe.skip("Space picker", () => {
  test.beforeEach(async ({ page }) => {
    await mockSpacePickerApis(page);
    await page.goto("/editor");
  });

  test("renders the venue landing page with the venue name", async ({ page }) => {
    await expect(page.getByText("Trades Hall Glasgow").first()).toBeVisible({
      timeout: 5_000,
    });
  });

  test("space cards appear for each venue space returned by the API", async ({ page }) => {
    await expect(page.getByTestId("space-card-grand-hall")).toBeVisible({
      timeout: 5_000,
    });
  });
});

// ---------------------------------------------------------------------------
// Config creation — clicking a space card
// ---------------------------------------------------------------------------

// Also skipped — same reason as "Space picker" above. Clicking a space
// card is the SpacePicker flow which is no longer reached on the happy path.
test.describe.skip("Config creation from space picker", () => {
  test("clicking a space card creates a config and enters the 3D editor", async ({ page }) => {
    await mockSpacePickerApis(page);
    // Mock the POST that creates the config
    await page.route(`${API}/public/configurations`, (route) => {
      void route.fulfill({ status: 201, json: { data: MOCK_CONFIG_EMPTY } });
    });
    // Mock the subsequent GET that loads the new config in the editor
    await mockConfigLoad(page);

    await page.goto("/editor");
    await page.getByTestId("space-card-grand-hall").waitFor({ state: "visible", timeout: 5_000 });
    await page.getByTestId("space-card-grand-hall").click();

    // After config creation the router navigates to /editor/:configId
    await page.waitForURL(`**/plan/${CONFIG_ID}`, { timeout: 10_000 });
    await waitForPlannerReady(page);
    await expect(page.locator("canvas")).toBeVisible();
  });
});

// ---------------------------------------------------------------------------
// Public /plan entry — auto-created blank Grand Hall draft
// ---------------------------------------------------------------------------

test.describe("Grand Hall public blank draft", () => {
  test("opening /plan creates an empty editable hall", async ({ page }) => {
    await mockSpacePickerApis(page);
    await page.route(`${API}/public/configurations`, (route) => {
      void route.fulfill({ status: 201, json: { data: MOCK_CONFIG_EMPTY } });
    });

    await page.goto("/plan");
    await page.waitForURL(`**/plan/${CONFIG_ID}`, { timeout: 10_000 });
    await waitForPlannerReady(page);

    const inspector = page.getByRole("complementary", { name: "Furniture inspector" });
    await expect(inspector).toBeVisible();
    // An empty floor says once where to start, with no zeros (QoL A-15).
    await expect(inspector.getByText("Nothing on the floor yet. Add a table, or lay out for your guests.")).toBeVisible();
    await expect(inspector.locator("dl")).toHaveCount(0);
    await expect(inspector.getByRole("button", { name: "Add a table", exact: true })).toBeEnabled();
    await expect(inspector.getByRole("button", { name: "Lay out tables and seats for your guests", exact: true })).toBeEnabled();
    await expect(page.getByTestId("save-send-panel")).not.toBeAttached();
  });
});

// ---------------------------------------------------------------------------
// Editor with empty config — save state, events sheet, SaveSendPanel gate
// ---------------------------------------------------------------------------

test.describe("Editor with empty config", () => {
  test.beforeEach(async ({ page }) => {
    await mockConfigLoad(page);
    await page.goto(`/plan/${CONFIG_ID}`);
    await waitForPlannerReady(page);
  });

  test("Saved layout action is visible in the editor toolbar", async ({ page }) => {
    const tools = await openPlannerTools(page);
    await expect(tools.getByRole("button", { name: "Layout saved", exact: true })).toBeVisible();
  });

  test("Save action reports pending and saved states for a successful public request", async ({ page }) => {
    let finishSave: (() => void) | undefined;
    const saveGate = new Promise<void>((resolve) => { finishSave = resolve; });
    let saveRequests = 0;
    await page.route(`${API}/public/configurations/${CONFIG_ID}/objects/batch`, async (route) => {
      saveRequests += 1;
      await saveGate;
      await route.fulfill({ json: { data: { objects: [], revision: 2 } } });
    });
    const tools = await openPlannerTools(page);
    try {
      await tools.getByRole("button", { name: "Layout saved", exact: true }).click();
      await expect.poll(() => saveRequests).toBe(1);
      const pending = tools.getByRole("button", { name: /^Saving/ });
      await expect(pending).toBeVisible();
      await expect(pending).toBeDisabled();
    } finally {
      finishSave?.();
    }
    await expect(tools.getByRole("button", { name: "Layout saved", exact: true })).toBeEnabled();
    await expect(page.getByRole("banner", { name: "Room and save status" })
      .getByRole("status")).toHaveText("Layout saved");
  });

  test("Events Sheet button opens the hallkeeper route in a new browser tab", async ({ page }) => {
    // The hallkeeper route is ProtectedRoute-gated. An unauthenticated public
    // editor user clicking "Events Sheet" opens a new tab at /hallkeeper/<id>
    // which immediately redirects to /login. The test verifies the button
    // triggers the navigation; the redirect itself proves route protection.
    //
    // Listen for the more-specific `popup` event on the originating page
    // (window.open from a user gesture) instead of the broader context-level
    // `page` event. The bumped 15s timeout absorbs cold-start variance when
    // the suite runs at full parallelism — the underlying dev server can
    // take noticeably longer to serve the new tab's bundle than 5s under
    // load, even though window.open fires immediately.
    const tools = await openPlannerTools(page);
    const [newPage] = await Promise.all([
      page.waitForEvent("popup", { timeout: 15_000 }),
      tools.getByRole("button", { name: "Events Sheet", exact: true }).click(),
    ]);
    // Initial URL targets hallkeeper; guard then redirects to /login.
    await newPage.waitForURL(/\/(hallkeeper|login)/, { timeout: 10_000 });
    expect(newPage.url()).toMatch(/\/(hallkeeper|login)/);
    await newPage.close();
  });

  test("SaveSendPanel is not in the DOM when the config has no placed objects", async ({ page }) => {
    // SaveSendPanel renders null when objects.length === 0 or configId === null.
    // With an empty config, it is never attached.
    await expect(page.getByTestId("save-send-panel")).not.toBeAttached();
  });
});

// ---------------------------------------------------------------------------
// Editor with objects loaded — SaveSendPanel + guest enquiry flow
// ---------------------------------------------------------------------------

// Use the existing native GL capture profile for this render-heavy UI group.
// Linux software qualification uses llvmpipe; default SwiftShader exceeded
// the unchanged 30 s budget for 162 objects and two full-page receipts.
const placedObjectsTest = test.extend({ launchOptions: captureLaunchOptions });

placedObjectsTest.describe("Editor with placed objects", () => {
  placedObjectsTest.beforeEach(async ({ page }) => {
    // The planner at rest: the Grand Assembly, which plays a furnished Grand Hall layout the first time it opens
    // on a device with the chrome stepped back (grand-assembly.spec.ts), is turned off on this one (flag.ts).
    await page.addInitScript(() => { window.localStorage.setItem("venviewer.assembly", "off"); });
    await mockConfigLoad(page, MOCK_CONFIG_WITH_OBJECTS);
  });

  // The Grand Hall welcome opens when the room itself has loaded, a moment
  // after the planner shell and its tools render (T-654). An Escape pressed in
  // that gap reached no dialog, and the welcome then stayed until the room's
  // capture failed, past the 5 s check on CI's software renderer. Hold the
  // capture tiles, which this fixture does not serve, so that the welcome can
  // close only by the Escape under test; then fail them, as before.
  const grandHallTile = (url: URL): boolean => url.pathname.startsWith("/splats/trades-hall/grand-hall/");

  async function openPlacedLayout(page: Page, search = ""): Promise<void> {
    const heldTiles: Route[] = [];
    await page.route(grandHallTile, (route) => { heldTiles.push(route); });
    await page.goto(`/plan/${CONFIG_ID}${search}`);
    await waitForPlannerReady(page);
    // It takes over from the arrival's curtain, which stands until the room has drawn: up to 16 s on a slow machine.
    await waitForCurtainGone(page);
    // The welcome explicitly supports native Escape to enter while the room loads.
    const welcome = page.getByRole("dialog", { name: "Opening the Grand Hall", exact: true });
    await expect(welcome).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(welcome).not.toBeVisible();
    await page.unroute(grandHallTile);
    await Promise.all(heldTiles.map(async (route) => { await route.abort(); }));
  }

  placedObjectsTest("SaveSendPanel becomes visible when the loaded config has placed objects", async ({ page }) => {
    await openPlacedLayout(page);
    await expect(page.getByTestId("save-send-panel")).toBeVisible({ timeout: 5_000 });
    await expect(
      page.getByRole("button", { name: "Send to Events Team" }),
    ).toBeVisible();
  });

  // A table taken away by mistake, on a desk (T-906). The line that says what went carries a key, Undo, and a key
  // takes a pointer: so the line reads where the command deck, the hall's view bar and the room's caption stand and
  // stands clear above them, and in a narrow window between the side columns, which are drawn over the room. The
  // browser lays the page out, so it is held here and not in a component case.
  placedObjectsTest("a table removed on a desk is told of clear of the planner's bars and columns, in a narrow window too, and the Undo beside it puts the table back", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 700 });
    // The planner saves by itself after each change. A save that fails says so over the deck's keys in a narrow
    // window, and a slow machine gets as far as that before the second press on Delete: here they go through.
    let revision = MOCK_CONFIG_WITH_OBJECTS.revision;
    await page.route(`${API}/public/configurations/${CONFIG_ID}/objects/batch`, (route) => {
      const { objects } = route.request().postDataJSON() as { readonly objects: readonly unknown[] };
      revision += 1;
      void route.fulfill({ json: { data: { objects: objects.map(() => MOCK_OBJECT), revision } } });
    });
    await openPlacedLayout(page);
    const pieces = (): Promise<number> => page.evaluate(async () => {
      const editor = await import("/src/stores/editor-store.ts") as { readonly useEditorStore: { getState(): { readonly objects: readonly unknown[] } } };
      return editor.useEditorStore.getState().objects.length;
    });
    const deck = page.getByRole("region", { name: "Planner command deck" });
    // The table is chosen through the planner's own stores, as a click on it chooses it, and removed by the deck.
    // Named first where a name is given, as the inspector names it: a long name makes a long line.
    const removeTheTable = async (named?: string): Promise<void> => {
      await page.evaluate(async (name) => {
        const editor = await import("/src/stores/editor-store.ts") as { readonly useEditorStore: { getState(): { readonly objects: readonly { readonly id: string }[] } } };
        const selection = await import("/src/stores/selection-store.ts") as { readonly useSelectionStore: { getState(): { select(id: string): void } } };
        const placement = await import("/src/stores/placement-store.ts") as { readonly usePlacementStore: { getState(): { setItemLabel(id: string, label: string): void } } };
        const table = editor.useEditorStore.getState().objects[0];
        if (table === undefined) throw new Error("the layout holds no piece to choose");
        if (name !== undefined) placement.usePlacementStore.getState().setItemLabel(table.id, name);
        selection.useSelectionStore.getState().select(table.id);
      }, named);
      await keepTheNextUndo(page);
      await deck.getByTestId("planner-command-action-delete").click();
      expect(await pieces()).toBe(0);
    };
    const line = page.getByTestId("placement-notice");
    const undo = line.getByRole("button", { name: "Undo", exact: true });
    // Where the line stands, measured in one look.
    const stands = (): Promise<Readonly<Record<string, boolean>>> => line.evaluate(async (said) => {
      await Promise.allSettled(said.getAnimations().map((animation) => animation.finished));
      const box = said.getBoundingClientRect();
      const key = said.querySelector("button");
      const keyBox = key?.getBoundingClientRect();
      // Five points across the key: each must be the key itself.
      const onTheKey = keyBox === undefined || key === null ? [] : [0.1, 0.3, 0.5, 0.7, 0.9].map((across) => {
        const hit = document.elementFromPoint(keyBox.left + keyBox.width * across, keyBox.top + keyBox.height / 2);
        return hit !== null && (hit === key || key.contains(hit));
      });
      // And five across the words: nothing may be drawn over them.
      const words = said.querySelector("span");
      const wordsBox = words?.getBoundingClientRect();
      const wordsOnTop = wordsBox === undefined || words === null ? [] : [0.04, 0.27, 0.5, 0.73, 0.96].map((across) => {
        const own = said.style.pointerEvents;
        said.style.pointerEvents = "auto";
        const hit = document.elementFromPoint(wordsBox.left + wordsBox.width * across, wordsBox.top + wordsBox.height / 2);
        said.style.pointerEvents = own;
        return hit !== null && said.contains(hit);
      });
      const meets = (selector: string): boolean => [...document.querySelectorAll(selector)].some((other) => {
        const at = other.getBoundingClientRect();
        return at.width > 0 && at.height > 0 && at.left < box.right && at.right > box.left && at.top < box.bottom && at.bottom > box.top;
      });
      return {
        insideTheWindow: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
        keyTakesAPress: onTheKey.length === 5 && onTheKey.every(Boolean),
        keyIsWhole: keyBox !== undefined && keyBox.width >= 44 && keyBox.height >= 44,
        wordsAreOnTop: wordsOnTop.length === 5 && wordsOnTop.every(Boolean),
        overTheDeck: meets(".planner-command-deck"),
        overTheViewBar: meets(".reference-layer-controls"),
        overTheCaption: meets(".room-resolve-caption[data-visible='true']"),
        overAColumn: meets(".reference-left-dock, .reference-inspector-dock, .cockpit-panel, .lens-panel, .cockpit-truth, .reference-view-switch, [data-testid='save-send-panel']"),
      };
    });
    const CLEAR = { insideTheWindow: true, keyTakesAPress: true, keyIsWhole: true, wordsAreOnTop: true, overTheDeck: false, overTheViewBar: false, overTheCaption: false, overAColumn: false };

    await removeTheTable();
    await expect(line.locator("span")).toHaveText(/^Removed \S/u);
    // A pointer on the key holds the line for as long as it is looked at.
    await undo.hover();
    expect(await stands()).toEqual(CLEAR);
    await expectClear(line, deck, 4);
    // The key takes the removal back: the table is in the layout again, and the line has gone.
    await undo.click();
    await expect(line).toHaveCount(0);
    expect(await pieces()).toBe(1);

    // Half a small laptop's screen: the side columns reach over the middle of the room, and the line is longer than
    // the room between them, so its words wrap.
    await page.setViewportSize({ width: 700, height: 600 });
    await removeTheTable("The top table by the tall windows");
    await expect(line.locator("span")).toHaveText("Removed The top table by the tall windows");
    await undo.hover();
    expect(await stands()).toEqual(CLEAR);
    // From the keyboard: the key takes Enter, and as it goes with its line the keyboard goes to the deck's own Undo
    // or, with nothing left to undo, to Redo beside it, not to the bare page.
    await undo.focus();
    await page.keyboard.press("Enter");
    await expect(line).toHaveCount(0);
    expect(await pieces()).toBe(1);
    await expect.poll(() => page.evaluate(() => document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName ?? null)).toMatch(/^planner-command-action-(undo|redo)$/u);
  });

  placedObjectsTest("SaveSendPanel clears the cockpit Truth Mode rail", async ({ page }) => {
    await openPlacedLayout(page);
    const sendPanel = page.getByTestId("save-send-panel");
    const truthRail = page.getByTestId("cockpit-truth-rail");

    await expect(sendPanel).toBeVisible({ timeout: 5_000 });
    const tools = await openPlannerTools(page);
    await tools.getByText("Recorded evidence", { exact: true }).click();
    await expect(truthRail).toBeVisible();
    await truthRail.scrollIntoViewIfNeeded();
    await expectClear(sendPanel, truthRail);
    await expect(truthRail).toContainText("human review required");
  });

  placedObjectsTest("Layout evidence keeps long recommendation copy inside the panel", async ({ page }) => {
    await page.setViewportSize({ width: 1493, height: 1053 });
    await mockConfigLoad(page, { ...MOCK_CONFIG_EMPTY, objects: mockSeatedRoundTables(18, 8) });
    // The Evidence panel's layout is under test, not who may open it: with
    // lensesByRole on, an anonymous visitor sees four lenses, Evidence not one.
    await openPlacedLayout(page, "?pf=-lensesByRole");
    await page.getByRole("navigation", { name: "Planner lenses" })
      .getByRole("button", { name: "Evidence", exact: true }).click();
    const panel = page.getByTestId("evidence-lens-panel");
    await expect(panel).toBeVisible();
    const recommendations = panel.locator('[data-testid^="evidence-check-"] .lens-panel__row-meta');
    await expect(recommendations).not.toHaveCount(0);
    const copy = await recommendations.allTextContents();
    expect(copy.some((text) => text.length > 100)).toBe(true);
    await expectPanelCopyContained(panel, ['[data-testid^="evidence-check-"] .lens-panel__row-meta', ".lens-panel__footer"]);
    // No pass chip and no foreign code: the footer names whose document decides.
    await expect(panel.locator(".lens-panel__footer")).toContainText("fire risk assessment");
  });

  placedObjectsTest("Plan navigation and capacity controls clear the view mode and command deck", async ({ page }, testInfo) => {
    await page.setViewportSize({ width: 1493, height: 1053 });
    await mockConfigLoad(page, { ...MOCK_CONFIG_EMPTY, objects: mockSeatedRoundTables(18, 8) });
    await openPlacedLayout(page);

    // Navigation and recorded evidence live in the Design lens's disclosure.
    // They are embedded in its scrolling menu, not floating over capacity.
    const tools = await openPlannerTools(page);
    await tools.getByText("Plan navigation", { exact: true }).click();
    const minimap = page.getByTestId("cockpit-minimap-embedded");
    await expect(minimap.getByRole("complementary", { name: "Plan view minimap" })).toBeVisible();
    await minimap.scrollIntoViewIfNeeded();
    const viewMode = page.getByRole("group", { name: "View mode", exact: true });
    // A signed-out visitor with no event link has no schedule card to clear.
    await expect(page.getByRole("contentinfo", { name: "Your event schedule" })).toHaveCount(0);
    const commandDeck = page.getByRole("region", { name: "Planner command deck" });
    await expectClearPairs([[tools, viewMode], [tools, commandDeck]]);
    await tools.getByText("Recorded evidence", { exact: true }).click();
    const truth = page.getByTestId("cockpit-truth-rail");
    await truth.scrollIntoViewIfNeeded();
    await expect(truth).toBeVisible();
    await expectClear(minimap, truth);
    await expect(page.getByTestId("truth-mode-indicator")).not.toBeAttached();
    await testInfo.attach("plan-navigation-and-evidence", {
      body: await page.screenshot({ path: testInfo.outputPath("plan-navigation-and-evidence.png") }),
      contentType: "image/png",
    });

    await page.getByRole("button", { name: "More planner tools", exact: true }).click();
    await expect(tools).not.toBeAttached();
    await page.getByRole("navigation", { name: "Planner lenses" })
      .getByRole("button", { name: "Guests", exact: true }).click();
    const capacity = page.getByTestId("guests-lens-panel");
    await expect(capacity).toBeVisible();
    const seats = capacity.locator(".lens-panel__metric").filter({ hasText: "Seats placed" });
    await expect(seats.locator(".lens-panel__metric-value")).toHaveText("144");
    await expectClearPairs([[capacity, commandDeck], [capacity, viewMode]]);
    await expectPanelCopyContained(capacity, [".lens-panel__metric", ".lens-panel__footer"]);
    await expect(capacity.locator(".lens-panel__footer")).toContainText("confirmed by the events team");
    await testInfo.attach("capacity-controls-clear", {
      body: await page.screenshot({ path: testInfo.outputPath("capacity-controls-clear.png") }),
      contentType: "image/png",
    });
  });

  placedObjectsTest("Send to Events Team button opens the guest enquiry form", async ({ page }) => {
    await openPlacedLayout(page);
    // flushAutoSave + thumbnail upload are best-effort — mock both so the
    // modal is not blocked by network errors in the test.
    await page.route(
      `${API}/public/configurations/${CONFIG_ID}/objects/batch`,
      (route) => { void route.fulfill({ json: { data: { objects: [MOCK_OBJECT], revision: 2 } } }); },
    );
    await page.route(
      `${API}/public/configurations/${CONFIG_ID}/thumbnail`,
      (route) => { void route.fulfill({ json: { data: MOCK_CONFIG_WITH_OBJECTS } }); },
    );

    await page.getByRole("button", { name: "Send to Events Team" }).click();
    await expect(page.getByTestId("guest-enquiry-form")).toBeVisible({ timeout: 8_000 });
  });

  // Send's answer when the layout cannot go (T-884). In the desk's corner the words stand over the button, at its
  // width, and the switch above steps up for them. Under the button is the foot of the window, which is shared: the
  // planner's own notice of the failed save stands there, and so does the schedule card of a visitor who came by an
  // event link. Words kept under the button met both at this width. No component case has a layout to show any of
  // it, so it is held here: nothing is drawn over the words, they lie over nothing a person presses or reads, the
  // button has not moved, the switch stands just above them, and every control beside them still takes a press, with
  // the schedule card folded and then open. A second press is then held open: nothing moves while it is tried.
  placedObjectsTest("a layout that could not be sent says why over the Send button, clear of the view switch, the save notice and the schedule card", async ({ page }) => {
    await page.setViewportSize({ width: 1100, height: 700 });
    let saves: "refused" | "held" | "taken" = "refused";
    let letTheSaveAnswer: () => void = () => undefined;
    const heldBack = new Promise<void>((answer) => { letTheSaveAnswer = answer; });
    await page.route(`${API}/public/configurations/${CONFIG_ID}/objects/batch`, async (route) => {
      if (saves === "refused") { await route.fulfill({ status: 503, json: { error: "The server could not save the layout.", code: "SERVICE_UNAVAILABLE" } }); return; }
      if (saves === "held") await heldBack;
      await route.fulfill({ json: { data: { objects: [MOCK_OBJECT], revision: 2 } } });
    });
    await page.route(`${API}/public/configurations/${CONFIG_ID}/thumbnail`, (route) => { void route.fulfill({ json: { data: MOCK_CONFIG_WITH_OBJECTS } }); });
    await openPlacedLayout(page, "?eventId=e2e-event-001");
    const card = page.getByRole("contentinfo", { name: "Your event schedule" });
    await expect(card).toBeVisible();

    // A change that has not been saved: the move a drag ends in, made through the planner's own store.
    await page.evaluate(async () => {
      const editor = await import("/src/stores/editor-store.ts") as SendEditorModule;
      const state = editor.useEditorStore.getState();
      const table = state.objects[0];
      if (table === undefined) throw new Error("the layout holds no piece to move");
      const gesture = state.beginHistoryGesture();
      state.updateObject(table.id, { positionX: 1.5 });
      if (gesture !== null) editor.useEditorStore.getState().endHistoryGesture(gesture);
    });

    const panel = page.getByTestId("save-send-panel");
    const send = panel.getByRole("button", { name: "Send to Events Team" });
    const said = panel.getByRole("alert");
    await expect(said).toHaveText("");
    const sendWas = await send.boundingBox();
    await send.click();
    await expect(said).toHaveText("Not sent: your latest changes did not save. Send again to try once more.");
    await expect(page.getByTestId("guest-enquiry-form")).toHaveCount(0);
    const notice = page.getByRole("status").filter({ hasText: "Couldn't save" });
    await expect(notice).toBeVisible();
    const viewMode = page.getByRole("group", { name: "View mode", exact: true });
    // The panel over the switch: it is there in the Design lens whether or not a piece is chosen.
    const inspector = page.locator(".reference-inspector-dock");

    /** Where the words stand, what is on the screen across them, what they lie over, and what beside them still takes a press. */
    const standing = (): Promise<SendWordsStanding> => said.evaluate((words) => {
      const box = words.getBoundingClientRect();
      // Fifteen points: on three lines down the words, at both edges (2 px in), the quarters and the middle.
      const across = [box.left + 2, box.left + box.width * 0.25, box.left + box.width * 0.5, box.left + box.width * 0.75, box.right - 2];
      const points = [0.2, 0.5, 0.8].flatMap((down) => across.map((x) => ({ x, y: box.top + box.height * down })));
      const named = (one: Element): string => one.getAttribute("data-testid") ?? one.getAttribute("aria-label") ?? `${one.tagName.toLowerCase()}.${(one.getAttribute("class") ?? "").slice(0, 40)}`;
      const drawnOver = points.map(({ x, y }) => document.elementFromPoint(x, y)).filter((one) => one === null || (one !== words && !words.contains(one))).map((one) => (one === null ? "nothing" : named(one)));
      const read = "button, a[href], input, select, textarea, summary, [role='status'], [role='alert'], [role='group'], [role='contentinfo'], .reference-inspector-dock, .lens-panel, .cockpit-panel, .cockpit-truth, .reference-layer-controls";
      const liesOver = points.flatMap(({ x, y }) => {
        const stack = document.elementsFromPoint(x, y);
        return stack.slice(stack.findIndex((one) => one === words || words.contains(one)) + 1);
      }).filter((one) => !one.contains(words) && one.closest(read) !== null).map(named);
      const takesAPress = (one: Element | null): boolean => {
        if (one === null) return false;
        const at = one.getBoundingClientRect();
        const hit = document.elementFromPoint(at.left + at.width / 2, at.top + at.height / 2);
        return at.width > 0 && at.height > 0 && hit !== null && (hit === one || one.contains(hit));
      };
      const button = words.parentElement?.querySelector("button") ?? null;
      const switches = [...document.querySelectorAll("[role='group'][aria-label='View mode'] button")];
      const status = [...document.querySelectorAll("[role='status']")].find((one) => (one.textContent ?? "").includes("Couldn't save")) ?? null;
      const cardKey = document.querySelector("footer[aria-label='Your event schedule'] button[aria-expanded]");
      const sendBox = button?.getBoundingClientRect() ?? null;
      const switchFoot = switches.length === 0 ? null : Math.max(...switches.map((one) => one.getBoundingClientRect().bottom));
      return {
        insideTheWindow: box.left >= 0 && box.top >= 0 && box.right <= innerWidth && box.bottom <= innerHeight,
        drawnOver: [...new Set(drawnOver)],
        liesOver: [...new Set(liesOver)],
        overTheButton: sendBox !== null && box.bottom <= sendBox.top && Math.abs(box.left - sendBox.left) <= 1 && Math.abs(box.right - sendBox.right) <= 1,
        // The switch has stepped up by the words' height and no more: it stands a gap above them.
        switchJustAbove: switchFoot !== null && box.top - switchFoot > 0 && box.top - switchFoot <= 16,
        send: sendBox === null ? null : { x: Math.round(sendBox.x), y: Math.round(sendBox.y), width: Math.round(sendBox.width), height: Math.round(sendBox.height) },
        pressed: {
          send: takesAPress(button),
          switches: switches.length === 2 && switches.every(takesAPress),
          retry: takesAPress(status?.querySelector("button") ?? null),
          cardKey: takesAPress(cardKey),
        },
        rise: document.documentElement.style.getPropertyValue("--send-words-rise"),
      };
    });
    const whole = { insideTheWindow: true, drawnOver: [], liesOver: [], overTheButton: true, switchJustAbove: true, pressed: { send: true, switches: true, retry: true, cardKey: true } };
    if (sendWas === null) throw new Error("The Send button has no box");
    const whereSendWas = { x: Math.round(sendWas.x), y: Math.round(sendWas.y), width: Math.round(sendWas.width), height: Math.round(sendWas.height) };

    // The schedule card folded, as it opens on a desk. The button is where it was pressed.
    await expect(card.getByRole("button", { name: "Show event schedule" })).toBeVisible();
    const folded = await standing();
    expect(folded).toEqual({ ...whole, send: whereSendWas, rise: expect.stringMatching(/^\d+px$/u) });
    await expectClearPairs([[said, viewMode], [said, notice], [said, card]], 6);
    await expectClear(viewMode, inspector, 4);

    // And open: the button and its words stand above the card, as the switch does.
    await card.getByRole("button", { name: "Show event schedule" }).click();
    await expect(card.getByRole("button", { name: "Hide event schedule" })).toBeVisible();
    const open = await standing();
    expect(open).toEqual({ ...whole, send: { ...whereSendWas, y: open.send?.y }, rise: folded.rise });
    await expectClearPairs([[said, viewMode], [said, card]], 6);
    await expectClear(viewMode, inspector, 4);

    // Sent again, as the words ask, with the save's answer held back. The words go with the press; the room made
    // for them does not, so the switch stays where it is, and the button keeps its foot, while it is tried.
    const switchWas = await viewMode.boundingBox();
    saves = "held";
    await send.click();
    await expect(send).toHaveAttribute("aria-busy", "true");
    await expect(said).toHaveText("");
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--send-words-rise"))).toBe(folded.rise);
    expect(await viewMode.boundingBox()).toEqual(switchWas);
    // The button keeps its foot. It is a little taller while it shows that it is working, and grows upward.
    const sendNow = await send.boundingBox();
    if (sendNow === null || open.send === null) throw new Error("The Send button has no box");
    expect(Math.abs(sendNow.y + sendNow.height - (open.send.y + open.send.height))).toBeLessThanOrEqual(1.5);

    // Once the save gets through, the press sends: the form opens, and the switch steps back down.
    saves = "taken";
    letTheSaveAnswer();
    await expect(page.getByTestId("guest-enquiry-form")).toBeVisible({ timeout: 8_000 });
    await expect(said).toHaveText("");
    expect(await page.evaluate(() => document.documentElement.style.getPropertyValue("--send-words-rise"))).toBe("");
  });

  placedObjectsTest("submitting the enquiry with a valid email shows the success state", async ({ page }) => {
    await openPlacedLayout(page);
    await page.route(
      `${API}/public/configurations/${CONFIG_ID}/objects/batch`,
      (route) => { void route.fulfill({ json: { data: { objects: [MOCK_OBJECT], revision: 2 } } }); },
    );
    await page.route(
      `${API}/public/configurations/${CONFIG_ID}/thumbnail`,
      (route) => { void route.fulfill({ json: { data: MOCK_CONFIG_WITH_OBJECTS } }); },
    );
    await page.route(
      `${API}/public/enquiries`,
      (route) => { void route.fulfill({ json: { enquiryId: "e2e-enq-001", message: "Enquiry received" } }); },
    );

    // Open the enquiry modal
    await page.getByRole("button", { name: "Send to Events Team" }).click();
    await page.getByTestId("guest-enquiry-form").waitFor({ state: "visible", timeout: 8_000 });

    // Fill the required email field and submit
    await page.locator("#ge-email").fill("test@example.com");
    await page
      .getByTestId("guest-enquiry-form")
      .getByRole("button", { name: "Send to Events Team" })
      .click();

    // Success state renders with this heading when no name was entered
    await expect(
      page.getByRole("heading", { name: "Layout sent" }),
    ).toBeVisible({ timeout: 5_000 });
  });
});
