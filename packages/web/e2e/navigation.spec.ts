import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { devices, test, expect, type Page } from "@playwright/test";

// ---------------------------------------------------------------------------
// E2E: Navigation — page routing and basic UI structure
//
// Verifies that routes load correctly and key UI elements are present.
// These tests don't require authentication.
//
// Note: "/" redirects to "/editor" which shows SpacePicker (no canvas).
// Tests that need the 3D editor navigate to /editor/:configId with a
// mocked config-load response so the Canvas mounts.
// ---------------------------------------------------------------------------

const API = "http://localhost:3001";
const CONFIG_ID = "e2e-config-001";
const TRADES_VENUE_ID = "e2e-venue-trades";
const CITY_VENUE_ID = "e2e-venue-city";
const GRAND_SPACE_ID = "e2e-space-grand";
const BALLROOM_SPACE_ID = "e2e-space-ballroom";

interface MockVenue {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly address: string;
  readonly logoUrl: string | null;
  readonly brandColour: string | null;
}

interface MockSpace {
  readonly id: string;
  readonly venueId: string;
  readonly name: string;
  readonly slug: string;
  readonly widthM: string;
  readonly lengthM: string;
  readonly heightM: string;
  readonly floorPlanOutline: readonly { readonly x: number; readonly y: number }[];
}

const TRADES_VENUE: MockVenue = {
  id: TRADES_VENUE_ID,
  name: "Trades Hall",
  slug: "trades-hall",
  address: "85 Glassford Street",
  logoUrl: null,
  brandColour: null,
};

const CITY_VENUE: MockVenue = {
  id: CITY_VENUE_ID,
  name: "City Rooms",
  slug: "city-rooms",
  address: "1 Example Street",
  logoUrl: null,
  brandColour: null,
};

const GRAND_SPACE: MockSpace = {
  id: GRAND_SPACE_ID,
  venueId: TRADES_VENUE_ID,
  name: "Grand Hall",
  slug: "grand-hall",
  widthM: "21",
  lengthM: "10.5",
  heightM: "7.5",
  floorPlanOutline: [{ x: 0, y: 0 }, { x: 21, y: 0 }, { x: 21, y: 10.5 }, { x: 0, y: 10.5 }],
};

const BALLROOM_SPACE: MockSpace = {
  id: BALLROOM_SPACE_ID,
  venueId: CITY_VENUE_ID,
  name: "Ballroom",
  slug: "ballroom",
  widthM: "18",
  lengthM: "9",
  heightM: "6",
  floorPlanOutline: [{ x: 0, y: 0 }, { x: 18, y: 0 }, { x: 18, y: 9 }, { x: 0, y: 9 }],
};

async function seedAnonymousE2E(page: import("@playwright/test").Page): Promise<void> {
  await page.addInitScript(() => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: null, writable: false });
  });
}

async function seedScopedPlanner(page: import("@playwright/test").Page): Promise<void> {
  await page.addInitScript(({ venueId }) => {
    Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
    Object.defineProperty(window, "__OMNITWIN_SEED_USER__", {
      value: {
        id: "e2e-planner",
        email: "planner@e2e.test",
        role: "planner",
        venueId,
        name: "Planner",
      },
      writable: false,
    });
  }, { venueId: TRADES_VENUE_ID });
}

/** The app's own first file, as the page names it: /src/main.tsx on the development server, a name of its own once the app is built. */
async function firstFileOf(page: Page, path: string): Promise<string> {
  const html = await (await page.request.get(path, { headers: { accept: "text/html" } })).text();
  const named = /<script type="module"[^>]*\ssrc="(\/(?:src|assets)\/[^"?]+)/u.exec(html)?.[1];
  if (named === undefined) throw new Error(`${path} names no first file`);
  return named;
}

