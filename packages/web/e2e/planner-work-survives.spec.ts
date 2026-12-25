import { expect, test, type Browser, type BrowserContext, type BrowserContextOptions, type Locator, type Page } from "@playwright/test";
import {
  PlannerSaveServer,
  SAVE_GRAND_HALL,
  SAVE_VENUE,
  signInAs,
  type SeedUser,
} from "./support/planner-save-server.js";

// ---------------------------------------------------------------------------
// E2E: planner work survives leaving the page or the layout (QoL D-01, D-X3),
// and a newer version of the same layout saved from another page (T-883).
//
// D-01: edits wait 3 s for the autosave, and nothing sent them when the page
// hid or closed. Hiding now sends them at once; a close that cuts the request
// off leaves them on this device, and reopening restores them with a receipt.
// (A close cannot promise the server has the work: a closing tab cancels its
// requests and keepalive caps the body at 64 KB, so the two paths are tested
// separately.)
//
// D-X3: switching room or layout from the new chrome's slate kept the same
// page, so the outgoing layout's autosave found the next layout loaded and
// clean. Without an event the room switch did not even open the room. Here a
// planner moves a table, switches to the Saloon within a second, and a second
// browser opening the Grand Hall layout sees the move.
//
// T-883: when another page had saved the layout meanwhile, one press of the
// save notice's Reload, or of a save control, let go of everything unsaved
// here without a word. Now the notice asks which version goes on: the newer
// one opens with this one an Undo away, and only Keep mine replaces it. A Keep
// mine that did not go through has chosen nothing: a page closed after it and
// opened again asks once more, before anything is saved.
//
// Edits go through the planner's own store, by importing the module Vite
// serves to the app (one module instance per URL): the very gesture calls a
// drag ends in. The layouts live in an in-memory server the browsers share.
// The other page of the T-883 cases saves through the app's own API module, with
// no room drawn on it: two rooms drawn at once in software take a runner a minute.
// ---------------------------------------------------------------------------

interface StoreApi<S> { getState(): S; setState(patch: Partial<S>): void }
interface EditorObjectLike { readonly id: string; readonly positionX: number }
interface EditorStateLike {
  readonly configId: string | null;
  readonly objects: readonly EditorObjectLike[];
  beginHistoryGesture(): symbol | null;
  endHistoryGesture(token: symbol): void;
  updateObject(id: string, patch: { positionX: number }): void;
  keepMine(): Promise<boolean>;
  showTheirVersion(): Promise<boolean>;
  readonly leftBehind: { readonly configId: string; readonly roomName: string | null; readonly kept: boolean | null; readonly savesOnReturn: boolean; readonly ownVersionKept?: true; readonly notRemoved?: string } | null;
}
interface EditorModule { readonly useEditorStore: StoreApi<EditorStateLike> }
interface BridgeModule { setAutoSaveDelayOverride(delayMs: number | null): void }
type StoredObject = Readonly<Record<"positionX" | "positionY" | "positionZ" | "rotationX" | "rotationY" | "rotationZ" | "scale", string>>
  & { readonly id: string; readonly assetDefinitionId: string; readonly sortOrder: number; readonly metadata?: unknown };
interface ConfigurationsModule {
  getConfig(id: string): Promise<{ readonly revision: number; readonly objects?: readonly StoredObject[] }>;
  authBatchSave(id: string, objects: readonly object[], expectedRevision: number): Promise<{ readonly revision: number }>;
}

const PLANNER: SeedUser = {
  id: "00000000-0000-4000-8000-000000007001",
  email: "planner@fixture.test",
  role: "planner",
  platformRole: "none",
  venueId: SAVE_VENUE.id,
  name: "Fixture Planner",
};
const GRAND_HALL_LAYOUT = "e2e-save-grand-hall-layout";
const TABLE = `${GRAND_HALL_LAYOUT}-table-1`;
const OTHER_TABLE = `${GRAND_HALL_LAYOUT}-table-2`;

