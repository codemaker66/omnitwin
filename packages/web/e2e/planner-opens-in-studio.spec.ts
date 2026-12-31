import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { PlannerSaveServer, SAVED_IN_STUDIO_SENTENCE, SAVE_GRAND_HALL, SAVE_VENUE, signInAs, type SeedUser } from "./support/planner-save-server.js";

// ---------------------------------------------------------------------------
// E2E: every link to a plan names this planner, also one that was saved in
// Trades Hall Studio (T-1089). The link leads there, and Back goes to where
// the link was, not round again. Work that this planner kept on the device can
// be read nowhere else: its save is refused in words that say where the plan
// is now, and the way back to it arrives.
//
// Studio's page is a stand-in of a line: only its address, its answer about
// whether it is open and its link to this planner are the site's own.
// ---------------------------------------------------------------------------

interface StoreApi<S> { getState(): S }
interface EditorStateLike {
  readonly configId: string | null;
  readonly objects: readonly { readonly id: string; readonly positionX: number }[];
  beginHistoryGesture(): symbol | null;
  endHistoryGesture(token: symbol): void;
  updateObject(id: string, patch: { positionX: number }): void;
}
interface EditorModule { readonly useEditorStore: StoreApi<EditorStateLike> }

const PLANNER: SeedUser = {
  id: "00000000-0000-4000-8000-000000007001", email: "planner@fixture.test", role: "planner", platformRole: "none", venueId: SAVE_VENUE.id, name: "Fixture Planner",
};
const PLAN = "e2e-save-studio-plan";
const TABLE = `${PLAN}-table-1`;
const MAIL = "/a-mail-with-a-link";
const STUDIO = `/studio/index.html?plan=${PLAN}`;

test.describe.configure({ timeout: 120_000 });

