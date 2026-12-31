import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import { PlannerSaveServer, SAVE_API } from "./support/planner-save-server.js";

// ---------------------------------------------------------------------------
// E2E: "Plan Grand Hall" and "Plan this room" begin a plan in Trades Hall Studio
// where the site and the platform have it open, and in this planner where they
// do not. The links and their address stay as they are. Back goes to the page
// with the link, not round again. Whoever has a plan in Studio is told when it
// can't be opened, and is given no empty room in its place without a word.
//
// Studio's page is a stand-in of a line: only its address and its answer about
// whether it is open are the site's own.
// ---------------------------------------------------------------------------

test.describe.configure({ timeout: 120_000 });

interface Visit { readonly page: Page; readonly made: () => number; readonly plannerCode: () => number; plans: "made" | "not made"; studio: "open" | "closed" }

/** Somebody with no account, whose browser has not been here before. */
async function aVisitor(context: BrowserContext, plans: Visit["plans"]): Promise<Visit> {
  await context.addInitScript(() => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: null });
  });
  await new PlannerSaveServer().attach(context);
  const page = await context.newPage();
  let begun = 0, code = 0;
  page.on("request", (request) => {
    const { pathname } = new URL(request.url());
    if (request.method() === "POST" && pathname === "/public/configurations") begun += 1;
    if (/\/EditorPage\b/u.test(pathname)) code += 1;
  });
  const visit: Visit = { page, plans, studio: "open", made: () => begun, plannerCode: () => code };
  await context.route(`${SAVE_API}/plans/new`, (route) => route.fulfill({ json: { data: { open: visit.plans === "made" } } }));
  await context.route((url) => url.pathname === "/studio/state.json", (route) => route.fulfill({ json: { studio: visit.studio } }));
  await context.route((url) => url.pathname === "/studio/index.html", (route) =>
    route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Studio, a stand-in</title><h1>Studio</h1>" }));
  return visit;
}

const placeOf = (page: Page): string => {
  const { pathname, search } = new URL(page.url());
  return `${pathname}${search}`;
};

for (const size of [{ name: "a desk", width: 1366, height: 768 }, { name: "a phone", width: 390, height: 844 }]) {
  test(`on ${size.name}, a visitor's first plan begins in Studio from the front door and from a room's page, and Back goes there again`, async ({ context }) => {
    const { page, made, plannerCode } = await aVisitor(context, "made");
    await page.setViewportSize({ width: size.width, height: size.height });
    for (const [from, link] of [["/", "Plan Grand Hall"], ["/room/grand-hall", "Plan this room"]] as const) {
      await page.goto(from);
      await page.getByRole("link", { name: link, exact: true }).first().click();
      await expect(page.getByRole("heading", { name: "Studio" })).toBeVisible({ timeout: 60_000 });
      expect(placeOf(page)).toBe("/studio/index.html?plan=last");
      await page.goBack();
      await expect(page.getByRole("link", { name: link, exact: true }).first()).toBeVisible({ timeout: 60_000 });
      expect(placeOf(page)).toBe(from);
    }
    // None was begun in this planner on the way, and nobody waited for its code.
    expect([made(), plannerCode()]).toEqual([0, 0]);
  });
}

test("where the platform makes no such plans now, this planner begins one as before, and an empty one holds nobody back once it does", async ({ context }) => {
  const visit = await aVisitor(context, "not made");
  const { page, made, plannerCode } = visit;
  await page.goto("/plan");
  await expect.poll(() => placeOf(page), { timeout: 60_000 }).toMatch(/^\/plan\/[^/?]+$/u);
  expect(made()).toBe(1);
  // The count above of nought means something: this is how it looks when the planner's code does come.
  expect(plannerCode()).toBeGreaterThan(0);

  visit.plans = "made";
  await page.goto("/plan");
  await expect(page.getByRole("heading", { name: "Studio" })).toBeVisible({ timeout: 60_000 });
  expect([placeOf(page), made()]).toEqual(["/studio/index.html?plan=last", 1]);
});

test("somebody whose last plan is in Studio hears that it can't be opened while Studio is closed, and chooses what then", async ({ context }) => {
  const visit = await aVisitor(context, "made");
  const { page, made } = visit;
  visit.studio = "closed";
  // What Studio's own page has left in this browser: a plan with something in it.
  await context.addInitScript(() => {
    localStorage.setItem("vv:bridge:1:begun/anonymous", JSON.stringify([{ planId: "0b9a6a52-61f4-4a0e-9f0c-0d6a2f1c6e11", at: "2026-12-30T10:00:00.000Z", workedAt: "2026-12-30T11:00:00.000Z" }]));
  });
  await page.goto("/plan");
  await expect(page.getByRole("heading", { name: "Your last plan can’t be opened just now" })).toBeVisible({ timeout: 60_000 });
  expect([placeOf(page), made()]).toEqual(["/plan", 0]);

  visit.studio = "open";
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByRole("heading", { name: "Studio" })).toBeVisible({ timeout: 60_000 });
  expect(placeOf(page)).toBe("/studio/index.html?plan=last");

  visit.studio = "closed";
  await page.goto("/plan");
  await page.getByRole("button", { name: "Plan here" }).click();
  await expect.poll(() => placeOf(page), { timeout: 60_000 }).toMatch(/^\/plan\/[^/?]+$/u);
  expect(made()).toBe(1);
});