test.describe.configure({ timeout: 120_000 });

function newServer(): PlannerSaveServer {
  const server = new PlannerSaveServer();
  server.seedLayout({ id: GRAND_HALL_LAYOUT, spaceId: SAVE_GRAND_HALL.id, userId: PLANNER.id, name: "Wedding breakfast", tablesAtX: [5, 9] });
  return server;
}

async function signedInContext(browser: Browser, server: PlannerSaveServer, options: BrowserContextOptions = {}): Promise<BrowserContext> {
  const context = await browser.newContext(options);
  await server.attach(context);
  await signInAs(context, PLANNER);
  return context;
}

/** Open the layout and wait until the planner holds it. */
async function openLayout(page: Page, configId: string, chrome: "v1" | "v2"): Promise<void> {
  await page.goto(`/plan/${configId}${chrome === "v2" ? "?chrome=v2" : "?chrome=v1"}`);
  await expect.poll(() => page.evaluate(async (id) => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    const state = editor.useEditorStore.getState();
    return state.configId === id && state.objects.length > 0;
  }, configId), { timeout: 60_000 }).toBe(true);
}

async function tableX(page: Page, table = TABLE): Promise<number | null> {
  return page.evaluate(async (tableId) => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    return editor.useEditorStore.getState().objects.find((object) => object.id === tableId)?.positionX ?? null;
  }, table);
}

/** The move a drag ends in: one gesture, released. */
async function moveTable(page: Page, x: number, table = TABLE): Promise<void> {
  await page.evaluate(async ({ tableId, to }) => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    const state = editor.useEditorStore.getState();
    const token = state.beginHistoryGesture();
    state.updateObject(tableId, { positionX: to });
    if (token !== null) editor.useEditorStore.getState().endHistoryGesture(token);
  }, { tableId: table, to: x });
}

const SOON_MS = 300;

/** For a case that is not about how long the autosave waits. */
async function savesSoon(page: Page): Promise<void> {
  await page.evaluate(async (delay) => {
    const bridge = await import("/src/components/editor/EditorBridge.tsx") as BridgeModule;
    bridge.setAutoSaveDelayOverride(delay);
  }, SOON_MS);
}

/** Twice as long as that autosave waits, by the page's own clock: on a slow page its timers fall due in the same order. */
async function wellPastTheAutosave(page: Page): Promise<void> {
  await page.evaluate((delay) => new Promise<void>((done) => { setTimeout(done, delay); }), 2 * SOON_MS);
}

/** A thumb reaches nothing until the arrival's curtain has gone. */
async function arrived(page: Page): Promise<void> {
  await expect(page.getByTestId("planner-threshold"), "waiting for the arrival's curtain to go").toHaveCount(0, { timeout: 60_000 });
}

/** A layout its own planner may send for approval: the review panel is then open as the plan opens. */
async function reviewPanelOpens(context: BrowserContext): Promise<void> {
  const configurationId = "00000000-0000-4000-8000-000000007002";
  await context.route(/\/review\/available-transitions/u, (route) => route.fulfill({ json: { data: { configurationId, currentStatus: "draft", availableTransitions: ["submitted"] } } }));
  await context.route(/\/review\/history/u, (route) => route.fulfill({ json: { data: { configurationId, entries: [] } } }));
}

/** Another signed-in page, with nothing drawn on it and the planner's own API module loaded. */
async function pageElsewhere(browser: Browser, server: PlannerSaveServer): Promise<Page> {
  const page = await (await signedInContext(browser, server)).newPage();
  await page.goto("/robots.txt");
  await page.evaluate(async () => { await import("/src/api/configurations.ts"); });
  return page;
}

