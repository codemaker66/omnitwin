import { test, expect, type Page, type Locator } from "@playwright/test";

import type { Space, VenueDetail } from "../src/api/spaces.js";
import { waitForCurtainGone } from "./support/plan-bootstrap.js";

const API = "http://localhost:3001";
const CONFIG_ID = "e2e-config-001";

function addFurniture(page: Page): Locator {
  return page.getByTestId("reference-scene-outliner").getByRole("button", { name: "Add furniture", exact: true });
}

/**
 * Opens the furniture catalogue and waits until it has finished sliding in.
 *
 * The panel slides in from the left over about half a second and its rows follow it, so neither is where
 * it will be until those animations have ended. A place read before then is one the row has already left,
 * and a press taken from it lands beside the row. Waiting for the panel's own animations is waiting for
 * what the press needs, however quickly or slowly the machine draws.
 */
async function openSettledCatalogue(page: Page): Promise<Locator> {
  await addFurniture(page).click();
  const panel = page.getByTestId("furniture-panel");
  await panel.waitFor({ state: "visible" });
  await panel.evaluate(async (element) => {
    // An animation that never ends (a pulse, a shimmer) has nothing to wait for.
    const ending = element.getAnimations({ subtree: true }).filter((animation) => animation.effect?.getComputedTiming().endTime !== Infinity);
    await Promise.all(ending.map(async (animation) => {
      await animation.finished.catch(() => undefined);
    }));
  });
  return panel;
}

async function openMoreTools(page: Page): Promise<void> {
  const trigger = page.getByRole("button", { name: "More planner tools" });
  await expect(trigger).toBeVisible();
  if (await trigger.getAttribute("aria-expanded") !== "true") await trigger.click();
  await expect(page.getByTestId("planner-toolbar")).toBeVisible();
}

async function expectSeparate(first: Locator, second: Locator): Promise<void> {
  await expect.poll(async () => {
  const a = await first.boundingBox();
  const b = await second.boundingBox();
  expect(a).not.toBeNull();
  expect(b).not.toBeNull();
  if (a === null || b === null) return false;
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width <= 1 || height <= 1;
  }, { message: "planner controls must settle clear of room identity" }).toBe(true);
}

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

// ---------------------------------------------------------------------------
// E2E: Public editor — the core guest-facing experience
//
// Stable selector strategy:
//   - Toolbar buttons: getByRole("button", { name: "…" }) via aria-label on ToolBtn
//   - Furniture panel: getByTestId("furniture-panel")
//   - Catalogue items: getByText("…") scoped within the furniture panel
//
// These tests do not require authentication (anonymous editor path).
// ---------------------------------------------------------------------------

/** The API stand-ins the editor's layout opens against: its venue, its room, the layout and the evidence summary. */
async function routeTheLayout(page: Page): Promise<void> {
  const space: Space = {
    id: "e2e-space-001", venueId: "e2e-venue-001", name: "Test room", slug: "test-room",
    widthM: "20", lengthM: "15", heightM: "6", floorPlanOutline: [],
  };
  const venue: VenueDetail = {
    id: "e2e-venue-001", name: "Test venue", slug: "test-venue", address: "Test address",
    logoUrl: null, brandColour: null, spaces: [space],
  };
  await page.route(`${API}/venues/e2e-venue-001`, (route) => route.fulfill({ json: { data: venue } }));
  await page.route(`${API}/venues/e2e-venue-001/spaces/e2e-space-001`, (route) => route.fulfill({ json: { data: space } }));
  // Navigate directly to /editor/:configId (bypasses SpacePicker, which
  // requires a live API for venue/space data). Mock the config-load call
  // so the 3D editor mounts without a real backend.
  await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => {
    void route.fulfill({
      json: {
        data: {
          id: CONFIG_ID,
          spaceId: "e2e-space-001",
          venueId: "e2e-venue-001",
          userId: null,
          name: "Test Layout",
          isPublicPreview: true,
          revision: 1,
          objects: [],
        },
      },
    });
  });
  await page.route(`${API}/assets/runtime-packages/latest*`, (route) => {
    void route.fulfill({ json: { data: null } });
  });
  await page.route(`${API}/truth-mode/summary*`, (route) => {
    void route.fulfill({ json: { data: TRUTH_MODE_SUMMARY_FIXTURE } });
  });
}

