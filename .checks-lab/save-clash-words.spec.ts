import { expect, test, type Browser, type Locator, type Page } from "@playwright/test";
import { PlannerSaveServer, SAVE_GRAND_HALL, SAVE_SALOON, SAVE_VENUE, signInAs, type SeedUser } from "./support/planner-save-server.js";

// Measuring only, never merged: what is said where this device keeps the person's own version and not what they changed on
// the newer one, photographed at three sizes. The real planner on the dev server; the newer version saved by another page's
// calls; this page's moves by the store a drag ends in; the connection cut by the stand-in server.

interface ObjectLike { readonly id: string; readonly positionX: number }
interface StateLike {
  readonly configId: string | null; readonly objects: readonly ObjectLike[]; readonly saveConflict: object | null; readonly isSaving: boolean; readonly isDirty: boolean; readonly configRevision: number | null;
  beginHistoryGesture(): symbol | null; endHistoryGesture(token: symbol): void; updateObject(id: string, patch: { positionX: number }): void;
  showTheirVersion(): Promise<boolean>; undo(): void; loadConfiguration(id: string, signedIn: boolean): Promise<unknown>;
}
interface EditorModule { readonly useEditorStore: { getState(): StateLike } }
interface BridgeModule { setAutoSaveDelayOverride(delayMs: number | null): void }
type Row = Readonly<Record<"positionX" | "positionY" | "positionZ" | "rotationX" | "rotationY" | "rotationZ" | "scale", string>> & { readonly id: string; readonly assetDefinitionId: string; readonly sortOrder: number; readonly metadata?: unknown };
interface ConfigurationsModule {
  getConfig(id: string): Promise<{ readonly revision: number; readonly objects?: readonly Row[] }>;
  authBatchSave(id: string, objects: readonly object[], expectedRevision: number): Promise<{ readonly revision: number }>;
}
const PLANNER: SeedUser = { id: "00000000-0000-4000-8000-000000007001", email: "planner@fixture.test", role: "planner", platformRole: "none", venueId: SAVE_VENUE.id, name: "Fixture Planner" };
const LAYOUT = "e2e-save-clash-layout";
const NEXT = "e2e-save-clash-next";
const MINE = `${LAYOUT}-table-1`;
const THEIRS = `${LAYOUT}-table-2`;
const SIZES = [["1366x641", { viewport: { width: 1366, height: 641 } }], ["390x844", { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }], ["320x568", { viewport: { width: 320, height: 568 }, isMobile: true, hasTouch: true }]] as const;

test.describe.configure({ timeout: 180_000 });
test.afterEach(async ({ browser }) => { for (const context of browser.contexts()) await context.close(); });

const state = (page: Page): Promise<{ readonly at: number | null; readonly clash: boolean; readonly busy: boolean; readonly id: string | null }> => page.evaluate(async (mine) => {
  const s = ((await import("/src/stores/editor-store.ts")) as EditorModule).useEditorStore.getState();
  return { at: s.objects.find((one) => one.id === mine)?.positionX ?? null, clash: s.saveConflict !== null, busy: s.isSaving || s.isDirty, id: s.configId };
}, MINE);
const move = (page: Page, x: number): Promise<void> => page.evaluate(async ({ id, to }) => {
  const editor = await import("/src/stores/editor-store.ts") as EditorModule;
  const token = editor.useEditorStore.getState().beginHistoryGesture();
  editor.useEditorStore.getState().updateObject(id, { positionX: to });
  if (token !== null) editor.useEditorStore.getState().endHistoryGesture(token);
}, { id: MINE, to: x });

