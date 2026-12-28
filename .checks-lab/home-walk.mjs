// Checks lab: the clients' home over the real API and database (whole-app.sh --hold): six plans of one client, each
// brought to another end by the venue's own routes, then the page read and pictured at two sizes.
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
const { chromium, devices } = createRequire(join(process.cwd(), "packages/web/package.json"))("@playwright/test");
const API = "http://127.0.0.1:3183", WEB = "http://127.0.0.1:5183", OUT = process.env.LAB_OUT;
const manifest = await (await fetch("http://127.0.0.1:3184/journeys/manifest")).json();
const { client, manager } = manifest.people;
let wrong = 0;
const say = (good, words) => { if (!good) wrong += 1; console.log(`${good ? "holds" : "DOES NOT HOLD"} ${words}`); };
const asks = async (who, method, path, body) => {
  const answer = await fetch(API + path, { method, headers: { authorization: `Bearer ${JSON.stringify({ platformRole: "none", ...who })}`, ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await answer.text(); return { status: answer.status, body: text === "" ? null : JSON.parse(text) };
};
const make = async (name) => { const { status, body } = await asks(client, "POST", "/configurations", { venueId: manifest.venue.id, spaceId: manifest.rooms[0].id, name, layoutStyle: "dinner-rounds", guestCount: 60 }); if (status !== 201) throw new Error(`${status} ${JSON.stringify(body)}`); return body.data.id; };
const does = async (who, id, act, body = {}) => { const { status, body: said } = await asks(who, "POST", `/configurations/${id}/review/${act}`, body); if (status >= 300) throw new Error(`${act}: ${status} ${JSON.stringify(said)}`); };
const want = {
  "Not sent": null, "Just sent": "With the venue since", "Being looked at": "With the venue since", "Changes asked": "The venue asked for changes on",
  "Approved": "The venue approved this plan on", "Turned down": "The venue turned this plan down on", "Taken back": "Taken back on",
};
const ids = {};
for (const name of Object.keys(want)) { ids[name] = await make(name); if (name !== "Not sent") await does(client, ids[name], "submit"); }
for (const name of ["Being looked at", "Changes asked", "Approved", "Turned down"]) await does(manager, ids[name], "start-review");
await does(manager, ids["Changes asked"], "request-changes", { note: "PRIVATE WORDS of the venue" });
await does(manager, ids["Approved"], "approve");
await does(manager, ids["Turned down"], "reject", { note: "PRIVATE WORDS of the venue" });
await does(client, ids["Taken back"], "withdraw");
const old = await asks(client, "GET", "/client-home"), now = await asks(client, "GET", "/client-home?review=true");
say(old.status === 200 && old.body.data.plans.length >= 7 && old.body.data.plans.every((plan) => !("review" in plan)), "a page from before it is told nothing it can't read");
say(now.body.data.plans.every((plan) => "review" in plan) && !JSON.stringify(now.body).includes("PRIVATE WORDS"), "a page that asks is told of every plan, and not what the venue wrote");
say((await asks(manager, "GET", "/client-home?review=true")).body.data.plans.every((plan) => !Object.values(ids).includes(plan.id)), "nobody else is shown them");
const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "Europe/London" }).format(new Date());
mkdirSync(join(OUT, "frames"), { recursive: true });
const browser = await chromium.launch();
for (const [size, options] of Object.entries({ computer: { viewport: { width: 1440, height: 900 } }, phone: devices["iPhone 13"], small: { viewport: { width: 320, height: 640 } } })) {
  const { defaultBrowserType: _engine, ...rest } = options, context = await browser.newContext({ ...rest, timezoneId: "Europe/London", serviceWorkers: "block" });
  await context.addInitScript((user) => { for (const [name, value] of Object.entries({ __OMNITWIN_E2E__: true, __OMNITWIN_E2E_LIVE__: true, __OMNITWIN_SEED_USER__: user })) Object.defineProperty(window, name, { value }); }, { id: client.id, email: client.email, name: client.name, role: client.role, platformRole: "none", venueId: null });
  const page = await context.newPage(), errors = []; page.on("pageerror", (error) => errors.push(String(error)));
  await page.goto(`${WEB}/events`); await page.getByRole("heading", { name: "Your room plans" }).waitFor({ timeout: 90_000 });
  for (const [name, words] of Object.entries(want)) {
    const said = await page.getByRole("link", { name: new RegExp(`^${name}`) }).first().innerText();
    say(words === null ? !/venue (?:asked|approved|turned)|With the venue|Taken back/.test(said) : said.includes(`${words} ${day}`), `${size}: ${name}: ${JSON.stringify(said)}`);
  }
  say(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${size}: nothing is wider than the screen`);
  say(errors.length === 0, `${size}: no error on the page ${errors.join(" | ")}`);
  await page.evaluate(() => document.fonts.ready); await page.screenshot({ path: join(OUT, "frames", `home-${size}.png`), fullPage: true });
  if (size === "phone") {
    // The answer never comes, then a server that says nothing of it: the plans are still there.
    await page.route("**/client-home?review=true", (route) => route.fulfill({ status: 200, contentType: "application/json", headers: { "access-control-allow-origin": "*" }, body: JSON.stringify(old.body) }));
    await page.reload(); await page.getByRole("heading", { name: "Your room plans" }).waitFor();
    say(await page.getByRole("link", { name: /^Approved/ }).count() === 1 && await page.locator(".client-home__stands").count() === 0, "an older server: the plans are listed, and nothing is said that it didn't say");
  }
  await context.close();
}
await browser.close();
console.log(wrong === 0 ? "ALL HOLDS" : `${wrong} do not hold`); process.exit(wrong === 0 ? 0 : 1);