/** That page reads the layout and saves it with one table moved, by the calls the planner itself makes. */
async function savesElsewhere(page: Page, x: number, table: string): Promise<number> {
  return page.evaluate(async ({ layout, tableId, to }) => {
    const api = await import("/src/api/configurations.ts") as ConfigurationsModule;
    const read = await api.getConfig(layout);
    const objects = (read.objects ?? []).map((row) => ({
      id: row.id, assetDefinitionId: row.assetDefinitionId, sortOrder: row.sortOrder, metadata: row.metadata,
      positionX: row.id === tableId ? to : Number(row.positionX), positionY: Number(row.positionY), positionZ: Number(row.positionZ),
      rotationX: Number(row.rotationX), rotationY: Number(row.rotationY), rotationZ: Number(row.rotationZ), scale: Number(row.scale),
    }));
    return (await api.authBatchSave(layout, objects, read.revision)).revision;
  }, { layout: GRAND_HALL_LAYOUT, tableId: table, to: x });
}

function storedTableX(server: PlannerSaveServer, table = TABLE): string | undefined {
  return server.layout(GRAND_HALL_LAYOUT)?.objects.find((object) => object.id === table)?.positionX;
}

for (const chrome of ["v1", "v2"] as const) {
  test(`${chrome}: a move reaches the server as soon as the page is hidden, not 3 s later`, async ({ browser }) => {
    const server = newServer();
    const context = await signedInContext(browser, server);
    const page = await context.newPage();
    await openLayout(page, GRAND_HALL_LAYOUT, chrome);
    // The autosave's own 3 s timer is pushed ten minutes out, so a save that
    // arrives can only have been sent by the page hiding. Timing it against the
    // wall clock instead failed on a loaded runner (29 Oct, flake-runs.md).
    await page.evaluate(async () => {
      const bridge = await import("/src/components/editor/EditorBridge.tsx") as BridgeModule;
      bridge.setAutoSaveDelayOverride(600_000);
    });
    await moveTable(page, 7.25);
    expect(server.saves.filter((save) => save.configId === GRAND_HALL_LAYOUT)).toHaveLength(0);

    // The tab goes to the background (a phone switching apps, a hidden window).
    await page.evaluate(() => {
      Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
      document.dispatchEvent(new Event("visibilitychange"));
    });
    await expect.poll(() => storedTableX(server), { timeout: 10_000 }).toBe("7.250");
    expect(server.saves.filter((save) => save.configId === GRAND_HALL_LAYOUT)).toHaveLength(1);
    await context.close();
  });

  test(`${chrome}: a move cut off by closing the tab comes back on this device, with a receipt, and saves`, async ({ browser }) => {
    const server = newServer();
    const context = await signedInContext(browser, server);
    const page = await context.newPage();
    await openLayout(page, GRAND_HALL_LAYOUT, chrome);

    // Closing the tab cancels the save: the server never hears of the move.
    server.dropSaves = true;
    await moveTable(page, 7.25);
    await page.close();
    expect(storedTableX(server)).toBe("5.000");
    server.dropSaves = false;

    const again = await context.newPage();
    await openLayout(again, GRAND_HALL_LAYOUT, chrome);
    expect(await tableX(again)).toBe(7.25);
    const receipt = chrome === "v2" ? again.locator(".pc-slate__notice") : again.getByTestId("planner-leaving-notes");
    await expect(receipt).toContainText(/Restored 1 change you made at \d\d:\d\d on this device/u);
    await expect.poll(() => storedTableX(server), { timeout: 10_000 }).toBe("7.250");
    await expect(receipt).toContainText(/Saved \d\d:\d\d/u);
    if (chrome === "v2") {
      // On a small phone the line about the table in front of the end door waits while the slate's notice has a key to press.
      const door = again.getByTestId("door-clear-notice");
      await again.evaluate(async () => {
        const editor = await import("/src/stores/editor-store.ts") as EditorModule;
        editor.useEditorStore.setState({ leftBehind: { configId: "another-layout", roomName: "Saloon", kept: null, savesOnReturn: true, notRemoved: "One chair could not be removed." } });
      });
      await expect(receipt).toContainText("One chair could not be removed.");
      await expect(door).toBeVisible();
      await again.setViewportSize({ width: 320, height: 568 });
      await expect.poll(() => door.evaluateAll((cards) => cards.map((card) => getComputedStyle(card).display))).toEqual(["none"]);
      // The planner draws its phone view afresh, and the arrival's curtain lies over it until then.
      await expect.poll(async () => onTop(receipt.getByRole("button")), { timeout: 30_000 }).toEqual([true]);
      await receipt.getByRole("button").click();
      await expect(door).toBeVisible();
    }
    await context.close();
  });
}

