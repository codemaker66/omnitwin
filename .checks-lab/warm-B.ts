import { chromium, type Page } from "@playwright/test";
import { captureLaunchOptions } from "./capture-launch.js";
import { API, CONFIG_ID, GRAND_HALL_SPACE, PLAN_CONFIG, VENUE, stubPlannerBootstrap } from "./plan-bootstrap.js";
import { NOWHERE, THIS_MACHINE, sayTheGraphicsAreWarm, toTheLog, warnOnTheRun, type WithBaseUrl } from "./warm-the-server.js";

// ---------------------------------------------------------------------------
// The global setup of a run against the built app, used when E2E_WARM_UP is 1.
//
// Nothing there is transformed on first use, so no server has to be warmed.
// The machine has to be: Mesa, which draws these cases, keeps every shader it
// has built on the disk, and a hosted runner starts with none. The first case
// that opened the planner then built all of the hall's inside its own limits.
// It took five to seven seconds longer than the same case later on, and one
// such case failed on the furniture list, whose entrance waits for the frames
// that the building holds up.
//
// So the furnished hall is drawn here once before the first case, on a phone's
// screen with its furniture list opened and on a desk's, outside every case's
// time. Each case still opens the planner for itself and draws it anew.
// ---------------------------------------------------------------------------

/** The Grand Hall with one round table in it, which is what most of the planner's cases open. */
const FURNISHED_HALL = {
  ...PLAN_CONFIG,
  spaceId: GRAND_HALL_SPACE.id,
  objects: [{
    id: "e2e-warm-up-table", configurationId: CONFIG_ID, assetDefinitionId: "a1ef4d89-7786-5878-bee1-87b3fac28200",
    positionX: "0", positionY: "0", positionZ: "0", rotationX: "0", rotationY: "0", rotationZ: "0",
    scale: "1", sortOrder: 0, metadata: null,
  }],
};

/** How long the drawing may take before it is given up. */
const DRAWN_LIMIT_MS = 60_000;

const seconds = (since: number): string => `${((Date.now() - since) / 1000).toFixed(1)} s`;

/** On a phone: the furniture list opened and closed. A press waits until what it presses stands still, so the list has come in when the second one lands. */
async function openTheList(page: Page): Promise<void> {
  await page.getByTestId("planner-toolbar").getByRole("button", { name: "Add", exact: true }).click();
  const list = page.getByRole("region", { name: "Furniture catalogue", exact: true });
  await list.getByRole("button", { name: "Close furniture catalogue" }).click();
  await list.waitFor({ state: "hidden" });
}

/** On a desk: a click on the floor, and the furniture list by its key. */
async function clickTheFloor(page: Page): Promise<void> {
  await page.locator("canvas").first().click();
  await page.keyboard.press("f");
  await page.getByTestId("furniture-panel").waitFor();
}

const SCREENS = [
  { name: "a small phone", width: 320, height: 568, use: openTheList },
  { name: "a phone", width: 390, height: 844, use: openTheList },
  { name: "a desk", width: 1280, height: 720, use: clickTheFloor },
];

/**
 * Draws the hall on both screens and says how long each took. Only the built app answers it, and only by reading: what
 * the planner asks of the API is answered here, everything else is refused, and the browser reaches every address but
 * the server's own through a proxy where nothing listens.
 */
async function drawTheHall(baseURL: string): Promise<string> {
  const { origin, hostname, host } = new URL(baseURL);
  if (!THIS_MACHINE.has(hostname)) throw new Error(`${origin} is not on this machine`);
  const time = { up: false };
  const browser = await chromium.launch({ ...captureLaunchOptions, proxy: { server: NOWHERE, bypass: `<-loopback>,${host}` } });
  // Drawing has no limit of its own, so the browser is closed under it when the time is up.
  const limit = setTimeout(() => { time.up = true; void browser.close(); }, DRAWN_LIMIT_MS);
  try {
    const context = await browser.newContext({ serviceWorkers: "block" });
    context.setDefaultTimeout(DRAWN_LIMIT_MS);
    // The Grand Assembly plays a furnished layout the first time it opens on a device: the cases turn it off too.
    await context.addInitScript(() => { window.localStorage.setItem("venviewer.assembly", "off"); });
    await context.route("**/*", (route) => {
      const asked = route.request();
      return new URL(asked.url()).origin === origin && asked.method() === "GET" ? route.continue() : route.abort();
    });
    const open = async (width: number, height: number): Promise<Page> => {
      const page = await context.newPage();
      await page.setViewportSize({ width, height });
      await stubPlannerBootstrap(page);
      await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => route.fulfill({ json: { data: FURNISHED_HALL } }));
      await page.route(`${API}/venues/${VENUE.id}/spaces/${GRAND_HALL_SPACE.id}`, (route) => route.fulfill({ json: { data: GRAND_HALL_SPACE } }));
      await page.route(`${API}/assets/runtime-packages/latest*`, (route) => route.fulfill({ json: { data: null } }));
      await page.goto(`${origin}/plan/${CONFIG_ID}`);
      // The canvas and the curtain mount together; the curtain goes once the hall has been drawn.
      await page.locator("canvas").first().waitFor();
      await page.getByTestId("planner-threshold").waitFor({ state: "detached" });
      return page;
    };

    const took: string[] = [];
    for (const screen of SCREENS) {
      const started = Date.now();
      const page = await open(screen.width, screen.height);
      await screen.use(page);
      took.push(`${screen.name} in ${seconds(started)}`);
      await page.close();
    }
    return took.join(", ");
  } catch (error) {
    if (time.up) throw new Error(`it was not drawn after ${String(DRAWN_LIMIT_MS / 1000)} s`, { cause: error });
    throw error;
  } finally {
    clearTimeout(limit);
    await browser.close();
  }
}

/**
 * It never stops the run: a planner that does not open is for the cases to report, one by one. It says so on the run's
 * page instead, since a warm-up that stopped working unnoticed would bring the first case's cost back unseen.
 */
export default async function warmTheGraphics(config: WithBaseUrl): Promise<void> {
  toTheLog(await sayTheGraphicsAreWarm());
  try {
    const baseURL = config.projects[0]?.use.baseURL;
    if (baseURL === undefined) throw new Error("the run has no base URL");
    toTheLog(`The planner's hall: drawn once before the first case, ${await drawTheHall(baseURL)}.`);
  } catch (error) {
    const line = `The planner's hall could not be drawn before the first case (${(error instanceof Error ? error.message.split("\n")[0] ?? "" : String(error)).replace(/\.$/u, "")}); the first planner case will build its shaders itself.`;
    warnOnTheRun("Graphics warm-up", line);
    toTheLog(line);
  }
}