interface Met { readonly page: Page; readonly server: PlannerSaveServer }
/** The person's own version is set aside; on the newer one a move was saved and taken back; and from here no save arrives. */
async function bothHoldWork(browser: Browser, size: (typeof SIZES)[number][1], chrome: "v1" | "v2", keepsNothing = false, worksThere = !keepsNothing): Promise<Met> {
  const server = new PlannerSaveServer();
  server.seedLayout({ id: LAYOUT, spaceId: SAVE_GRAND_HALL.id, userId: PLANNER.id, name: "Wedding breakfast", tablesAtX: [5, 9] });
  server.seedLayout({ id: NEXT, spaceId: SAVE_SALOON.id, userId: PLANNER.id, name: "Drinks reception", tablesAtX: [1, 3] });
  const here = await browser.newContext({ ...size, reducedMotion: "reduce" });
  const there = await browser.newContext();
  for (const context of [here, there]) { await server.attach(context); await signInAs(context, PLANNER); }
  if (keepsNothing) {
    await here.addInitScript(() => {
      const write = Storage.prototype.setItem;
      Storage.prototype.setItem = function setItem(key: string, value: string): void {
        if (key.startsWith("venviewer:planner-draft:")) throw new DOMException("full", "QuotaExceededError");
        write.call(this, key, value);
      };
    });
  }
  const other = await there.newPage();
  await other.goto("/robots.txt");
  const elsewhere = async (x: number): Promise<void> => {
    await other.evaluate(async ({ layout, table, to }) => {
      const api = await import("/src/api/configurations.ts") as ConfigurationsModule;
      const read = await api.getConfig(layout);
      await api.authBatchSave(layout, (read.objects ?? []).map((row) => ({
        id: row.id, assetDefinitionId: row.assetDefinitionId, sortOrder: row.sortOrder, metadata: row.metadata,
        positionX: row.id === table ? to : Number(row.positionX), positionY: Number(row.positionY), positionZ: Number(row.positionZ),
        rotationX: Number(row.rotationX), rotationY: Number(row.rotationY), rotationZ: Number(row.rotationZ), scale: Number(row.scale),
      })), read.revision);
    }, { layout: LAYOUT, table: THEIRS, to: x });
  };
  const page = await here.newPage();
  await page.goto(`/plan/${LAYOUT}?chrome=${chrome}`);
  await expect.poll(async () => { const s = await state(page); return s.id === LAYOUT && s.at !== null; }, { timeout: 60_000 }).toBe(true);
  await expect(page.getByTestId("planner-threshold")).toHaveCount(0, { timeout: 60_000 });
  await page.evaluate(async () => { ((await import("/src/components/editor/EditorBridge.tsx")) as BridgeModule).setAutoSaveDelayOverride(300); });
  await elsewhere(8);
  await move(page, 7.25);
  await expect.poll(async () => (await state(page)).clash, { timeout: 20_000 }).toBe(true);
  expect(await page.evaluate(async () => ((await import("/src/stores/editor-store.ts")) as EditorModule).useEditorStore.getState().showTheirVersion())).toBe(true);
  if (!worksThere) return { page, server };
  await move(page, 6);
  await expect.poll(async () => (await state(page)).busy, { timeout: 20_000 }).toBe(false);
  server.dropSaves = true;
  await page.evaluate(async () => { ((await import("/src/stores/editor-store.ts")) as EditorModule).useEditorStore.getState().undo(); });
  await expect.poll(async () => (await state(page)).at).toBe(5);
  return { page, server };
}

/** Somebody saves a newer version still, which this page's save meets, and that one is opened too. */
async function aNewerOneStillIsOpen({ page, server }: Met): Promise<void> {
  const stored = server.layout(LAYOUT);
  if (stored === undefined) throw new Error("no layout");
  stored.revision += 1;
  stored.objects = stored.objects.map((row) => (row.id === THEIRS ? { ...row, positionX: "8.500" } : row));
  server.dropSaves = false;
  await page.evaluate(async () => { await ((await import("/src/stores/editor-store.ts")) as EditorModule & { useEditorStore: { getState(): { saveToServer(signedIn: boolean): Promise<boolean> } } }).useEditorStore.getState().saveToServer(true); });
  await expect.poll(async () => (await state(page)).clash, { timeout: 20_000 }).toBe(true);
  expect(await page.evaluate(async () => ((await import("/src/stores/editor-store.ts")) as EditorModule).useEditorStore.getState().showTheirVersion())).toBe(true);
}
/** The layout goes to the venue meanwhile. */
const toTheVenue = (page: Page): Promise<void> => page.evaluate(async () => { ((await import("/src/stores/editor-store.ts")) as unknown as { useEditorStore: { setState(change: object): void } }).useEditorStore.setState({ reviewStatus: "submitted", lockReason: "in-review" }); });