test("v2: a move made just before switching to the Saloon reaches the server and another browser", async ({ browser }) => {
  const server = newServer();
  const first = await signedInContext(browser, server);
  const page = await first.newPage();
  await openLayout(page, GRAND_HALL_LAYOUT, "v2");
  expect(await tableX(page)).toBe(5);

  await moveTable(page, 7.25);
  expect(await tableX(page)).toBe(7.25);

  // Within a second of the move: the slate's menu, then the Saloon.
  await page.getByRole("button", { name: /Grand Hall/u }).first().click();
  await page.getByRole("button", { name: /^Saloon,/u }).click();

  // The Saloon opens in this page...
  await expect.poll(() => page.evaluate(async (grandHall) => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    const id = editor.useEditorStore.getState().configId;
    return id !== null && id !== grandHall;
  }, GRAND_HALL_LAYOUT), { timeout: 30_000 }).toBe(true);
  await expect(page.getByRole("region", { name: /Saloon/u })).toBeVisible();

  // ...and the move went first, once.
  expect(storedTableX(server)).toBe("7.250");
  expect(server.saves.filter((save) => save.configId === GRAND_HALL_LAYOUT)).toHaveLength(1);

  // Another browser opening the Grand Hall layout sees the moved table.
  const second = await signedInContext(browser, server);
  const other = await second.newPage();
  await openLayout(other, GRAND_HALL_LAYOUT, "v2");
  expect(await tableX(other)).toBe(7.25);

  await first.close();
  await second.close();
});

test("v2: a switch the save cannot make in time still opens the Saloon, and says the move is kept here", async ({ browser }) => {
  const server = newServer();
  const context = await signedInContext(browser, server);
  const page = await context.newPage();
  await openLayout(page, GRAND_HALL_LAYOUT, "v2");

  server.dropSaves = true;
  await moveTable(page, 7.25);
  await page.getByRole("button", { name: /Grand Hall/u }).first().click();
  await page.getByRole("button", { name: /^Saloon,/u }).click();

  await expect(page.locator(".pc-slate__notice")).toContainText(
    "Your changes to the Grand Hall layout are kept on this device and save when you open it again.",
    { timeout: 30_000 },
  );
  await expect(page.getByRole("region", { name: /Saloon/u })).toBeVisible();
  expect(storedTableX(server)).toBe("5.000");

  // Opening the Grand Hall layout again sends it.
  server.dropSaves = false;
  await openLayout(page, GRAND_HALL_LAYOUT, "v2");
  expect(await tableX(page)).toBe(7.25);
  await expect.poll(() => storedTableX(server), { timeout: 10_000 }).toBe("7.250");
  await context.close();
});

interface MetANewerVersion { readonly server: PlannerSaveServer; readonly phone: BrowserContext; readonly page: Page; readonly choice: Locator }

/** Both tables, as the page draws them. */
async function tables(page: Page): Promise<(number | null)[]> {
  return [await tableX(page), await tableX(page, OTHER_TABLE)];
}

/** The versions the saves so far were made over, and both tables as they are stored. */
function stored(server: PlannerSaveServer): unknown[] {
  return [server.saves.map((save) => save.expectedRevision), storedTableX(server), storedTableX(server, OTHER_TABLE)];
}

