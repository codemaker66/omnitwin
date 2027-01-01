import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Browser, type BrowserContext, type Page, type Route } from "@playwright/test";
import { anyText, dice, EXTREME_TEXTS, seedFrom, type Dice } from "../../src/test/fuzz/seeded.js";
import { API_ORIGIN, WEB_ORIGIN } from "../journeys/support/addresses.js";
import { journeyStack, signIn, type JourneyPerson, type JourneyStack } from "../journeys/support/stack.js";

// ---------------------------------------------------------------------------
// The browser monkey: presses, types, drags, goes back and resizes at random
// on every page, while the API answers badly, and looks for a page that breaks.
//
//   pnpm --filter @omnitwin/api journeys:stack        (once, in another window)
//   pnpm --filter @omnitwin/web exec playwright test -c playwright.fuzz.config.ts
//   (-g "the office" keeps to a group, FUZZ_PAGE=/pricing to a page and FUZZ_WEATHER=translated to a weather;
//   FUZZ_SEED=7 repeats a run; FUZZ_SECONDS=60 stays longer on each page)
//
// It runs against the journeys' stack (e2e/journeys/README.md): the real API
// on a disposable database. Its answers are the real ones, and the monkey
// spoils some of them on the way: an error in the API's own shape or a
// gateway's page, every list emptied, one field gone or null, late, or never.
//
// A find is an error nobody caught, the recovery screen, or a page with
// nothing on it. Signing in goes without Clerk here, so the sign-in page,
// which needs it, cannot be drawn: the monkey turns back there. An error only written to the console is listed apart. Each
// is written with the seed and the last things the monkey did, under
// test-results/fuzz-monkey/. The same seed starts the same way; the clock decides
// how far it gets, so the list of steps is what a repeat should follow.
// ---------------------------------------------------------------------------

const SEED = Number(process.env["FUZZ_SEED"] ?? Date.now() % 1_000_000);
const SECONDS = Number(process.env["FUZZ_SECONDS"] ?? 20);
const REPORT = join(import.meta.dirname, "../../test-results/fuzz-monkey");

/** What the sign-in page says where there is no Clerk. */
const NO_CLERK = "within the <ClerkProvider";

type Who = keyof JourneyStack["people"] | null;
/** How the API answers while a page is tried. */
type Weather = "fair" | "errors" | "empty" | "holes" | "slow" | "translated";
const WEATHERS: readonly [Weather, ...Weather[]] = ["fair", "errors", "empty", "holes", "slow", "translated"];

interface Group { readonly name: string; readonly as: Who; readonly pages: (stack: JourneyStack) => readonly string[] }

const DESKS = ["enquiries", "pipeline", "reviews", "analytics", "proposals", "pricing", "search", "loadouts", "settings", "team", "inventory", "rota", "onboarding", "admin", "stuckWork", "nights"];

const GROUPS: readonly Group[] = [
  { name: "the front door", as: null, pages: () => ["/", "/pricing", "/welcome", "/trades-house", "/trades-house/discover-your-craft", "/work-in-progress", "/landing", "/demo", "/fresh"] },
  { name: "public pages", as: null, pages: () => ["/venues/trades-hall/rooms/grand-hall", "/room/saloon", "/captures", "/privacy", "/terms", "/accessibility", "/sheet-check", "/deposit-return", "/no-such-page"] },
  { name: "links people are sent", as: null, pages: () => ["/proposal/none", "/proposal-share/none", "/supplier-share/none", "/plan-view/none", "/plan/none/guests", "/plan/none/guests/paper", "/events/none", "/blueprint", "/oauth-consent?x=1", "/onboard"] },
  { name: "the planner", as: null, pages: () => ["/plan", "/plan?space=saloon", "/plan/none", "/v/trades-hall/plan"] },
  { name: "the tour", as: null, pages: () => ["/tour", "/venues/trades-hall/twin", "/living-hall"] },
  { name: "the office, first half", as: "admin", pages: () => DESKS.slice(0, 8).map((desk) => `/dashboard?view=${desk}`) },
  { name: "the office, second half", as: "admin", pages: () => DESKS.slice(8).map((desk) => `/dashboard?view=${desk}`) },
  { name: "the Diary", as: "staff", pages: (stack) => ["/diary", "/diary?view=month", "/diary?view=day&date=2028-02-29", "/diary?view=week&date=0000-00-00", `/diary?booking=${stack.moveAHold.hold.bookingId}`, "/dashboard", "/event-architect"] },
  { name: "the hallkeeper", as: "hallkeeper", pages: () => ["/hallkeeper/today", "/hallkeeper/rooms", "/hallkeeper/none", "/diary", "/ops/events/none", "/ops/handoff/none"] },
  { name: "someone in the wrong place", as: "hallkeeper", pages: (stack) => [`/dashboard?view=search&client=${stack.findAClient.standsAs.contactId}`, "/dashboard?view=admin", "/dashboard?view=__proto__", "/editor", "/app", "/account/allergy-notes"] },
];