/** The words lie whole in the window, nothing over them, and each key takes a press and is named. */
async function drawnWhole(part: Locator): Promise<void> {
  const seen = await part.evaluate((node) => {
    const box = node.getBoundingClientRect();
    return {
      inside: box.left >= 0 && box.top >= 0 && box.right <= innerWidth + 0.5 && box.bottom <= innerHeight + 0.5, box: [box.left, box.top, box.width, box.height].map(Math.round), sideways: document.documentElement.scrollWidth - innerWidth,
      cut: [...node.querySelectorAll("*")].filter((one) => one.scrollWidth > one.clientWidth + 1 && getComputedStyle(one).overflowX !== "visible" && one.clientWidth > 0).map((one) => one.className),
      keys: [...node.querySelectorAll("button")].map((key) => { const b = key.getBoundingClientRect(); const top = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2); return [key.getAttribute("aria-label") ?? key.textContent, Math.round(b.width), Math.round(b.height), key.contains(top), b.left >= box.left - 0.5 && b.right <= box.right + 0.5]; }),
    };
  });
  console.log(JSON.stringify(seen));
  expect(seen, JSON.stringify(seen)).toMatchObject({ inside: true, sideways: 0, cut: [] });
  expect(seen.keys.every((key) => key[3] === true && key[4] === true), JSON.stringify(seen.keys)).toBe(true);
}
/** The receipt of the last step has gone (it stands for six seconds, and at 320 px over the notice's keys), and the words stand still. */
const picture = async (page: Page, name: string): Promise<void> => {
  await expect(page.locator(".pc-receipt")).toHaveCount(0, { timeout: 15_000 });
  await page.waitForTimeout(1_500); await page.screenshot({ path: `${process.env["LAB_OUT"] ?? "."}/words-${name}.png` }); };