/** Whether each of these takes a touch at its middle: nothing lies over it there. */
async function onTop(parts: Locator): Promise<boolean[]> {
  return parts.evaluateAll((nodes) => nodes.map((node) => {
    const box = node.getBoundingClientRect();
    return node.contains(document.elementFromPoint((box.left + box.right) / 2, (box.top + box.bottom) / 2));
  }));
}

/**
 * Somebody saves the layout elsewhere, with one table moved; then a phone, which has not seen that, moves another. Its own
 * save meets the newer version, and the choice comes. Nothing has been let go of. The phone asks for less motion, so that
 * a runner that draws in software does not spend the case on the arrival's film.
 */
async function phoneMeetsANewerVersion(browser: Browser, prepare?: (phone: BrowserContext) => Promise<void>): Promise<MetANewerVersion> {
  const server = newServer();
  const phone = await signedInContext(browser, server, { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true, reducedMotion: "reduce" });
  await prepare?.(phone);
  const page = await phone.newPage();
  const [elsewhere] = await Promise.all([pageElsewhere(browser, server), openLayout(page, GRAND_HALL_LAYOUT, "v1")]);
  await savesSoon(page);
  expect(await savesElsewhere(elsewhere, 8, OTHER_TABLE)).toBe(2);
  await elsewhere.context().close();
  expect(storedTableX(server, OTHER_TABLE)).toBe("8.000");
  await moveTable(page, 7.25);
  const choice = page.locator(".save-clash");
  await expect(choice.getByRole("button", { name: "Keep mine" })).toBeVisible({ timeout: 15_000 });
  expect(await tables(page)).toEqual([7.25, 9]);
  return { server, phone, page, choice };
}

test("v1 on a phone: a newer version saved from another page opens with this one an Undo away, and only Keep mine replaces it", async ({ browser }) => {
  const { server, phone, page, choice } = await phoneMeetsANewerVersion(browser, reviewPanelOpens);
  await arrived(page);

  // On a small phone the review panel, open, reaches down to the notice: every key of the choice is over it.
  const reviewPanel = page.getByTestId("submit-for-review-button");
  await expect(reviewPanel).toBeVisible();
  const answers = choice.getByRole("button", { name: /^(Show the newer version|Keep mine|Not now)$/u });
  await expect.poll(() => onTop(answers)).toEqual([true, true, true]);
  await page.setViewportSize({ width: 390, height: 844 });

  // While the choice waits the person goes on, and well past the autosave nothing of theirs has gone over the other's.
  await moveTable(page, 7.5);
  await wellPastTheAutosave(page);
  await expect(choice.getByRole("button", { name: "Keep mine" })).toBeVisible();
  expect(stored(server)).toEqual([[1], "5.000", "8.000"]);

  await choice.getByRole("button", { name: "Show the newer version" }).tap();
  // The receipt goes after six seconds, and a slow machine takes longer over what follows. With the keyboard on its key it stays.
  const undo = page.getByTestId("placement-notice").getByRole("button", { name: "Undo", exact: true });
  await undo.focus();
  await expect.poll(() => tables(page)).toEqual([5, 8]);
  await expect(choice).toHaveCount(0);

  // Its Undo brings the phone's version back, and with it the choice. Going back has saved nothing either.
  await undo.tap();
  await expect.poll(() => tables(page)).toEqual([7.5, 9]);
  await wellPastTheAutosave(page);
  await expect(choice.getByRole("button", { name: "Keep mine" })).toBeVisible();
  expect(stored(server)).toEqual([[1], "5.000", "8.000"]);

  // Keep mine is the only save over the other page's version, and it names that version.
  await choice.getByRole("button", { name: "Keep mine" }).tap();
  await expect.poll(() => stored(server)).toEqual([[1, 2], "7.500", "9.000"]);
  await expect(choice).toHaveCount(0);

  // A save that plainly fails says so across the phone, its keys under the words and big enough for a thumb.
  server.dropSaves = true;
  await moveTable(page, 6);
  const failure = page.locator(".save-error");
  await expect(failure.getByRole("button", { name: "Retry" })).toBeVisible({ timeout: 15_000 });
  const drawn = await failure.evaluate((node) => {
    const box = node.getBoundingClientRect();
    const words = node.querySelector(".save-error__words")?.getBoundingClientRect().bottom ?? Infinity;
    const keys = [...node.querySelectorAll("button")].map((key) => key.getBoundingClientRect());
    return { margins: [box.left, innerWidth - box.right], keysUnderTheWords: keys.every((key) => key.top >= words), smallestKey: Math.min(...keys.map((key) => Math.min(key.width, key.height))) };
  });
  expect(drawn, JSON.stringify(drawn)).toMatchObject({ margins: [16, 16], keysUnderTheWords: true });
  expect(drawn.smallestKey).toBeGreaterThanOrEqual(44);
  // On a small phone it is over the review panel too.
  await page.setViewportSize({ width: 320, height: 568 });
  await expect(reviewPanel).toBeVisible();
  await expect.poll(() => onTop(failure.locator(".save-error__words"))).toEqual([true]);

  // So is the note about a layout left behind, which docks there once the save has gone through; and its Dismiss.
  server.dropSaves = false;
  await failure.getByRole("button", { name: "Retry" }).tap();
  await expect(failure).toHaveCount(0);
  await page.evaluate(async () => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    editor.useEditorStore.setState({ leftBehind: { configId: "another-layout", roomName: "Saloon", kept: false, savesOnReturn: false, ownVersionKept: true } });
  });
  const note = page.getByTestId("planner-leaving-notes");
  await expect(note).toContainText("Your version of the Saloon layout is kept on this device. What you changed on the newer version did not reach Venviewer");
  expect(await note.evaluate((node) => [node.getBoundingClientRect().left, innerWidth - node.getBoundingClientRect().right])).toEqual([16, 16]);
  await expect.poll(() => onTop(note.locator(".planner-note__words, button"))).toEqual([true, true]);
  await phone.close();
});

