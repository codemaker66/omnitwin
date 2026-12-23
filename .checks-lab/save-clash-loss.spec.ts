import { expect, test, type Browser, type BrowserContext, type Locator, type Page } from "@playwright/test";
import { PlannerSaveServer, SAVE_GRAND_HALL, SAVE_VENUE, signInAs, type SeedUser } from "./support/planner-save-server.js";

// Measuring only, never merged: what one press of each control does to work that is not saved, once another page has
// saved the same layout. Real clicks and touches, two pages, one in-memory server. The same file runs on the code before
// the change, where every case must fail, and on the change, where every case must pass. "Still here" is judged by the
// person's own table: where they put it, on screen, or one press of an offered Undo away.

interface ObjectLike { readonly id: string; readonly positionX: number }
interface StateLike {
  readonly configId: string | null; readonly objects: readonly ObjectLike[]; readonly saveConflict: unknown;
  beginHistoryGesture(): symbol | null; endHistoryGesture(token: symbol): void; updateObject(id: string, patch: { positionX: number }): void;
}
interface EditorModule { readonly useEditorStore: { getState(): StateLike } }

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
  return page;
}
const at = (page: Page, table: string): Promise<number | null> => page.evaluate(async (id) => {
  const editor = await import("/src/stores/editor-store.ts") as EditorModule;
  return editor.useEditorStore.getState().objects.find((object) => object.id === id)?.positionX ?? null;
}, table);
const move = (page: Page, table: string, to: number): Promise<void> => page.evaluate(async ({ id, x }) => {
  const editor = await import("/src/stores/editor-store.ts") as EditorModule;
  const state = editor.useEditorStore.getState();
  const token = state.beginHistoryGesture();
  state.updateObject(id, { positionX: x });
  if (token !== null) editor.useEditorStore.getState().endHistoryGesture(token);
}, { id: table, x: to });

/** The person's page, its save refused for the newer version, with both notices' ways drawn. */
async function clash(browser: Browser, phone: boolean): Promise<{ readonly page: Page; readonly server: PlannerSaveServer }> {
  const server = new PlannerSaveServer();
  server.seedLayout({ id: LAYOUT, spaceId: SAVE_GRAND_HALL.id, userId: PLANNER.id, name: "Wedding breakfast", tablesAtX: [5, 9] });
  const here = await browser.newContext(phone ? { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true } : { viewport: { width: 1366, height: 641 } });
  const there = await browser.newContext();
  for (const context of [here, there]) { await server.attach(context); await signInAs(context, PLANNER); }
  const [page, other] = [await open(here), await open(there)];
  await move(other, THEIRS, 8);
  await other.locator(".reference-save").click();
  // By its Save or by its own autosave, whichever a slow runner lets through first.
  await expect.poll(() => server.layout(LAYOUT)?.objects.find((object) => object.id === THEIRS)?.positionX, { timeout: 20_000 }).toBe("8.000");
  await there.close();
  await move(page, MINE, 7.25);
  await expect.poll(() => page.evaluate(async () => {
    const editor = await import("/src/stores/editor-store.ts") as EditorModule;
    return editor.useEditorStore.getState().saveConflict !== null;
  }), { timeout: 20_000 }).toBe(true);
  expect(await at(page, MINE)).toBe(7.25);
  return { page, server };
}

/** After the press: the person's table where they put it, now, or by the Undo the page offers for it. */
async function stillHere(page: Page): Promise<void> {
  const undo = page.getByTestId("placement-notice").getByRole("button", { name: "Undo", exact: true });
  for (let look = 0; look < 40 && await undo.count() === 0 && await at(page, MINE) === 7.25; look += 1) await page.waitForTimeout(150);
  if (await undo.count() > 0) await undo.click();
  await page.waitForTimeout(500);
  expect(await at(page, MINE), "the table the person moved").toBe(7.25);
}

const presses: readonly { readonly name: string; readonly phone: boolean; readonly control: (page: Page) => Promise<Locator> }[] = [
  { name: "the Save icon in the desk's header", phone: false, control: (page) => Promise.resolve(page.locator(".reference-save")) },
  {
    name: "Save among the desk's tools", phone: false,
    control: async (page) => {
      const save = page.getByTestId("planner-toolbar").getByRole("button", { name: /^(?:Reload layout|Choose a version)$/u });
      if (!await save.isVisible()) await page.locator(".reference-more-tools").click();
      return save;
    },
  },
  { name: "the retry in the phone's top bar", phone: true, control: (page) => Promise.resolve(page.getByRole("button", { name: /^(?:Save conflict - reload|Choose a version)$/u }).first()) },
  { name: "the notice's own first button, on a desk", phone: false, control: (page) => Promise.resolve(page.getByRole("button", { name: /^(?:Reload|Show the newer version)$/u }).first()) },
  { name: "the notice's own first button, on a phone", phone: true, control: (page) => Promise.resolve(page.getByRole("button", { name: /^(?:Reload|Show the newer version)$/u }).first()) },
];
for (const { name, phone, control } of presses) {
  test(`one press of ${name} leaves the person's work here`, async ({ browser }) => {
    const { page } = await clash(browser, phone);
    const button = await control(page);
    await (phone ? button.tap() : button.click());
    await stillHere(page);
  });
}

test("the page closed while the newer version is looked at leaves the person's work here", async ({ browser }) => {
  const { page, server } = await clash(browser, true);
  await page.getByRole("button", { name: /^(?:Reload|Show the newer version)$/u }).first().tap();
  await expect.poll(() => at(page, THEIRS), { timeout: 20_000 }).toBe(8);
  const context = page.context();
  await page.close();
  const again = await open(context);
  await stillHere(again);
  // And nothing of the other page's was replaced without a word.
  expect(server.layout(LAYOUT)?.objects.find((object) => object.id === THEIRS)?.positionX).toBe("8.000");
});