interface Find { readonly kind: "error nobody caught" | "recovery screen" | "nothing on the page"; readonly page: string; readonly at: string; readonly weather: Weather; readonly words: string; readonly steps: readonly string[] }

// --- The weather -------------------------------------------------------------

/** The same JSON with every list empty, or with one field in five null or gone. */
function spoiled(value: unknown, weather: "empty" | "holes", roll: Dice): unknown {
  if (Array.isArray(value)) return weather === "empty" ? [] : value.map((item) => spoiled(item, weather, roll));
  if (typeof value !== "object" || value === null) return value;
  const kept: Record<string, unknown> = {};
  for (const [name, item] of Object.entries(value)) {
    if (weather === "holes" && roll.chance(0.04)) { if (roll.chance(0.5)) kept[name] = null; continue; }
    kept[name] = spoiled(item, weather, roll);
  }
  return kept;
}

/** Answers the page's own requests to the API as this weather has it, and lets nothing leave this machine. */
async function setWeather(context: BrowserContext, now: { weather: Weather }, roll: Dice): Promise<void> {
  const answer = async (route: Route): Promise<void> => {
    const url = new URL(route.request().url());
    if (url.origin === WEB_ORIGIN || url.protocol === "data:" || url.protocol === "blob:") { await route.continue(); return; }
    if (url.origin !== API_ORIGIN) { await route.abort("connectionrefused"); return; }
    if (route.request().method() === "OPTIONS" || now.weather === "fair" || now.weather === "translated" || !roll.chance(0.6)) { await route.continue(); return; }
    const headers = { "access-control-allow-origin": WEB_ORIGIN, "access-control-allow-credentials": "true" };
    if (now.weather === "errors") {
      const kind = roll.between(0, 7);
      if (kind === 0) { await route.abort("connectionreset"); return; }
      if (kind === 1) { await route.fulfill({ status: 502, headers, contentType: "text/html", body: "<html><h1>Bad gateway</h1></html>" }); return; }
      if (kind === 2) { await route.fulfill({ status: 200, headers, contentType: "application/json", body: roll.pick(["", "null", "[]", "{}", "{\"data\":null}", "{\"data\":[]}", "{"]) }); return; }
      const status = roll.pick([500, 503, 403, 404, 401, 409, 422, 429]);
      await route.fulfill({ status, headers, contentType: "application/json", body: JSON.stringify({ error: "Refused by the monkey.", code: roll.pick(["INTERNAL_ERROR", "FORBIDDEN", "NOT_FOUND", "VALIDATION_ERROR", "CONFLICT"]) }) });
      return;
    }
    if (now.weather === "slow") {
      // One in four is never answered: the page's own patience is what is tried.
      if (roll.chance(0.25)) return;
      await new Promise((done) => { setTimeout(done, roll.between(300, 3_000)); });
      await route.continue();
      return;
    }
    const real = await route.fetch();
    const text = await real.text();
    let body = text;
    try { body = JSON.stringify(spoiled(JSON.parse(text), now.weather, roll)); } catch { /* not JSON: as it came */ }
    await route.fulfill({ response: real, body });
  };
  // A request whose page has gone can no longer be answered, and need not be.
  await context.route(/.*/u, (route) => answer(route).catch(() => route.abort().catch(() => undefined)));
}