test("v1 on a phone: a Keep mine that met no connection has chosen nothing, and the page opened again asks once more", async ({ browser }) => {
  const { server, phone, page } = await phoneMeetsANewerVersion(browser);

  // Keep mine meets no connection, the newer version is looked at, and the page closes on it: by the calls its two buttons
  // make. The case above presses them; here only the page opened again has to have its curtain gone.
  server.dropSaves = true;
  const cutOff = page.waitForEvent("requestfailed", (request) => request.method() === "POST" && request.url().endsWith(`/${GRAND_HALL_LAYOUT}/objects/batch`));
  expect(await page.evaluate(async () => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    const kept = await editor.useEditorStore.getState().keepMine();
    return [kept, await editor.useEditorStore.getState().showTheirVersion()];
  })).toEqual([false, true]);
  await cutOff;
  // The room is still arriving here: on a busy machine that draws in software, one look at the page can take five seconds.
  await expect.poll(() => tables(page), { timeout: 20_000 }).toEqual([5, 8]);
  await page.close();
  server.dropSaves = false;

  // Opened again it holds the phone's version and asks which goes on. Nothing has been saved over the other page's.
  const again = await phone.newPage();
  await openLayout(again, GRAND_HALL_LAYOUT, "v1");
  await savesSoon(again);
  const askedAgain = again.locator(".save-clash").getByRole("button", { name: "Keep mine" });
  await expect(askedAgain).toBeVisible({ timeout: 15_000 });
  await wellPastTheAutosave(again);
  expect(await tables(again)).toEqual([7.25, 9]);
  expect(stored(server)).toEqual([[1], "5.000", "8.000"]);

  // The answer given there goes over the version it was asked about.
  await arrived(again);
  await askedAgain.tap();
  await expect.poll(() => stored(server)).toEqual([[1, 2], "7.250", "9.000"]);
  await expect(askedAgain).toHaveCount(0);
  await phone.close();
});