for (const [size, options] of SIZES) {
  test(`today's planner, ${size}: the next layout says which version is kept and which is not`, async ({ browser }) => {
    const { page } = await bothHoldWork(browser, options, "v1");
    // Another layout opened by its address, as a link in the page opens it.
    await page.evaluate((next) => { history.pushState(null, "", `/plan/${next}?chrome=v1`); dispatchEvent(new PopStateEvent("popstate", { state: null })); }, NEXT);
    const note = page.getByTestId("planner-leaving-notes");
    await expect(note).toContainText("Your version of the Grand Hall layout is kept on this device. What you changed on the newer version did not reach Venviewer, and this browser could not keep it.", { timeout: 20_000 });
    await picture(page, `next-layout-v1-${size}`);
    await drawnWhole(note);
  });

  test(`the newer chrome, ${size}: the held switch, the choice before it, and the room after it`, async ({ browser }) => {
    const { page, server } = await bothHoldWork(browser, options, "v2");
    const notice = page.locator(".pc-slate__notice");
    const saloon = async (): Promise<void> => { await page.getByRole("button", { name: /Grand Hall/u }).first().click(); await page.getByRole("button", { name: /^Saloon,/u }).click(); };
    await saloon();
    await expect(notice).toContainText("What you changed on the newer version has not reached Venviewer yet.", { timeout: 20_000 });
    await expect(notice).toContainText("Your version is kept on this device. This browser cannot keep both, so the Saloon waits until the changes are saved.");
    await picture(page, `held-v2-${size}`);
    await drawnWhole(notice);

    // Somebody saves again; Try again meets it, and the choice comes with the reason the Saloon does not open.
    const stored = server.layout(LAYOUT);
    if (stored === undefined) throw new Error("no layout");
    stored.revision += 1;
    stored.objects = stored.objects.map((row) => (row.id === THEIRS ? { ...row, positionX: "8.500" } : row));
    server.dropSaves = false;
    await notice.getByRole("button", { name: "Try again" }).click();
    await expect(notice).toContainText("Choose a version first, then open the Saloon.", { timeout: 20_000 });
    await picture(page, `choice-first-v2-${size}`);
    await drawnWhole(notice);
  });

  test(`the newer chrome, ${size}: opened without them, the Saloon says which version is kept`, async ({ browser }) => {
    const { page } = await bothHoldWork(browser, options, "v2");
    const notice = page.locator(".pc-slate__notice");
    await page.getByRole("button", { name: /Grand Hall/u }).first().click();
    await page.getByRole("button", { name: /^Saloon,/u }).click();
    await notice.getByRole("button", { name: "Open the Saloon without them" }).click({ timeout: 20_000 });
    await expect(notice).toContainText("Your version of the Grand Hall layout is kept on this device. What you changed on the newer version did not reach Venviewer, and this browser could not keep it.", { timeout: 30_000 });
    await picture(page, `next-room-v2-${size}`);
    await drawnWhole(notice);
  });

  test(`the newer chrome, ${size}: my version waits under the newer one, and the Saloon for it`, async ({ browser }) => {
    const { page } = await bothHoldWork(browser, options, "v2", true);
    const notice = page.locator(".pc-slate__notice");
    await page.getByRole("button", { name: /Grand Hall/u }).first().click();
    await page.getByRole("button", { name: /^Saloon,/u }).click();
    await expect(notice).toContainText("Your version of this layout has not reached Venviewer yet.", { timeout: 20_000 });
    await expect(notice).toContainText("This browser cannot keep it on this device, so the Saloon waits. Bring it back to choose which version goes on.");
    await expect(notice.getByRole("button")).toHaveText(["Bring it back", "Open the Saloon without it"]);
    await picture(page, `beneath-v2-${size}`);
    await drawnWhole(notice);
    // The key does what the words say.
    await notice.getByRole("button", { name: "Bring it back" }).click();
    await expect(notice).toContainText("Choose a version first, then open the Saloon.", { timeout: 20_000 });
    await expect(notice.getByRole("button", { name: "Keep mine" })).toBeVisible();
  });

  test(`the newer chrome, ${size}: two versions of mine wait, one of them kept`, async ({ browser }) => {
    const { page, server } = await bothHoldWork(browser, options, "v2");
    await aNewerOneStillIsOpen({ page, server });
    const notice = page.locator(".pc-slate__notice");
    await page.getByRole("button", { name: /Grand Hall/u }).first().click();
    await page.getByRole("button", { name: /^Saloon,/u }).click();
    await expect(notice).toContainText("What you changed on a newer version has not reached Venviewer yet.", { timeout: 20_000 });
    await picture(page, `beneath-one-kept-v2-${size}`);
    await drawnWhole(notice);
    // The layout goes to the venue meanwhile: the longest words, and nothing offered that saves.
    await toTheVenue(page);
    await expect(notice).toContainText("what you changed cannot be saved now that this layout has gone to the venue and is locked, so the Saloon waits.");
    await expect(notice.getByRole("button")).toHaveText(["Open the Saloon without it"]);
    await picture(page, `with-the-venue-v2-${size}`);
    await drawnWhole(notice);
  });

  test(`the newer chrome, ${size}: two versions of mine wait, neither of them kept`, async ({ browser }) => {
    const met = await bothHoldWork(browser, options, "v2", true, true);
    await aNewerOneStillIsOpen(met);
    const { page } = met;
    const notice = page.locator(".pc-slate__notice");
    const saloon = async (): Promise<void> => { await page.getByRole("button", { name: /Grand Hall/u }).first().click(); await page.getByRole("button", { name: /^Saloon,/u }).click(); };
    await saloon();
    await expect(notice).toContainText("Your version of this layout, and what you changed on a newer one, have not reached Venviewer yet.", { timeout: 20_000 });
    await expect(notice).toContainText("This browser cannot keep them on this device, so the Saloon waits. Bring back what you changed last and choose which version goes on. Your own can be brought back after that.");
    await expect(notice.getByRole("button")).toHaveText(["Bring it back", "Open the Saloon without them"]);
    await picture(page, `beneath-both-v2-${size}`);
    await drawnWhole(notice);
    // The key does what the words say: what was changed last comes back with the choice, and once that is made, their own.
    await notice.getByRole("button", { name: "Bring it back" }).click();
    await expect.poll(async () => (await state(page)).at).toBe(5);
    await notice.getByRole("button", { name: "Keep mine" }).click();
    await expect.poll(async () => { const s = await state(page); return !s.clash && !s.busy; }, { timeout: 20_000 }).toBe(true);
    await expect(notice).toHaveCount(0, { timeout: 20_000 });
    await saloon();
    await expect(notice).toContainText("Your version of this layout has not reached Venviewer yet.", { timeout: 20_000 });
    await notice.getByRole("button", { name: "Bring it back" }).click();
    await expect.poll(async () => (await state(page)).at).toBe(7.25);
    await expect(notice.getByRole("button", { name: "Keep mine" })).toBeVisible();
  });
}