/**
 * What a browser's own translation does to a page: every text is taken out and
 * a <font> with other words is put where it stood. React still holds the text
 * it made, and fails if it then removes it from where it no longer is.
 */
async function translate(page: Page): Promise<void> {
  await page.evaluate(() => {
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [];
    while (walker.nextNode() !== null) if (walker.currentNode instanceof Text) texts.push(walker.currentNode);
    for (const text of texts) {
      const parent = text.parentElement;
      if (parent === null || text.data.trim() === "" || parent.closest("script, style, noscript, font, svg, textarea, [translate='no'], .notranslate") !== null) continue;
      const tag: string = "font";
      const outer = document.createElement(tag);
      const inner = document.createElement(tag);
      inner.textContent = `¿${text.data}?`;
      outer.append(inner);
      text.replaceWith(outer);
    }
  });
}

// --- The hands ---------------------------------------------------------------

interface Target { readonly x: number; readonly y: number; readonly says: string; readonly types: boolean; readonly isSelect: boolean }

/** What a person could press or type into on the screen as it stands. */
async function targets(page: Page): Promise<readonly Target[]> {
  return page.evaluate(() => {
    const found: Target[] = [];
    for (const element of document.querySelectorAll("button, a[href], input, select, textarea, summary, [role=button], [role=tab], [role=option], [role=menuitem], [role=checkbox], [role=switch], [role=radio], [role=slider], [tabindex='0'], [draggable=true], canvas, label")) {
      const box = element.getBoundingClientRect();
      const x = box.left + box.width / 2;
      const y = box.top + box.height / 2;
      if (box.width < 2 || box.height < 2 || x < 0 || y < 0 || x >= window.innerWidth || y >= window.innerHeight) continue;
      const top = document.elementFromPoint(x, y);
      if (top === null || !(element.contains(top) || top.contains(element))) continue;
      const types = element instanceof HTMLTextAreaElement || (element instanceof HTMLInputElement && !["checkbox", "radio", "button", "submit", "file", "range", "color"].includes(element.type));
      const name = element.getAttribute("aria-label") ?? (element.textContent ?? "").trim().replaceAll(/\s+/gu, " ");
      found.push({ x, y, types, isSelect: element instanceof HTMLSelectElement, says: `${element.tagName.toLowerCase()} "${name.slice(0, 50)}"` });
    }
    return found;
  });
}

const KEYS: readonly [string, ...string[]] = ["Escape", "Enter", "Tab", "Shift+Tab", "ArrowDown", "ArrowUp", "ArrowLeft", "ArrowRight", "Space", "Delete", "Backspace", "Control+z", "Control+a", "Home", "End", "PageDown", "g", "r", "/", "?"];
const SIZES: readonly [readonly [number, number], ...(readonly [number, number])[]] = [[1280, 720], [390, 844], [320, 568], [768, 1024], [1920, 1080], [844, 390]];

