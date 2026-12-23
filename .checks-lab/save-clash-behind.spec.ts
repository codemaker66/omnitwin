import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { PlannerSaveServer, SAVE_GRAND_HALL, SAVE_VENUE, signInAs, type SeedUser } from "./support/planner-save-server.js";

// Measuring only, never merged: a newer version that was opened and left as it was, then saved or kept as it was, with the
// person's own work set aside beneath it. Real clicks on a desk, one page drawn, another page that saves by the planner's
// own API calls. The same file runs on the store before the last mend, where every case must fail, and on the change.

interface ObjectLike { readonly id: string; readonly positionX: number }
interface StateLike {
  readonly configId: string | null; readonly objects: readonly ObjectLike[]; readonly saveConflict: { readonly currentRevision: number } | null; readonly isSaving: boolean;
  beginHistoryGesture(): symbol | null; endHistoryGesture(token: symbol): void; updateObject(id: string, patch: { positionX: number }): void;
}
interface EditorModule { readonly useEditorStore: { getState(): StateLike } }
type Row = Readonly<Record<"positionX" | "positionY" | "positionZ" | "rotationX" | "rotationY" | "rotationZ" | "scale", string>> & { readonly id: string; readonly assetDefinitionId: string; readonly sortOrder: number; readonly metadata?: unknown };
interface ConfigurationsModule {
  getConfig(id: string): Promise<{ readonly revision: number; readonly objects?: readonly Row[] }>;
  authBatchSave(id: string, objects: readonly object[], expectedRevision: number): Promise<{ readonly revision: number }>;
}

const PLANNER: SeedUser = { id: "00000000-0000-4000-8000-000000007001", email: "planner@fixture.test", role: "planner", platformRole: "none", venueId: SAVE_VENUE.id, name: "Fixture Planner" };
const LAYOUT = "e2e-save-clash-layout";
const MINE = `${LAYOUT}-table-1`;
const THEIRS = `${LAYOUT}-table-2`;

test.describe.configure({ timeout: 120_000 });

async function open(context: BrowserContext): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`/plan/${LAYOUT}?chrome=v1`);
  await expect.poll(() => page.evaluate(async (id) => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    const state = editor.useEditorStore.getState();
    return state.configId === id && state.objects.length > 0;
  }, LAYOUT), { timeout: 60_000 }).toBe(true);
  await expect(page.getByTestId("planner-threshold")).toHaveCount(0, { timeout: 60_000 });
  return page;
}
const seen = (page: Page): Promise<{ readonly tables: (number | null)[]; readonly against: number | null; readonly saving: boolean }> => page.evaluate(async ([mine, theirs]) => {
  const editor = await import("/src/stores/editor-store.ts") as EditorModule;
  const state = editor.useEditorStore.getState();
  const at = (id: string | undefined): number | null => state.objects.find((object) => object.id === id)?.positionX ?? null;
  return { tables: [at(mine), at(theirs)], against: state.saveConflict?.currentRevision ?? null, saving: state.isSaving };
}, [MINE, THEIRS]);
/** A table is pressed, and moved or left where it stands. */
const press = (page: Page, to: number | null): Promise<void> => page.evaluate(async ({ id, x }) => {
  const editor = await import("/src/stores/editor-store.ts") as EditorModule;
  const state = editor.useEditorStore.getState();
  const token = state.beginHistoryGesture();
  if (x !== null) state.updateObject(id, { positionX: x });
  if (token !== null) editor.useEditorStore.getState().endHistoryGesture(token);
}, { id: MINE, x: to });

interface Desk { readonly page: Page; readonly server: PlannerSaveServer; saveElsewhere(x: number): Promise<void> }
async function desk(browser: Browser): Promise<Desk> {
  const server = new PlannerSaveServer();
  server.seedLayout({ id: LAYOUT, spaceId: SAVE_GRAND_HALL.id, userId: PLANNER.id, name: "Wedding breakfast", tablesAtX: [5, 9] });
  const here = await browser.newContext({ viewport: { width: 1366, height: 641 } });
  const there = await browser.newContext();
  for (const context of [here, there]) { await server.attach(context); await signInAs(context, PLANNER); }
  const other = await there.newPage();
  await other.goto("/robots.txt");
  const page = await open(here);
  const saveElsewhere = async (x: number): Promise<void> => {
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
  return { page, server, saveElsewhere };
}
async function show(page: Page, theirs: number): Promise<void> {
  await page.getByRole("button", { name: "Show the newer version", exact: true }).click();
  await expect.poll(() => seen(page), { timeout: 20_000 }).toEqual({ tables: [5, theirs], against: null, saving: false });
}
/** The header's Save, pressed on a version with nothing changed, meets a newer one still. */
async function saveMeets(page: Page, revision: number): Promise<void> {
  await page.locator(".reference-save").click();
  await expect.poll(async () => (await seen(page)).against, { timeout: 20_000 }).toBe(revision);
}
/** Her work is set aside for revision 2; saved as it was opened, that meets revision 3. */
async function savedAsItWas(browser: Browser): Promise<Desk> {
  const at = await desk(browser);
  await at.saveElsewhere(8);
  await press(at.page, 7.25);
  await expect.poll(async () => (await seen(at.page)).against, { timeout: 20_000 }).toBe(2);
  await show(at.page, 8);
  await at.saveElsewhere(8.5);
  await saveMeets(at.page, 3);
  return at;
}
const storedAt = (server: PlannerSaveServer, table: string): string | undefined => server.layout(LAYOUT)?.objects.find((object) => object.id === table)?.positionX;

test("behind a newer version saved as it was, and one still newer opened, the person's work comes back with the page", async ({ browser }) => {
  const { page, server } = await savedAsItWas(browser);
  await show(page, 8.5);
  await press(page, null);
  const context = page.context();
  await page.close();
  const again = await open(context);
  expect((await seen(again)).tables, "the table the person moved").toEqual([7.25, 9]);
  expect((await seen(again)).against).toBe(3);
  expect([storedAt(server, MINE), storedAt(server, THEIRS)]).toEqual(["5.000", "8.500"]);
});

test("behind a newer version kept as it was over one still newer, the person's work comes back with the page", async ({ browser }) => {
  const { page, server } = await savedAsItWas(browser);
  await page.locator(".save-clash").getByRole("button", { name: "Keep mine" }).click();
  await expect.poll(() => storedAt(server, THEIRS), { timeout: 20_000 }).toBe("8.000");
  await expect.poll(() => seen(page)).toEqual({ tables: [5, 8], against: null, saving: false });
  const context = page.context();
  await page.close();
  const again = await open(context);
  expect((await seen(again)).tables, "the table the person moved").toEqual([7.25, 9]);
  expect((await seen(again)).against).toBe(4);
});

test("a page with nothing unsaved closes without the browser's warning, though the newer version was opened from it", async ({ browser }) => {
  const { page, saveElsewhere } = await desk(browser);
  await saveElsewhere(8);
  await saveMeets(page, 2);
  await show(page, 8);
  let warned = false;
  page.on("dialog", (dialog) => { warned = true; void dialog.accept(); });
  const gone = page.waitForEvent("close", { timeout: 20_000 });
  await page.close({ runBeforeUnload: true });
  await gone;
  expect(warned, "the browser warned of changes that may not be saved").toBe(false);
});
