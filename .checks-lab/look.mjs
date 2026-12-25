// Pictures of the changed pages in good and bad weather, and every blue control on any page. node look.mjs <built site> <folder>
//  quiet: the page as it stands; ahead: 6 s later, once other pages' code and stylesheets have come: must look the same
//  slow: the API takes 4 s, seen at 1.5 s; fail: the API answers 503
//  press late: the next page's files take 4 s; never: they cannot be had, though the site answers; dropped: the whole connection is gone
//  before the press; dropped-after: gone once the next page's files have come, so that only its data is missing
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";
const web = resolve(".");
const { chromium } = createRequire(join(web, "package.json"))("@playwright/test");
const load = (file) => import(pathToFileURL(join(web, "scripts/page-moves", file)).href);
const { startServer, SITE, API } = await load("server.mjs"); const { SEED_USER } = await load("moves.mjs"); const { LAYOUT } = await load("sample-answers.mjs");
const [dist, OUT] = process.argv.slice(2).map((p) => resolve(p)); mkdirSync(OUT, { recursive: true });
const server = await startServer({ dist, publicDir: join(web, "public") });
const browser = await chromium.launch({ channel: "chromium", args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", `--ignore-certificate-errors-spki-list=${server.spki}`] });
const VIEWS = { desktop: { viewport: { width: 1440, height: 900 } }, phone: { viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true, deviceScaleFactor: 2 } };
const PAGES = { home: ["/", false], about: ["/fresh", false], login: ["/login", false], privacy: ["/privacy", false], desk: ["/dashboard?view=enquiries", true], diary: ["/diary", true], dayboard: ["/hallkeeper/today", true],
  sheet: [`/hallkeeper/${LAYOUT}`, true], proposals: ["/dashboard?view=proposals", true], clients: ["/dashboard?view=search", true], settings: ["/dashboard?view=settings", true] };
const COLOURS_ONLY = { ...Object.fromEntries(["pipeline", "reviews", "analytics", "pricing", "loadouts", "team", "inventory", "rota", "onboarding"].map((v) => [v, [`/dashboard?view=${v}`, true]])), rooms: ["/hallkeeper/rooms", true], prices: ["/pricing", false], planner: ["/plan/e2e-config-001", true], "planner-guest": ["/plan/e2e-config-001", false], tour: ["/tour", false], notfound: ["/nowhere", false] };
const sleep = (ms) => new Promise((ok) => setTimeout(ok, ms));
const say = (line) => { console.log(line); };
const calm = { rtt: 5, apiMs: 10, plantMs: 0, refuse: null };
async function open(view, staff) {
  const context = await browser.newContext({ ...VIEWS[view], reducedMotion: "no-preference" });
  const page = await context.newPage(); page.setDefaultTimeout(12_000);
  page.on("pageerror", (e) => { say(`${view} threw ${String(e).slice(0, 200)}`); });
  await page.route(`${API}/public/configurations/*`, (route) => route.fulfill({ headers: { "access-control-allow-origin": SITE, "access-control-allow-credentials": "true" }, json: { data: { id: "e2e-config-001", spaceId: "e2e-space-001", venueId: "e2e-venue-001", userId: null, name: "Test Layout", isPublicPreview: true, revision: 1, objects: [] } } }));
  if (staff) await page.addInitScript((user) => { Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true }); Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user }); localStorage.setItem(`venviewer:diary-welcome-seen:${user.id}`, "1"); }, SEED_USER);
  return page;
}
const shot = async (page, what) => { try { await page.screenshot({ path: join(OUT, `${what}.png`), animations: "disabled", timeout: 15_000 }); } catch (e) { say(`no picture of ${what}: ${String(e).slice(0, 120)}`); } };
/** Every control on the screen whose fill, words or edge are blue. */
const blues = (page) => page.evaluate(() => {
  const hue = (text) => { const m = /rgba?\(([\d.]+), ([\d.]+), ([\d.]+)(?:, ([\d.]+))?\)/u.exec(text); if (m === null || Number(m[4] ?? 1) < 0.3) return null;
    const [r, g, b] = [m[1], m[2], m[3]].map((v) => Number(v) / 255); const hi = Math.max(r, g, b), lo = Math.min(r, g, b), l = (hi + lo) / 2, d = hi - lo; if (d === 0) return null;
    const s = d / (1 - Math.abs(2 * l - 1)); const h = hi === r ? 60 * (((g - b) / d + 6) % 6) : hi === g ? 60 * ((b - r) / d + 2) : 60 * ((r - g) / d + 4); return h >= 195 && h <= 260 && s >= 0.2 && l > 0.12 && l < 0.9 ? text : null; };
  return [...document.querySelectorAll("button, a, [role=button], [role=tab], input[type=submit], summary")].flatMap((el) => {
    const box = el.getBoundingClientRect(); if (box.width < 4 || box.height < 4) return []; const s = getComputedStyle(el); if (s.visibility === "hidden") return [];
    const image = /rgba?\([^)]*\)/gu; const fills = [s.backgroundColor, ...(s.backgroundImage.match(image) ?? [])].map(hue).filter(Boolean); const edge = parseFloat(s.borderTopWidth) > 0 ? hue(s.borderTopColor) : null;
    const found = [fills.length > 0 ? `fill ${fills[0]}` : null, hue(s.color) ? `words ${s.color}` : null, edge ? `edge ${edge}` : null].filter(Boolean);
    return found.length === 0 ? [] : [`"${(el.textContent || el.getAttribute("aria-label") || "").trim().replace(/\s+/gu, " ").slice(0, 40)}" ${found.join(", ")}`]; });
});
const started = Date.now(); const enough = () => Date.now() - started > 1_140_000;
for (const view of ["desktop", "phone"]) {
  for (const [id, [address, staff]] of Object.entries({ ...PAGES, ...COLOURS_ONLY })) {
    if (enough()) break;
    const plain = id in COLOURS_ONLY; if (plain && view === "phone" && !id.startsWith("planner")) continue;
    server.setNet(calm); let page = await open(view, staff);
    try {
      await page.goto(SITE + address); await page.evaluate(() => document.fonts.ready); await sleep(id.startsWith("planner") ? 9000 : 900);
      await shot(page, `${id}-${view}-quiet`);
      const found = await blues(page); say(`blue on ${id} (${view}): ${found.length === 0 ? "none" : found.slice(0, 12).join(" | ")}`);
      if (!plain) { await sleep(5000); await shot(page, `${id}-${view}-ahead`); }
    } catch (e) { say(`${id} ${view}: ${String(e).slice(0, 160)}`); }
    await page.context().close(); if (!staff || plain) continue;
    for (const [how, net] of [["slow", { ...calm, plantMs: 4000 }], ["fail", { ...calm, refuse: /^(?!\/venues$)/u }]]) {
      server.setNet(net); page = await open(view, staff);
      try { await page.goto(SITE + address); await sleep(how === "slow" ? 1500 : 2500); await shot(page, `${id}-${view}-${how}`); } catch (e) { say(`${id} ${view} ${how}: ${String(e).slice(0, 160)}`); }
      await page.context().close();
    }
  }
  for (const [id, from, staff, sel] of [["privacy", "/", false, '.rooms__footLegal a[href*="privacy"]'], ["login", "/", false, "a.rooms__navLogin"], ["diary", "/dashboard?view=enquiries", true, 'a.dashboard-layout-nav-link[href="/diary"]']]) {
    for (const how of ["late", "never", "dropped", "dropped-after"]) {
      if (enough()) break;
      server.setNet(calm); const page = await open(view, staff); const here = new Set(); page.on("request", (request) => { here.add(request.url()); });
      try {
        await page.goto(SITE + from); await page.locator(sel).first().waitFor(); await sleep(how === "dropped-after" ? 5000 : 250);
        if (how === "late") await page.route(/\/assets\/.*\.(js|css)$/u, async (route) => { await sleep(4000); await route.continue().catch(() => undefined); });
        if (how === "never") { const had = new Set(here); await page.route(/\/assets\/.*\.(js|css)$/u, (route) => (had.has(route.request().url()) ? route.continue() : route.abort("internetdisconnected"))); }
        if (how.startsWith("dropped")) await page.context().setOffline(true);
        const link = page.locator(sel).first(); await link.scrollIntoViewIfNeeded(); await link.click(); await sleep(1500); await shot(page, `press-${id}-${view}-${how}`);
        const words = async () => (await page.locator("body").innerText()).replace(/\s+/gu, " ").slice(0, 200);
        if (how === "late") { say(`press ${id} ${view} late, at 1.5 s: sign "${await page.locator(".vv-page-opening").innerText().catch(() => "none")}"`); await sleep(6500); await shot(page, `press-${id}-${view}-late-arrived`); }
        say(`press ${id} ${view} ${how}: at ${page.url().slice(SITE.length)}, scroll ${await page.evaluate(() => scrollY)}, sign ${await page.locator(".vv-page-opening").count()}, said "${await page.locator(".vv-new-page-title").textContent().catch(() => "none")}", shows "${await words()}"`);
        if (id === "login" && how === "dropped-after") { await sleep(36_000); await shot(page, `press-${id}-${view}-${how}-38s`); say(`  38 s after ${how}: shows "${await words()}"`); }
        if (how === "dropped" || how === "never") { if (how === "never") await page.unrouteAll(); await page.context().setOffline(false); await sleep(3500); await shot(page, `press-${id}-${view}-${how}-back`); say(`  connection back after ${how}: at ${page.url().slice(SITE.length)}, shows "${await words()}"`); }
      } catch (e) { say(`press ${id} ${view} ${how}: ${String(e).slice(0, 200)}`); }
      await page.context().close();
    }
  }
}
// The next page's files are asked for and never answered: the way on after 25 s, and what its button does.
for (const view of ["desktop", "phone"]) {
  if (enough()) break;
  server.setNet(calm); const page = await open(view, false);
  try {
    await page.goto(SITE + "/"); const link = page.locator('.rooms__footLegal a[href*="privacy"]').first(); await link.waitFor(); await sleep(200);
    await page.route(/\/assets\/.*\.(js|css)$/u, () => new Promise(() => undefined));
    await link.scrollIntoViewIfNeeded(); await link.click(); await sleep(3000); await shot(page, `hang-privacy-${view}-3s`); await sleep(23_500); await shot(page, `hang-privacy-${view}-26s`);
    say(`hang privacy ${view}, 26 s after the press: sign "${(await page.locator(".vv-page-opening").innerText().catch(() => "none")).replace(/\s+/gu, " ")}"`);
    await page.unrouteAll({ behavior: "ignoreErrors" }); await page.getByRole("button", { name: "Try again" }).click(); await sleep(3500); await shot(page, `hang-privacy-${view}-tried-again`);
    say(`  after "Try again": at ${page.url().slice(SITE.length)}, shows "${(await page.locator("body").innerText()).replace(/\s+/gu, " ").slice(0, 120)}"`);
  } catch (e) { say(`hang ${view}: ${String(e).slice(0, 200)}`); }
  await page.context().close();
}
// The enquiry form before a look at another page and after Back: begun, and then sent.
for (const view of ["desktop", "phone"]) {
  if (enough()) break;
  server.setNet(calm); const page = await open(view, false);
  try {
    await page.route(`${API}/public/enquiries`, (route) => route.fulfill({ status: 201, headers: { "access-control-allow-origin": SITE, "access-control-allow-credentials": "true" }, json: { data: { id: "11111111-1111-4111-8111-111111111111" } } }));
    await page.goto(`${SITE}/fresh#enquire`); await page.locator('input[type="email"]').first().waitFor(); await sleep(1500);
    const form = page.getByTestId("enquiry-composer"); await form.getByRole("button", { name: /wedding/iu }).first().click();
    await page.locator('input[autocomplete="name"]').first().fill("Ailsa Reid"); await page.locator('input[type="email"]').first().fill("ailsa@example.test"); await sleep(900);
    const away = async () => { await page.evaluate(() => { document.querySelector("a.fr-primary-login").click(); }); await sleep(1800); await page.goBack(); await sleep(1800); };
    const holds = async () => `at ${await page.evaluate(() => Math.round(scrollY))}, e-mail "${await page.locator('input[type="email"]').first().inputValue().catch(() => "no field")}"`;
    await shot(page, `enquiry-${view}-begun`); const before = await holds(); await away(); await shot(page, `enquiry-${view}-begun-back`); say(`enquiry ${view} begun: ${before}; after a look at another page: ${await holds()}`);
    await page.locator('form[data-testid="enquiry-composer"] button[type="submit"], [data-testid="enquiry-composer"] button[type="submit"]').first().click(); await sleep(6500); await shot(page, `enquiry-${view}-sent`);
    const words = async () => (await page.locator("#enquire").innerText()).replace(/\s+/gu, " ").slice(0, 160);
    const sent = await words(); await away(); await shot(page, `enquiry-${view}-sent-back`); say(`enquiry ${view} sent: "${sent}"; after a look at another page: "${await words()}"`);
  } catch (e) { say(`enquiry ${view}: ${String(e).slice(0, 260)}`); await shot(page, `enquiry-${view}-stopped`); }
  await page.context().close();
}
if (server.notAnswered.size > 0) say(`not answered: ${[...server.notAnswered].join(", ")}`);
await browser.close(); await server.stop();