/** One thing a person might do next, done; and what it was. */
async function doSomething(page: Page, roll: Dice): Promise<string> {
  const choice = roll.between(0, 99);
  if (choice < 4) { await page.goBack({ waitUntil: "commit", timeout: 3_000 }).catch(() => null); return "went back"; }
  if (choice < 6) { await page.goForward({ waitUntil: "commit", timeout: 3_000 }).catch(() => null); return "went forward"; }
  if (choice < 9) { const [width, height] = roll.pick(SIZES); await page.setViewportSize({ width, height }); return `made the window ${String(width)} by ${String(height)}`; }
  if (choice < 13) { const down = roll.between(-600, 1_200); await page.mouse.wheel(0, down); return `scrolled ${String(down)}`; }
  if (choice < 25) { const key = roll.pick(KEYS); await page.keyboard.press(key); return `pressed ${key}`; }
  const all = await targets(page);
  const target = all[roll.between(0, Math.max(0, all.length - 1))];
  if (target === undefined) { await page.mouse.click(roll.between(5, 300), roll.between(5, 500)); return "clicked where nothing is"; }
  if (choice < 32) {
    await page.mouse.move(target.x, target.y);
    await page.mouse.down();
    await page.mouse.move(target.x + roll.between(-300, 300), target.y + roll.between(-300, 300), { steps: 6 });
    if (roll.chance(0.2)) await page.keyboard.press("Escape");
    await page.mouse.up();
    return `dragged ${target.says}`;
  }
  await page.mouse.click(target.x, target.y, { clickCount: roll.chance(0.15) ? 2 : 1 });
  if (target.types) {
    const text = (roll.chance(0.5) ? roll.pick(EXTREME_TEXTS) : anyText(roll)).slice(0, 600);
    await page.keyboard.press("Control+a");
    await page.keyboard.insertText(text);
    if (roll.chance(0.5)) await page.keyboard.press("Enter");
    return `typed ${JSON.stringify(text.slice(0, 60))} into ${target.says}`;
  }
  if (target.isSelect) { await page.keyboard.press(roll.pick(["ArrowDown", "ArrowUp", "End"])); await page.keyboard.press("Enter"); }
  return `clicked ${target.says}`;
}

/** What is wrong with the page as it stands, or null. */
async function broken(page: Page): Promise<Pick<Find, "kind" | "words"> | null> {
  return page.evaluate(() => {
    const recovery = document.querySelector("[data-testid^='error-boundary-']");
    if (recovery !== null) return { kind: "recovery screen" as const, words: (recovery.textContent ?? "").slice(0, 400) };
    // Back past the first page is the browser's own empty one.
    if (document.readyState !== "complete" || window.location.protocol === "about:") return null;
    const root = document.getElementById("root") ?? document.body;
    if ((root.textContent ?? "").trim() === "" && root.querySelector("img, canvas, svg, video, input") === null) return { kind: "nothing on the page" as const, words: document.body.innerHTML.slice(0, 300) };
    return null;
  });
}