/** A browser at a made-up mail that links to the plan, and a site on which Studio is open. */
async function atTheMail(context: BrowserContext, server: PlannerSaveServer): Promise<Page> {
  server.seedLayout({ id: PLAN, spaceId: SAVE_GRAND_HALL.id, userId: PLANNER.id, name: "Wedding breakfast", tablesAtX: [5, 9] });
  await server.attach(context);
  await signInAs(context, PLANNER);
  // What the API says of a draft to the person it belongs to. The panel that asks has a "Try again" of its own for when no answer comes.
  const configurationId = "00000000-0000-4000-8000-000000007002";
  await context.route(/\/review\/available-transitions/u, (route) => route.fulfill({ json: { data: { configurationId, currentStatus: "draft", availableTransitions: ["submitted"] } } }));
  await context.route(/\/review\/history/u, (route) => route.fulfill({ json: { data: { configurationId, entries: [] } } }));
  const link = `<a href="/plan/${PLAN}">Open the plan</a>`;
  await context.route((url) => url.pathname === MAIL, (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><title>A mail</title>${link}` }));
  await context.route((url) => url.pathname === "/studio/state.json", (route) => route.fulfill({ json: { studio: "open" } }));
  await context.route((url) => url.pathname === "/studio/index.html", (route) => route.fulfill({ contentType: "text/html", body: `<!doctype html><title>Studio, a stand-in</title><h1>Studio</h1>${link}` }));
  const page = await context.newPage();
  await page.goto(MAIL);
  return page;
}

const placeOf = (page: Page): string => {
  const { pathname, search } = new URL(page.url());
  return `${pathname}${search}`;
};

/** Where the planner has the table, once it holds the plan. */
async function tableX(page: Page): Promise<number | null> {
  return page.evaluate(async ({ plan, table }) => {
    const { useEditorStore } = await import("/src/stores/editor-store.ts") as EditorModule;
    const state = useEditorStore.getState();
    return state.configId === plan ? state.objects.find(({ id }) => id === table)?.positionX ?? null : null;
  }, { plan: PLAN, table: TABLE });
}

test("a link to a plan that Studio saved opens Studio, and Back goes to where the link was", async ({ context }) => {
  const server = new PlannerSaveServer();
  const page = await atTheMail(context, server);
  server.saveInStudio(PLAN);

  await page.getByRole("link", { name: "Open the plan" }).click();
  await expect(page.getByRole("heading", { name: "Studio" })).toBeVisible({ timeout: 60_000 });
  expect(placeOf(page)).toBe(STUDIO);

  await page.goBack();
  await expect(page).toHaveTitle("A mail");
  expect(placeOf(page)).toBe(MAIL);
});

test("a plan's six characters, typed on another device in capitals, open it in Studio, and this planner asks for nothing", async ({ context }) => {
  const server = new PlannerSaveServer();
  const page = await atTheMail(context, server);
  const asked: string[] = [];
  page.on("request", (request) => { if (/\/(?:configurations|plans|layouts)\//u.test(new URL(request.url()).pathname) && request.resourceType() === "fetch") asked.push(request.url()); });

  await page.goto("/plan/K7M2PQ");
  await expect(page.getByRole("heading", { name: "Studio" })).toBeVisible({ timeout: 60_000 });
  expect(placeOf(page)).toBe("/studio/index.html?plan=k7m2pq");
  expect(asked).toEqual([]);

  await page.goBack();
  await expect(page).toHaveTitle("A mail");
});

test("a plan's six characters where the site gives no answer: the page says so and never that there is no such plan, and Try again opens it", async ({ context }) => {
  const server = new PlannerSaveServer();
  const page = await atTheMail(context, server);
  let isOut = true;
  await context.route((url) => url.pathname === "/studio/state.json", (route) => isOut ? route.abort("failed") : route.fulfill({ json: { studio: "open" } }));

  await page.goto("/plan/k7m2pq");
  await expect(page.getByRole("alert")).toContainText("This plan hasn’t opened", { timeout: 60_000 });
  const again = page.getByRole("button", { name: "Try again" });
  await again.focus();
  await page.keyboard.press("Enter");
  await expect(again).toHaveAttribute("aria-disabled", "false");
  await expect(page.getByRole("alert")).toBeVisible();

  isOut = false;
  await again.click();
  await expect(page.getByRole("heading", { name: "Studio" })).toBeVisible({ timeout: 60_000 });
  expect(placeOf(page)).toBe("/studio/index.html?plan=k7m2pq");
});

test("a link to a plan that Studio saved, and the person stays when the browser asks before it leaves: the plan opens here", async ({ context }) => {
  const server = new PlannerSaveServer();
  const page = await atTheMail(context, server);
  server.saveInStudio(PLAN);
  // The page holds words that were not sent, so the browser asks before it is left, once it has been touched.
  await context.addInitScript(() => {
    if (window.location.pathname.startsWith("/plan/")) window.addEventListener("beforeunload", (event) => { event.preventDefault(); });
  });
  let touched: () => void = () => undefined;
  const untilTouched = new Promise<void>((resolve) => { touched = resolve; });
  await context.route((url) => url.pathname === "/studio/state.json", async (route) => {
    await untilTouched;
    await route.fulfill({ json: { studio: "open" } });
  });
  const questions: string[] = [];
  page.on("dialog", (question) => { questions.push(question.type()); void question.dismiss(); });

  const asked = page.waitForRequest((request) => new URL(request.url()).pathname === "/studio/state.json", { timeout: 60_000 });
  await page.getByRole("link", { name: "Open the plan" }).click();
  await asked;
  await page.mouse.click(640, 300);
  touched();
  await expect.poll(() => questions).toEqual(["beforeunload"]);
  await expect.poll(() => tableX(page), { timeout: 60_000 }).toBe(5);
  expect(placeOf(page)).toBe(`/plan/${PLAN}`);
});

test("work kept here on a plan that Studio has saved since: the refused save leads there, and the way back arrives with the work", async ({ context }, testInfo) => {
  const server = new PlannerSaveServer();
  const page = await atTheMail(context, server);
  await page.getByRole("link", { name: "Open the plan" }).click();
  await expect.poll(() => tableX(page), { timeout: 60_000 }).toBe(5);

  // Somebody saves it in Studio, and then a table is moved here: one gesture, released.
  server.saveInStudio(PLAN);
  await page.evaluate(async (table) => {
    const { useEditorStore } = await import("/src/stores/editor-store.ts") as EditorModule;
    const token = useEditorStore.getState().beginHistoryGesture();
    useEditorStore.getState().updateObject(table, { positionX: 7 });
    if (token !== null) useEditorStore.getState().endHistoryGesture(token);
  }, TABLE);

  // From here on it is about what a person sees. The opening screen lies over the page for a while, and may come only
  // after the plan is there, so each look waits until the button could be pressed.
  const leadsThere = page.getByRole("button", { name: "Open it there" }).first();
  await leadsThere.click({ trial: true, timeout: 60_000 });
  await expect(page.getByText(SAVED_IN_STUDIO_SENTENCE).first()).toBeVisible();
  await expect(page.getByText("Your changes are kept on this device.").first()).toBeVisible();
  await expect(page.getByRole("button", { name: /^(Retry|Try again)$/u })).toHaveCount(0);
  await testInfo.attach("refused-desk", { body: await page.screenshot(), contentType: "image/png" });
  await page.setViewportSize({ width: 390, height: 844 });
  await expect(leadsThere).toBeInViewport({ ratio: 1 });
  await testInfo.attach("refused-phone", { body: await page.screenshot(), contentType: "image/png" });

  await leadsThere.click();
  await expect(page.getByRole("heading", { name: "Studio" })).toBeVisible({ timeout: 30_000 });
  expect(placeOf(page)).toBe(STUDIO);

  // Studio's own link to that work is this very address. It opens with the work, says that Studio has a newer version,
  // and does not offer to put this one over it: every save of it would be refused.
  await page.getByRole("link", { name: "Open the plan" }).click();
  await expect.poll(() => tableX(page), { timeout: 60_000 }).toBe(7);
  expect(placeOf(page)).toBe(`/plan/${PLAN}`);
  await leadsThere.click({ trial: true, timeout: 60_000 });
  await expect(leadsThere).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Show the newer version" }).first()).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: "Keep mine" })).toHaveCount(0);
  await testInfo.attach("back-with-the-work", { body: await page.screenshot(), contentType: "image/png" });

  // From here too the way to it works.
  await leadsThere.click();
  await expect(page.getByRole("heading", { name: "Studio" })).toBeVisible({ timeout: 30_000 });
  expect(placeOf(page)).toBe(STUDIO);
  expect(server.saves).toEqual([]);
});
