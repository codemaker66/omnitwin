// Every page this branch changes, on the real app with its made-up venue, on a computer and on a phone. Each look says
// what must be on the page and what must not, keeps a picture, and the run fails when one is not as it should be.
import { mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";

const { chromium, devices } = createRequire(resolve("packages/web/package.json"))("@playwright/test");
const WEB = "http://127.0.0.1:5183", API = "http://127.0.0.1:3183", OUT = join(process.env.LAB_OUT ?? ".", "look");
mkdirSync(OUT, { recursive: true });
const manifest = await (await fetch("http://127.0.0.1:3184/journeys/manifest")).json();
const { people, venue, today, findAClient } = manifest;
const identity = (one) => ({ id: one.id, email: one.email, name: one.name, role: one.role, platformRole: "none", venueId: one.venueId });
let bad = 0;
const say = (line) => { console.log(line); };
const wrong = (line) => { bad += 1; console.log(`  WRONG: ${line}`); };

async function ask(who, method, path, body) {
  const answer = await fetch(API + path, {
    method, headers: { authorization: `Bearer ${JSON.stringify(identity(people[who]))}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
  const text = await answer.text();
  if (!answer.ok) { wrong(`${method} ${path} answered ${String(answer.status)}: ${text.slice(0, 300)}`); return null; }
  return text === "" ? null : JSON.parse(text).data;
}

// --- What the pages are to show, made through the app's own routes. ---
const start = Date.parse(today.confirmed.startsAt), HOUR = 3_600_000, iso = (ms) => new Date(ms).toISOString();
const supplier = (supplierName, category, arrivesAt, more = {}) => ask("admin", "POST", `/venues/${venue.id}/supplier-arrivals`, {
  bookingId: today.confirmed.bookingId, supplierName, category, arrivesAt: iso(arrivesAt), leavesBy: null, entrance: null, contact: "Morven, who must not be on that board", note: "A note that must not be on that board", ...more,
});
await supplier("Thistle & Fern Flowers", "florist", start - HOUR, { entrance: "the side door", leavesBy: iso(start + HOUR) });
const band = await supplier("The Kelvin Reelers", "band", start + HOUR);
await supplier("Clyde Staging", null, start + 4 * HOUR);
if (band !== null) await ask("hallkeeper", "POST", `/venues/${venue.id}/supplier-arrivals/${band.id}/arrived`);
const day = await ask("manager", "GET", `/calendar?venueId=${venue.id}&from=${encodeURIComponent(iso(start - 12 * HOUR))}&to=${encodeURIComponent(iso(start + 12 * HOUR))}`);
const eventId = day?.entries?.find((entry) => entry.id === today.confirmed.bookingId)?.eventId ?? null;
if (eventId === null) wrong("today's dinner has no event");
const deal = await ask("sales", "POST", "/opportunities", { venueId: venue.id, title: "Drummond golden wedding", primaryContactId: findAClient.standsAs.contactId, eventType: "dinner" });
const dealId = deal?.id ?? deal?.opportunity?.id;
if (dealId !== undefined) for (const stage of ["qualified", "proposal_drafting", "proposal_sent", "won"]) await ask("sales", "PATCH", `/opportunities/${dealId}`, { stage, note: "Made up for this look" });

// --- The looks. ---
const sizes = { computer: { viewport: { width: 1440, height: 900 } }, phone: (({ defaultBrowserType: _engine, ...rest }) => rest)(devices["iPhone 13"]) };
const browser = await chromium.launch();

/** Opens a page at both sizes. `before` plants answers, `steps` presses as they would; `has` and `hasNot` are words on the page. */
async function look(name, who, path, { before, steps, has = [], hasNot = [], title, expected = [], part } = {}) {
  for (const [size, options] of Object.entries(sizes)) {
    say(`${name}, ${size}`);
    const context = await browser.newContext({ ...options, timezoneId: "Europe/London", serviceWorkers: "block" });
    if (who !== "guest") await context.addInitScript((user) => {
      Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true });
      Object.defineProperty(window, "__OMNITWIN_E2E_LIVE__", { value: true });
      Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user });
    }, identity(people[who]));
    const page = await context.newPage(), faults = [];
    page.on("pageerror", (error) => faults.push(`error on the page: ${error.message}`));
    page.on("response", (answer) => { if (answer.status() >= 400) faults.push(`${String(answer.status())} from ${answer.request().method()} ${answer.url()}`); });
    try {
      if (before !== undefined) await before(page);
      await page.goto(WEB + path, { waitUntil: "load" });
      if (steps !== undefined) await steps(page, size);
      for (const words of has) await page.getByText(words).first().waitFor({ state: "visible", timeout: 25_000 }).catch(() => { wrong(`not on the page: ${String(words)}`); });
      await page.waitForTimeout(900);
      const text = await page.evaluate(() => document.body.innerText);
      for (const words of hasNot) if (typeof words === "string" ? text.includes(words) : words.test(text)) wrong(`on the page: ${String(words)}`);
      if (title !== undefined && await page.title() !== title) wrong(`the tab is called "${await page.title()}"`);
      say(`  tab: ${await page.title()}`);
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      if (wide > 0) wrong(`the page is ${String(wide)} px wider than the screen`);
      await page.screenshot({ path: join(OUT, `${name}-${size}.png`) });
      await page.screenshot({ path: join(OUT, `${name}-${size}-whole.png`), fullPage: true });
      if (part !== undefined) {
        const box = part(page).first();
        await box.scrollIntoViewIfNeeded({ timeout: 5000 }).catch(() => {});
        await box.screenshot({ path: join(OUT, `${name}-${size}-part.png`) }).catch((error) => { wrong(`no picture of the part: ${error.message.slice(0, 120)}`); });
      }
    } catch (error) { wrong(`the look stopped: ${error.message.slice(0, 400)}`); await page.screenshot({ path: join(OUT, `${name}-${size}-stopped.png`) }).catch(() => {}); }
    for (const fault of new Set(faults)) if (!expected.some((one) => one.test(fault))) wrong(fault);
    await context.close();
  }
}

if (eventId !== null) await look("event-day-board", "manager", `/ops/events/${eventId}`, {
  has: ["Thistle & Fern Flowers", "The Kelvin Reelers", "Clyde Staging", /^Due .*not marked in/u, /^Arrived /u, /Door: the side door/u, /Door not recorded/u],
  hasNot: ["Morven", "A note that must not be on that board", "No supplier arrival has been captured"],
  part: (page) => page.locator(".event-day-arrivals"),
});

const openClient = async (page) => {
  await page.getByRole("button", { name: "Find", exact: true }).click();
  await page.keyboard.type(findAClient.name);
  await page.getByRole("option", { name: new RegExp(`^${findAClient.name}, client`, "u") }).waitFor({ timeout: 20_000 });
  await page.keyboard.press("Enter");
};
await look("client-file", "staff", "/dashboard", {
  steps: openClient, has: ["Drummond golden wedding", /Won on \w{3} \d{1,2} \w{3} \d{4}/u],
  part: (page) => page.locator(".enq-section").filter({ hasText: "Drummond golden wedding" }),
});

// The paper check: the server's three answers for a copy in force, planted; the rule behind them has its own database cases.
const paper = "/sheet-check?s=5b8f2c1e-3d4a-4f6b-9c7d-1e2f3a4b5c6d&v=7&h=0123456789abcdef&t=fedcba9876543210&p=2026-10-17T06:02";
const answers = (data) => async (page) => { await page.route(`${API}/public/sheet-check?**`, (route) => route.fulfill({ json: { data } })); };
await look("paper-hours-changed", "guest", paper, { before: answers({ state: "current", version: 7, hours: "changed" }), has: ["Not current: the hours have changed.", /Ask the duty manager for a new print/u], hasNot: ["This is the current sheet.", "In force"] });
await look("paper-hours-stand", "guest", paper, { before: answers({ state: "current", version: 7, hours: "as_printed" }), has: ["This is the current sheet.", /the hours on this copy still stand/u] });
await look("paper-hours-not-compared", "guest", paper, { before: answers({ state: "current", version: 7 }), has: ["This is the current sheet.", /did not compare the hours/u] });

// A page whose code breaks, and one whose code never comes.
const module_ = /\/src\/pages\/SupplierPortalPage\.tsx/u;
await look("page-broke", "guest", "/supplier-share/made-up-token", {
  before: async (page) => { await page.route(module_, (route) => route.fulfill({ contentType: "text/javascript", body: "export function SupplierPortalPage() { throw new Error(\"Cannot read properties of undefined (reading 'items') of pack 4411\"); }" })); },
  has: ["Something went wrong", /This page stopped because of a fault on our side/u, "Reload Page"], hasNot: ["Cannot read properties", "4411"], expected: [/Cannot read properties/u],
});
await look("page-never-came", "guest", "/supplier-share/made-up-token", {
  before: async (page) => { await page.route(module_, (route) => route.abort("internetdisconnected")); },
  has: ["Couldn't reach the server", "Try again"], expected: [/./u],
});

// A supplier's brief: what its tab is called.
const MADE = "2026-12-01T14:02:00.000Z";
await look("supplier-brief", "guest", "/supplier-share/made-up-token", {
  before: async (page) => { await page.route(`${API}/supplier-share/**`, (route) => route.fulfill({ json: { data: {
    title: "Bloom & Co", venueName: "Journey House", supplierName: "Bloom & Co", contactName: "Sam", contactEmail: "sam@example.test", contactPhone: null, status: "issued",
    safeStatus: "supplier_safe_operations_handoff", issuedAt: MADE, expiresAt: "2026-12-31T23:00:00.000Z",
    source: { sourceLabel: "Approved configuration snapshot v3", handoffVersion: 3, compiledAt: MADE, snapshotHashPrefix: "abcdef123456", sourceDigest: "a".repeat(64) },
    changesSincePreviousHandoff: { summary: "1 added since the previous approved snapshot.", addedCount: 1, changedCount: 0, removedCount: 0 },
    items: [{ title: "Table centrepieces", detail: "Twelve low arrangements, LED candles only.", kind: "requirement", arrivalWindow: "07:00-08:00", sourceRef: "snapshot.totals", sortOrder: 0 }],
    acknowledgements: [], supplierNotice: "Your part of the event, from the venue's approved plan. Check anything unclear with the venue before you arrive.",
    passDetails: { addressedTo: "Sam", eventStartsAt: "2026-12-05T13:00:00.000Z", eventEndsAt: "2026-12-05T23:00:00.000Z", rooms: ["Assembly Hall"], venueAddress: "1 Made Up Street", venueTimeZone: "Europe/London", updatedAt: MADE, planChangedAt: null, changesForYou: null, venueContact: { name: "Morag", phone: "0141 496 0100" } },
  } } })); },
  has: ["Table centrepieces"], title: "Bloom & Co — Journey House — Saturday 5 December",
});

await browser.close();
say(bad === 0 ? "every look is as it should be" : `${String(bad)} things are not as they should be`);
process.exit(bad === 0 ? 0 : 1);