async function tryPage(browser: Browser, who: JourneyPerson | null, path: string, weather: Weather, roll: Dice, finds: Find[], consoleErrors: Map<string, string>): Promise<number> {
  const context = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block", timezoneId: "Europe/London", acceptDownloads: false, viewport: { width: 1280, height: 720 } });
  const steps: string[] = [];
  let done = 0;
  try {
    const now = { weather };
    await setWeather(context, now, roll);
    if (who !== null) await signIn(context, who, { metTheDiaryBefore: roll.chance(0.5) });
    // What the app itself reports and goes on without (a floor that could not be fetched) is no crash: it is listed beside the console's errors.
    const list = (text: string): void => {
      if (!consoleErrors.has(text.slice(0, 160))) consoleErrors.set(text.slice(0, 160), `${path} in ${weather} weather after ${steps.slice(-3).join("; ")}\n${text.slice(0, 1_200)}`);
    };
    await context.exposeFunction("reportError", (error: unknown) => { list(`The app reported and went on: ${String(error)}`); });
    const page = await context.newPage();
    // The recovery screen says nothing of what broke. The browser does: these are the errors it wrote down since the page was last seen whole.
    let wrote: string[] = [];
    const keep = (kind: Find["kind"], words: string): void => { finds.push({ kind, words: words.slice(0, 1_500), page: path, at: page.url().replace(WEB_ORIGIN, ""), weather, steps: steps.slice(-25) }); };
    page.on("pageerror", (error) => { if (!error.message.includes(NO_CLERK)) keep("error nobody caught", `${error.name}: ${error.message}\n${error.stack ?? ""}`); });
    page.on("dialog", (dialog) => { void (roll.chance(0.5) ? dialog.accept() : dialog.dismiss()).catch(() => undefined); });
    page.on("popup", (popup) => { void popup.close().catch(() => undefined); });
    page.on("console", (message) => {
      const text = message.text();
      if (message.type() === "error" && !text.startsWith("Failed to load resource")) wrote.push(text);
      if (message.type() === "error" && !text.startsWith("Failed to load resource") && !text.includes(NO_CLERK) && !text.includes("LoginPage")) list(text);
    });
    const open = async (): Promise<void> => {
      wrote = [];
      await page.goto(path, { waitUntil: "domcontentloaded", timeout: 60_000 });
      await page.waitForFunction(() => (document.getElementById("root")?.textContent ?? "").trim().length > 20, null, { timeout: 15_000 }).catch(() => undefined);
      steps.push(`opened ${path}`);
    };
    await open();
    const until = Date.now() + SECONDS * 1_000;
    while (Date.now() < until) {
      if (weather === "translated" && roll.chance(0.3)) { await translate(page).catch(() => undefined); steps.push("translated the page"); }
      // A step can meet a page that is on its way out: the next look says whether that is all it was.
      steps.push(await doSomething(page, roll).catch((error: unknown) => `could not: ${error instanceof Error ? error.message.split("\n")[0] ?? "" : ""}`));
      done += 1;
      await page.waitForTimeout(roll.between(20, 160));
      if (page.url() === "about:blank") { await open(); continue; }
      const first = await broken(page).catch(() => null);
      if (first === null) { wrote = []; continue; }
      // A page between two others is empty for a moment; a broken one stays so.
      await page.waitForTimeout(2_500);
      const still = await broken(page).catch(() => null);
      if (still === null) { wrote = []; continue; }
      const words = still.kind === "recovery screen" ? `${wrote.join("\n")}\n${still.words}` : still.words;
      if (!words.includes(NO_CLERK)) keep(still.kind, words);
      await open();
    }
  } finally {
    await context.unrouteAll({ behavior: "ignoreErrors" });
    await context.close();
  }
  return done;
}

for (const group of GROUPS) {
  test(`${group.name} (seed ${String(SEED)})`, async ({ browser }) => {
    const stack = await journeyStack();
    const pages = group.pages(stack).filter((path) => path === (process.env["FUZZ_PAGE"] ?? path));
    const only = process.env["FUZZ_WEATHER"];
    test.setTimeout((SECONDS + 90) * 1_000 * pages.length);
    const finds: Find[] = [];
    const consoleErrors = new Map<string, string>();
    let steps = 0;
    for (const [index, path] of pages.entries()) {
      const roll = dice(SEED ^ seedFrom(`${group.name} ${path}`));
      const weather = WEATHERS.find((one) => one === only) ?? WEATHERS[(SEED + index) % WEATHERS.length] ?? "fair";
      steps += await tryPage(browser, group.as === null ? null : stack.people[group.as], path, weather, roll, finds, consoleErrors);
    }
    const once = [...new Map(finds.map((find) => [`${find.kind} ${find.words.slice(0, 200)}`, find])).values()];
    mkdirSync(REPORT, { recursive: true });
    writeFileSync(join(REPORT, `${group.name.replaceAll(/\W+/gu, "-")}-${String(SEED)}.json`), JSON.stringify({ seed: SEED, seconds: SECONDS, group: group.name, pages, steps, finds: once, consoleErrors: [...consoleErrors.values()] }, null, 2));
    process.stdout.write(`\n${group.name}: ${String(steps)} steps on ${String(pages.length)} pages, ${String(once.length)} finds, ${String(consoleErrors.size)} console errors.\n`);
    expect(once.map((find) => `${find.kind} on ${find.at} (${find.weather})\n${find.words.slice(0, 500)}\n  ${find.steps.slice(-8).join("\n  ")}`), "what broke, with the last steps").toEqual([]);
  });
}