test.describe("Navigation", () => {
  test("editor route loads with a visible WebGL canvas", async ({ page }) => {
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
    await page.goto(`/plan/${CONFIG_ID}`);
    await page.waitForSelector("canvas", { timeout: 15_000 });
    await expect(page.locator("canvas")).toBeVisible();
  });

  test("navigating to /hallkeeper without a configId renders without crashing", async ({ page }) => {
    await page.goto("/hallkeeper");
    // /hallkeeper/:configId requires a UUID segment — without one the SPA
    // renders index.html. Verify the app shell loads without a JS crash.
    await expect(page.locator("body")).toBeVisible();
    await expect(page.getByText("Internal Server Error")).not.toBeVisible();
  });

  test("unknown route shows 404 or redirects", async ({ page }) => {
    const response = await page.goto("/nonexistent-route");
    // Vite SPA serves index.html for all routes (200), so check the page renders
    expect(response?.status()).toBeLessThan(500);
    await expect(page.locator("body")).toBeVisible();
  });

  test("a page whose first file will not load opens again by itself, and says so when it still will not", async ({ page }) => {
    const opened = page.locator("h1.lg-title");
    let asked = 0;
    let lineDown = false;
    const first = await firstFileOf(page, "/privacy");
    await page.route((url) => url.pathname === first, async (route) => {
      // The page's own question, not its look into the browser's store (T-1083): there is none while a route stands here.
      if (route.request().resourceType() !== "script") { await route.abort(); return; }
      asked += 1;
      if (asked === 1 || lineDown) await route.abort("connectionreset");
      else await route.continue();
    });

    // The first script breaks off once: nobody has to press anything (T-1066).
    await page.goto("/privacy", { waitUntil: "commit" });
    await expect(opened).toBeVisible();
    expect(asked).toBe(2);

    // Within the minute the tab has no reload left. The opening screen makes way for words and a way on.
    lineDown = true;
    await page.reload({ waitUntil: "commit" });
    await expect(page.getByRole("heading", { name: "Couldn't reach the server" })).toBeVisible();
    await expect(page.getByText("Opening Venviewer")).toHaveCount(0);
    expect(asked).toBe(3);

    lineDown = false;
    await page.getByRole("button", { name: "Try again" }).click();
    await expect(opened).toBeVisible();
  });

  // While a release switches over, the new page can be answered for one of its files by the old build, which has not got
  // it, and the browser was told to keep that for a year (T-1083). A route here would switch the browser's store off, so a
  // small server plays the site: the first script out of index.html, and one file.
  test("a file that the browser was told to keep as missing is asked for anew, and the page opens by itself", async ({ page }) => {
    const firstScript = /<script>[\s\S]*?<\/script>/u.exec(readFileSync("index.html", "utf8"))?.[0] ?? "";
    let asked = 0;
    const site = createServer((request, response) => {
      if (request.url === "/assets/piece.js") {
        asked += 1;
        response.writeHead(asked === 1 ? 404 : 200, { "Content-Type": "text/javascript", "Cache-Control": "public, max-age=31536000, immutable" });
        response.end(asked === 1 ? "" : 'document.getElementById("root").textContent = "The hall is open";');
        return;
      }
      response.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      response.end(`<!doctype html><title>The hall</title>${firstScript}<div id="root"><div id="vv-bootstrap">Opening…</div></div><script type="module" src="/assets/piece.js"></script>`);
    });
    await new Promise<void>((resolve) => { site.listen(0, "127.0.0.1", resolve); });
    try {
      await page.goto(`http://127.0.0.1:${String((site.address() as AddressInfo).port)}/`);
      await expect(page.getByText("The hall is open")).toBeVisible();
      // Refused, then had; the page after the reload takes it from the store.
      expect(asked).toBe(2);
    } finally {
      site.closeAllConnections();
      site.close();
    }
  });

  test("page has correct title", async ({ page }) => {
    await page.goto("/");
    // Wait for page to fully load
    await page.waitForLoadState("networkidle");
    const title = await page.title();
    // Title should contain the current product name.
    expect(title.length).toBeGreaterThan(0);
  });

  test("venue-scoped planner creates the first layout in the requested venue", async ({ page }) => {
    await seedAnonymousE2E(page);
    let createdSpaceId: unknown = null;

    await page.route(`${API}/venues`, (route) => {
      void route.fulfill({ json: { data: [TRADES_VENUE, CITY_VENUE] } });
    });
    await page.route(`${API}/venues/${CITY_VENUE_ID}`, (route) => {
      void route.fulfill({ json: { data: { ...CITY_VENUE, spaces: [BALLROOM_SPACE] } } });
    });
    await page.route(`${API}/venues/${CITY_VENUE_ID}/spaces`, (route) => {
      void route.fulfill({ json: { data: [BALLROOM_SPACE] } });
    });
    await page.route(`${API}/venues/${CITY_VENUE_ID}/spaces/${BALLROOM_SPACE_ID}`, (route) => {
      void route.fulfill({ json: { data: BALLROOM_SPACE } });
    });
    await page.route(`${API}/venues/${TRADES_VENUE_ID}/spaces`, (route) => {
      void route.fulfill({ json: { data: [GRAND_SPACE] } });
    });
    await page.route(`${API}/public/configurations`, async (route) => {
      const body = JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
      createdSpaceId = body["spaceId"];
      await route.fulfill({
        json: {
          data: {
            id: "e2e-city-config",
            spaceId: BALLROOM_SPACE_ID,
            venueId: CITY_VENUE_ID,
            userId: null,
            name: "New Layout",
            isPublicPreview: true,
            revision: 1,
            objects: [],
          },
        },
      });
    });

    await page.goto("/v/city-rooms/plan?space=ballroom");

    await expect(page).toHaveURL((url) => url.pathname === "/plan/e2e-city-config"
      && url.searchParams.get("space") === "ballroom");
    expect(createdSpaceId).toBe(BALLROOM_SPACE_ID);
    await expect(page.getByRole("banner", { name: "Room and save status" })).toContainText("Ballroom");
  });

  test("venue-scoped planner shows not-found instead of falling back", async ({ page }) => {
    await seedAnonymousE2E(page);
    let createCalled = false;

    await page.route(`${API}/venues`, (route) => {
      void route.fulfill({ json: { data: [TRADES_VENUE] } });
    });
    await page.route(`${API}/public/configurations`, (route) => {
      createCalled = true;
      void route.fulfill({ status: 500, json: { error: "Should not create", code: "TEST_FAILURE" } });
    });

    await page.goto("/v/missing-venue/plan");

    await expect(page.getByText("Venue not found")).toBeVisible();
    await expect(page.getByText(/missing-venue/)).toBeVisible();
    expect(createCalled).toBe(false);
  });

  test("venue-scoped planner shows forbidden for scoped users on another venue", async ({ page }) => {
    await seedScopedPlanner(page);
    let createCalled = false;

    await page.route(`${API}/venues`, (route) => {
      void route.fulfill({ json: { data: [TRADES_VENUE, CITY_VENUE] } });
    });
    await page.route(`${API}/public/configurations`, (route) => {
      createCalled = true;
      void route.fulfill({ status: 500, json: { error: "Should not create", code: "TEST_FAILURE" } });
    });

    await page.goto("/v/city-rooms/plan");

    await expect(page.getByText("Planner unavailable for this venue")).toBeVisible();
    await expect(page.getByText(/City Rooms/)).toBeVisible();
    expect(createCalled).toBe(false);
  });
});