test.describe("Public Editor", () => {
  test.beforeEach(async ({ page }) => {
    await routeTheLayout(page);
    await page.goto(`/plan/${CONFIG_ID}`);
    // Wait for the R3F canvas to mount before every test
    await page.waitForSelector("canvas", { timeout: 15_000 });
  });

  // ---------------------------------------------------------------------------
  // Canvas
  // ---------------------------------------------------------------------------

  test("page loads with a visible WebGL canvas", async ({ page }) => {
    await expect(page.locator("canvas")).toBeVisible();
  });

  test("desktop planner exposes room identity, save state and recorded evidence", async ({ page }) => {
    const statusHeader = page.getByRole("banner", { name: "Room and save status" });
    await expect(statusHeader).toBeVisible({ timeout: 5_000 });
    await expect(statusHeader).toContainText("Test venue");
    await expect(statusHeader).toContainText("Test room");
    await expect(statusHeader.getByRole("status")).toHaveText("Layout saved");
    await openMoreTools(page);
    await page.getByText("Recorded evidence", { exact: true }).click();
    await expect(page.getByTestId("cockpit-truth-rail")).toContainText(/human review required/i);
    await page.getByRole("button", { name: "More planner tools" }).click();
    const commandDeck = page.getByTestId("planner-command-deck");
    await expect(commandDeck).toBeVisible({ timeout: 5_000 });
    await expect(commandDeck.getByRole("button", { name: "Open furniture command" })).toBeVisible();
    await addFurniture(page).click();
    const furniturePanel = page.getByTestId("furniture-panel");
    await expect(furniturePanel).toBeVisible({ timeout: 5_000 });
    await expectSeparate(statusHeader, furniturePanel);
  });

  test("desktop tool disclosure clears the room header and main tool pill", async ({ page }) => {
    const statusHeader = page.getByRole("banner", { name: "Room and save status" });
    await openMoreTools(page);
    const toolbar = page.getByTestId("planner-toolbar");
    await expectSeparate(statusHeader, toolbar);
    await expectSeparate(page.getByTestId("planner-tool-pill"), toolbar);
    await expect(toolbar.getByRole("button", { name: "Select & Move" })).toBeVisible();
  });

  // ---------------------------------------------------------------------------
  // Toolbar presence
  // ---------------------------------------------------------------------------

  test("all core toolbar buttons are present", async ({ page }) => {
    await openMoreTools(page);
    // Each ToolBtn renders a <button aria-label={label} …>. Verifying these
    // labels exist ensures the toolbox mounted and aria attributes are wired.
    // Scoped to the toolbar: the command deck also exposes Undo/Redo, so a
    // page-wide role query would be ambiguous under strict mode.
    const toolbar = page.getByTestId("planner-toolbar");
    await Promise.all(
      [
        "Select & Move",
        "Add Furniture",
        "Rotate",
        "Delete",
        "Undo",
        "Redo",
        "Camera Views",
        "Draw",
        "Grid Snap",
        "Show All Walls",
        "Events Sheet",
      ].map((name) => expect(toolbar.getByRole("button", { name })).toBeVisible()),
    );
    await expect(toolbar.getByRole("button", { name: "Layout saved", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Toggle wall visibility panel" })).toHaveCount(0);
  });

  // ---------------------------------------------------------------------------
  // Furniture catalogue panel
  // ---------------------------------------------------------------------------

  test("clicking Add Furniture opens the catalogue panel", async ({ page }) => {
    await addFurniture(page).click();
    await expect(page.getByTestId("furniture-panel")).toBeVisible({ timeout: 5_000 });
  });

  test("laser diagram tool draws persisted floor markup", async ({ page }) => {
    await page.getByRole("button", { name: "Draw on the floor" }).click();
    const panel = page.getByTestId("markup-panel");
    await expect(panel).toBeVisible({ timeout: 5_000 });
    await expect(panel).toContainText("Routes, staging notes, and camera marks.");
    await expect(page.getByText("Click to add furniture")).toHaveCount(0);

    const canvasBox = await page.locator("canvas").boundingBox();
    expect(canvasBox).not.toBeNull();
    if (canvasBox === null) return;

    // Stay in the exposed floor corridor between the floating plan and
    // intelligence panels. The previous coordinates landed beneath cockpit
    // chrome after the desktop planner redesign, so the canvas never received
    // the pointer sequence.
    const startX = canvasBox.x + canvasBox.width * 0.61;
    const startY = canvasBox.y + canvasBox.height * 0.4;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 48, startY + 24, { steps: 8 });
    await page.mouse.up();

    await expect.poll(async () => page.evaluate(() => {
      const raw = window.localStorage.getItem("venviewer:planner-markup:v1:e2e-config-001");
      if (raw === null) return 0;
      const parsed = JSON.parse(raw) as { readonly strokes?: readonly unknown[] };
      return parsed.strokes?.length ?? 0;
    })).toBeGreaterThan(0);

    await panel.getByRole("button", { name: "Undo" }).click();
    await expect.poll(async () => page.evaluate(() => {
      const raw = window.localStorage.getItem("venviewer:planner-markup:v1:e2e-config-001");
      if (raw === null) return 0;
      const parsed = JSON.parse(raw) as { readonly strokes?: readonly unknown[] };
      return parsed.strokes?.length ?? 0;
    })).toBe(0);
  });

  test("furniture catalogue lists Round Table", async ({ page }) => {
    await addFurniture(page).click();
    const panel = page.getByTestId("furniture-panel");
    await panel.waitFor({ state: "visible" });
    await expect(panel.getByTestId("catalogue-item-round-table-6ft")).toBeVisible({ timeout: 5_000 });
  });

  test("furniture catalogue exposes section jumps without deep scrolling", async ({ page }) => {
    await addFurniture(page).click();
    const panel = page.getByTestId("furniture-panel");
    await panel.waitFor({ state: "visible" });

    await expect(panel.getByTestId("catalogue-workflow-cards")).toBeVisible();
    await expect(panel.getByText("Build the room")).toBeVisible();
    const sectionJumps = panel.locator('[data-testid^="catalogue-section-jump-"]');
    await expect.poll(async () => sectionJumps.count()).toBeGreaterThan(5);
    await expect(panel.getByTestId("catalogue-section-jump-table")).toBeVisible();
    await expect(panel.getByTestId("catalogue-section-jump-chair")).toBeVisible();

    await panel.getByTestId("catalogue-section-jump-chair").click();
    await expect(panel.getByTestId("chair-brush-hint")).toBeVisible();
    await expect(panel.getByText("Drag straight for a row; diagonally for a block.")).toBeVisible();

    await panel.getByTestId("catalogue-section-jump-stage").click();
    await expect(panel.getByTestId("category-header-stage")).toBeVisible({ timeout: 5_000 });
  });

  test("dragging catalogue furniture lifts a polished placement token", async ({ page }) => {
    const panel = await openSettledCatalogue(page);

    const chairRow = panel.getByTestId("catalogue-item-banquet-chair");
    await chairRow.scrollIntoViewIfNeeded();
    const rowBox = await chairRow.boundingBox();
    const canvasBox = await page.locator("canvas").boundingBox();
    expect(rowBox).not.toBeNull();
    expect(canvasBox).not.toBeNull();
    if (rowBox === null || canvasBox === null) return;

    const startX = rowBox.x + rowBox.width * 0.42;
    const startY = rowBox.y + rowBox.height * 0.5;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    await page.mouse.move(startX + 20, startY + 6, { steps: 2 });

    const preview = page.getByTestId("catalogue-drag-preview");
    await expect(preview).toBeVisible({ timeout: 2_000 });
    await expect(preview).toContainText("Banquet Chair");
    await expect(preview).toContainText("Drop to place");

    // Two moves, not a dozen. While a piece is in hand every move draws the room again, and CI
    // draws it in software: each move costs most of a second there, and on a slower hosted runner a
    // dozen of them spent the case's whole limit. Nothing here reads the path. The second move lands
    // over the canvas, so the piece is still carried across the floor before it is dropped.
    await page.mouse.move(canvasBox.x + canvasBox.width * 0.62, canvasBox.y + canvasBox.height * 0.56, { steps: 2 });
    await page.mouse.up();

    await expect(preview).toHaveCount(0, { timeout: 3_000 });
    await expect(panel).toBeVisible();
  });

  test("planner chrome text cannot be drag-highlighted", async ({ page }) => {
    const panel = await openSettledCatalogue(page);
    const panelBox = await panel.boundingBox();
    expect(panelBox).not.toBeNull();
    if (panelBox === null) return;

    await page.mouse.move(panelBox.x + 42, panelBox.y + 62);
    await page.mouse.down();
    await page.mouse.move(panelBox.x + panelBox.width - 36, panelBox.y + 390, { steps: 8 });
    await page.mouse.up();

    await expect.poll(async () => page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");
    await expect.poll(async () =>
      panel.evaluate((node) => getComputedStyle(node).userSelect),
    ).toBe("none");
    await expect.poll(async () =>
      page.getByRole("textbox", { name: "Search furniture" }).evaluate((node) => getComputedStyle(node).userSelect),
    ).toBe("text");
    const search = page.getByRole("textbox", { name: "Search furniture" });
    await search.fill("chair");
    await expect(search).toHaveValue("chair");
  });

  test("active furniture toolbar caption fits inside its button", async ({ page }) => {
    await openMoreTools(page);
    const addFurnitureButton = page.getByTestId("planner-toolbar").getByRole("button", { name: "Add Furniture", exact: true });
    await addFurnitureButton.click();
    const caption = page.getByTestId("tool-caption-add-furniture");
    await expect(caption).toBeVisible();

    const fitsInsideButton = await caption.evaluate((node) => {
      const button = node.closest("button");
      if (button === null) return false;
      const captionBox = node.getBoundingClientRect();
      const buttonBox = button.getBoundingClientRect();
      return captionBox.left >= buttonBox.left
        && captionBox.right <= buttonBox.right
        && node.scrollWidth <= node.clientWidth;
    });

    expect(fitsInsideButton).toBe(true);
  });

  test("clicking Add Furniture again closes the catalogue panel", async ({ page }) => {
    await openMoreTools(page);
    const btn = page.getByTestId("planner-toolbar").getByRole("button", { name: "Add Furniture", exact: true });
    await btn.click();
    await page.getByTestId("furniture-panel").waitFor({ state: "visible" });
    // Wait for the panel's open animation (450ms) to complete before toggling
    await page.waitForTimeout(500);
    // Second click toggles the panel closed
    await btn.click();
    await expect(page.getByTestId("furniture-panel")).not.toBeVisible({ timeout: 5_000 });
  });

  // ---------------------------------------------------------------------------
  // Canvas mouse interaction
  // ---------------------------------------------------------------------------

  test("canvas accepts left and right clicks without crashing", async ({ page }) => {
    const canvas = page.locator("canvas");
    await canvas.click();
    await canvas.click({ button: "right" });
    // Canvas must remain visible after interactions
    await expect(canvas).toBeVisible();
  });

  test("right-clicking the planner creates a camera POV reference", async ({ page }) => {
    // This complete create/drag/view/exit/reopen journey also includes planner
    // startup. Keep each 5s state gate while allowing the composed sequence.
    test.setTimeout(45_000);
    const canvas = page.locator("canvas");
    await expect(page.getByTestId("planner-tool-pill")).toBeVisible();
    // The pill is mounted, and counts as visible, under the arrival's curtain. A press made by hand there meets the
    // curtain and is lost, so the room is pressed once a person could see it.
    await waitForCurtainGone(page);
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    if (box === null) return;

    const clickX = box.x + Math.floor(box.width * 0.61);
    const clickY = box.y + Math.floor(box.height * 0.4);
    await page.mouse.move(clickX, clickY);
    await page.mouse.down({ button: "right" });
    await page.mouse.up({ button: "right" });

    const composer = page.getByRole("dialog", { name: "Add camera POV" });
    await expect(composer).toBeVisible({ timeout: 5_000 });
    await expect(composer.getByText("Eye height")).toBeVisible();
    await expect(composer.getByRole("button", { name: "Standing" })).toBeVisible();
    const nameInput = composer.getByLabel("Name");
    await expect(nameInput).toHaveJSProperty("draggable", false);
    await expect.poll(async () =>
      nameInput.evaluate((input) => {
        const event = new DragEvent("dragstart", { bubbles: true, cancelable: true });
        return !input.dispatchEvent(event) && event.defaultPrevented;
      }),
    ).toBe(true);
    await expect.poll(async () =>
      nameInput.evaluate((input) => getComputedStyle(input, "::selection").backgroundColor),
    ).toBe("rgba(201, 138, 91, 0.5)");
    const composerBoxBefore = await composer.boundingBox();
    expect(composerBoxBefore).not.toBeNull();
    if (composerBoxBefore === null) return;
    const dragHandle = composer.getByTestId("camera-reference-drag-handle");
    await page.mouse.move(composerBoxBefore.x + 88, composerBoxBefore.y + 22);
    await page.mouse.down();
    await page.mouse.move(composerBoxBefore.x + 248, composerBoxBefore.y - 98, { steps: 6 });
    await page.mouse.up();
    const composerBoxAfter = await composer.boundingBox();
    expect(composerBoxAfter).not.toBeNull();
    if (composerBoxAfter === null) return;
    expect(composerBoxAfter.y).toBeLessThan(composerBoxBefore.y - 40);
    const viewport = page.viewportSize();
    expect(viewport).not.toBeNull();
    if (viewport !== null) {
      expect(composerBoxAfter.x).toBeGreaterThanOrEqual(0);
      expect(composerBoxAfter.x + composerBoxAfter.width).toBeLessThanOrEqual(viewport.width + 1);
      expect(composerBoxAfter.y).toBeGreaterThanOrEqual(0);
      expect(composerBoxAfter.y + composerBoxAfter.height).toBeLessThanOrEqual(viewport.height + 1);
    }
    await expect(dragHandle).toBeVisible();
    await expect.poll(async () => page.evaluate(() => window.getSelection()?.toString() ?? "")).toBe("");
    await composer.getByRole("button", { name: "Add + view" }).click();

    await expect(page.getByLabel("POV height")).toBeVisible({ timeout: 5_000 });
    await page.waitForTimeout(1_600);
    const povBox = await canvas.boundingBox();
    expect(povBox).not.toBeNull();
    if (povBox === null) return;
    const lookStartX = povBox.x + Math.floor(povBox.width * 0.5);
    const lookStartY = povBox.y + Math.floor(povBox.height * 0.5);
    await page.mouse.move(lookStartX, lookStartY);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(lookStartX + 120, lookStartY - 24, { steps: 6 });
    await page.mouse.up({ button: "right" });
    await expect(page.getByRole("dialog", { name: "Add camera POV" })).toHaveCount(0);
    await page.keyboard.press("Escape");
    await expect(page.getByLabel("POV height")).toHaveCount(0);
    await openMoreTools(page);
    await page.getByRole("button", { name: "Camera Views" }).click();
    await expect(page.getByRole("button", { name: /Floor POV Standing POV - Floor grid/ })).toBeVisible({ timeout: 5_000 });
  });

  test("right-drag orbit does not open the camera POV composer", async ({ page }) => {
    const canvas = page.locator("canvas");
    await expect(page.getByTestId("planner-tool-pill")).toBeVisible();
    // Under the curtain the drag would reach nothing, and nothing opening would show nothing.
    await waitForCurtainGone(page);
    const box = await canvas.boundingBox();
    expect(box).not.toBeNull();
    if (box === null) return;

    const startX = box.x + Math.floor(box.width * 0.48);
    const startY = box.y + Math.floor(box.height * 0.58);
    await page.mouse.move(startX, startY);
    await page.mouse.down({ button: "right" });
    await page.mouse.move(startX + 96, startY + 24, { steps: 6 });
    await page.mouse.up({ button: "right" });

    await expect(page.getByRole("dialog", { name: "Add camera POV" })).toHaveCount(0);
    await expect(canvas).toBeVisible();
  });
});

// Its own describe, without the shared opening above: the planner opens once, in a browser that refuses the
// site its storage from the start.
test.describe("A browser that refuses the site its storage", () => {
  test("a browser that refuses the site its storage opens the layout, and a drawing stays through the 2D plan and back", async ({ page }) => {
    // Site data blocked for this site: asking for either storage throws, as it does in such a browser.
    await page.addInitScript(() => {
      for (const name of ["localStorage", "sessionStorage"] as const) {
        Object.defineProperty(window, name, {
          configurable: true,
          get: () => { throw new DOMException("The operation is insecure.", "SecurityError"); },
        });
      }
    });
    // The planner opens once, already refusing. The question about the event is kept off as the other cases
    // keep it, here by the address: this browser cannot remember being told.
    await routeTheLayout(page);
    await page.goto(`/plan/${CONFIG_ID}?event-question=off`);
    await expect(page.getByTestId("planner-3d-shell")).toBeVisible({ timeout: 15_000 });
    await page.waitForSelector("canvas", { timeout: 15_000 });
    expect(await page.evaluate(() => {
      try { return typeof window.localStorage; } catch { return "refused"; }
    })).toBe("refused");

    const deck = page.getByTestId("planner-command-deck");
    const panel = page.getByTestId("markup-panel");
    // The drawing as a person meets it: the Draw tools' Undo has a stroke to take back, or none.
    const undo = panel.getByRole("button", { name: "Undo", exact: true });
    await page.getByRole("button", { name: "Draw on the floor" }).click();
    await expect(panel).toBeVisible({ timeout: 5_000 });
    await expect(undo).toBeDisabled();
    const canvasBox = await page.locator("canvas").boundingBox();
    expect(canvasBox).not.toBeNull();
    if (canvasBox === null) return;
    // The same open stretch of floor as the drawing case above.
    const startX = canvasBox.x + canvasBox.width * 0.61;
    const startY = canvasBox.y + canvasBox.height * 0.4;
    await page.mouse.move(startX, startY);
    await page.mouse.down();
    // A stroke needs two points a little apart, not a shape: three steps give it four.
    await page.mouse.move(startX + 48, startY + 24, { steps: 3 });
    await page.mouse.up();
    await expect(undo).toBeEnabled();
    await deck.getByRole("button", { name: "Finish drawing" }).click();

    // The 2D plan takes the 3D view off the page; coming back puts it on again.
    await page.getByRole("group", { name: "View mode", exact: true }).getByRole("button", { name: "2D", exact: true }).click();
    await expect(page.locator(".bp-canvas")).toBeVisible({ timeout: 15_000 });
    await page.getByRole("group", { name: "View mode", exact: true }).getByRole("button", { name: "3D", exact: true }).click();
    await page.waitForSelector("canvas", { timeout: 15_000 });

    await page.getByRole("button", { name: "Draw on the floor" }).click();
    await expect(panel).toBeVisible({ timeout: 5_000 });
    await expect(undo).toBeEnabled();
    // Said where a person who draws reads it, and only what this browser does with the drawing.
    await expect(panel.getByText("Drawings for this layout are kept in this tab until it closes.", { exact: true })).toBeVisible();
  });
});