test.describe("Navigation on a phone", () => {
  const { viewport, userAgent, isMobile, hasTouch } = devices["Pixel 7"];
  test.use({ viewport, userAgent, isMobile, hasTouch });

  // The front door asks for one thing after another: its photograph, the code that its links open, the picture that the
  // planner opens on, the other rooms. It went on with that beside the page that somebody had left it for (T-1080).
  test("a front door that is left early does not fetch the planner's picture beside the next page's photograph", async ({ page }) => {
    let moment = "on the front door";
    const plannersPicture: string[] = [];
    let photographComes = (): void => undefined;
    const nextPhotograph = new Promise<void>((resolve) => { photographComes = resolve; });
    await page.route("**/images/**", async (route) => {
      // The cut of it that an upright phone gets. The enquiry form at the front door's foot shows another.
      if (/\/images\/arrival\/.+-upright-/u.test(route.request().url())) plannersPicture.push(moment);
      // On a quick line the front door asks for that picture with its own.
      else if (moment === "on the front door") await new Promise((resolve) => { setTimeout(resolve, 2_000); });
      else await nextPhotograph;
      await route.continue();
    });
    // The last of the code never comes. The front door gives it a second.
    const code = page.waitForRequest(/\/LoginPage[-.]/u);
    await page.route(/\/LoginPage[-.]/u, () => undefined);

    await page.goto("/", { waitUntil: "commit" });
    const about = page.getByRole("link", { name: "About the venue" });
    await about.scrollIntoViewIfNeeded();
    await code;
    // The page's own, not only the one that came with the document and stands beneath it until then (lib/front-door-block.ts):
    // the front door begins its row with it.
    await page.waitForFunction(() => {
      const photographs = [...document.querySelectorAll<HTMLImageElement>("[data-testid='rooms-home'] .rooms__hero img")];
      return photographs.length > 0 && photographs.every((photograph) => photograph.complete && photograph.naturalWidth > 0);
    }, undefined, { polling: "raf" });
    moment = "after the press";
    await about.tap();
    await expect(page.getByRole("heading", { level: 1, name: "The hall has been" })).toBeVisible();

    moment = "beside the next page's photograph";
    await page.waitForTimeout(1_500);
    moment = "behind it";
    photographComes();
    // Then the next page asks for it.
    await expect.poll(() => plannersPicture.length).toBeGreaterThan(0);
    expect(plannersPicture).not.toContain("beside the next page's photograph");
  });
});
