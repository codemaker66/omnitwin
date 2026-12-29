// Checks lab: a visitor with no account sends an enquiry with the plan on their screen, through the real API and database. The venue's
// desk is read in a browser at two sizes, then again when the visitor has saved the plan since, and where that can't be read.
import { randomUUID } from "node:crypto";
import { mkdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { planDocumentDigest } from "@omnitwin/types";
import { planIdOfSecret } from "@omnitwin/types/plan-new-id";
import { planSaveId } from "@omnitwin/types/plan-save-id";
const { chromium, devices } = createRequire(join(process.cwd(), "../web/package.json"))("@playwright/test");
const API = "http://127.0.0.1:3183", WEB = "http://127.0.0.1:5183", OUT = process.env.LAB_OUT, { manager } = JSON.parse(readFileSync(process.argv[2], "utf8"));
let wrong = 0;
const say = (good, words) => { if (!good) wrong += 1; console.log(`${good ? "holds" : "DOES NOT HOLD"} ${words}`); };
const asks = async (method, path, headers, body) => {
  const answer = await fetch(API + path, { method, headers: { ...headers, ...(body === undefined ? {} : { "content-type": "application/json" }) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const text = await answer.text(); return { status: answer.status, body: text === "" ? null : JSON.parse(text) };
};
/** One visitor: a plan of their own with a table in it, and an enquiry that brings it. */
const visitor = async (name) => {
  const secret = randomUUID() + randomUUID().replaceAll("-", ""), headers = { "x-plan-claim-secret": secret }, id = planIdOfSecret(secret), piece = randomUUID();
  const made = await asks("POST", "/plans", headers, { id, venueSlug: "trades-hall-glasgow", spaceSlug: "grand-hall" });
  if (made.status !== 200) throw new Error(`making a plan: ${made.status} ${JSON.stringify(made.body)}`);
  const opens = async () => { const { status, body } = await asks("GET", `/plans/${id}`, headers); if (status !== 200) throw new Error(`opening: ${status} ${JSON.stringify(body)}`); return body.data ?? body; };
  const saves = async (x) => {
    const read = await opens(), table = { id: piece, assetDefinitionId: "a1ef4d89-7786-5878-bee1-87b3fac28200", positionX: x, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0, clothed: true };
    const document = { ...read.document, room: { ...read.document.room, pieces: [table] } }, digest = planDocumentDigest(document), { withheld } = read.access;
    const body = { expectedRevision: read.plan.revision, baseDigest: read.digest, previousSaveIds: [], withheld, removals: read.plan.removals, digest, document, client: { bridge: "bridge 1.0.0", studio: "studio 2026.12" } };
    const { status, body: said } = await asks("PUT", `/plans/${id}/document`, { ...headers, "idempotency-key": planSaveId({ planId: id, expectedRevision: body.expectedRevision, digest, withheld }) }, body);
    if (status !== 200) throw new Error(`saving: ${status} ${JSON.stringify(said).slice(0, 600)}`);
  };
  await saves(1); const read = await opens();
  const sent = await asks("POST", "/public/enquiries", { ...headers, "idempotency-key": randomUUID() }, {
    configurationId: id, name, email: `${name.toLowerCase().replaceAll(" ", ".")}@example.test`, phone: "0141 000 0000", eventDate: "2027-06-12", guestCount: 80, message: "TEST ONLY a Saturday in June",
    plan: { revision: read.plan.revision, digest: read.digest, removals: read.plan.removals },
  });
  say(sent.status === 201 && sent.body.data.plan?.snapshot?.version === 1, `${name}: the enquiry goes with the plan on the screen: ${sent.status} ${JSON.stringify(sent.body).slice(0, 200)}`);
  return { id, saves };
};
const isla = await visitor("Isla Munro"); await visitor("Rory Baird");
mkdirSync(join(OUT, "frames"), { recursive: true });
const AS = "Their layout is as it was when they sent this enquiry.", SINCE = "Their layout has been changed since they sent this enquiry.";
const browser = await chromium.launch(), sizes = { computer: { viewport: { width: 1440, height: 900 } }, laptop: { viewport: { width: 1366, height: 641 } }, phone: devices["iPhone 13"], small: { viewport: { width: 320, height: 640 } } };
const pages = {};
for (const [size, options] of Object.entries(sizes)) {
  const { defaultBrowserType: _engine, ...rest } = options, context = await browser.newContext({ ...rest, timezoneId: "Europe/London", serviceWorkers: "block" });
  await context.addInitScript((user) => { for (const [name, value] of Object.entries({ __OMNITWIN_E2E__: true, __OMNITWIN_E2E_LIVE__: true, __OMNITWIN_SEED_USER__: user })) Object.defineProperty(window, name, { value }); }, manager);
  const page = await context.newPage(), errors = []; page.on("pageerror", (error) => errors.push(String(error))); pages[size] = { context, page, errors };
}
const picture = async (page, name) => { await page.evaluate(() => document.fonts.ready); await page.waitForTimeout(500); await page.screenshot({ path: join(OUT, "frames", `${name}.png`) }); };
const opens = async (page, name) => { await page.goto(`${WEB}/dashboard?view=enquiries`); await page.getByRole("button", { name: new RegExp(`^${name},`, "u") }).click({ timeout: 90_000 }); await page.getByRole("link", { name: /^Open their layout/u }).waitFor({ timeout: 30_000 }); };
const reads = async (page) => page.evaluate(() => {
  const link = [...document.querySelectorAll("a")].find((a) => /^Open their layout/u.test(a.textContent ?? "")), note = document.querySelector(".enq-tools__note"); note?.scrollIntoView({ block: "center" });
  const box = note?.getBoundingClientRect(), at = link?.getBoundingClientRect(), style = note === null ? null : getComputedStyle(note);
  return { words: note?.textContent ?? null, told: link?.getAttribute("aria-describedby") === note?.id, inside: box !== undefined && box.left >= 0 && box.right <= innerWidth, below: box === undefined || at === undefined ? null : Math.round(box.top - at.bottom), size: style?.fontSize, colour: style?.color, wide: document.documentElement.scrollWidth > innerWidth };
});
for (const [size, { page }] of Object.entries(pages)) {
  await opens(page, "Isla Munro"); await page.getByText(AS).waitFor({ timeout: 20_000 }).catch(() => {});
  const now = await reads(page); say(now.words === AS && now.told && now.inside && !now.wide, `${size}: as it was: ${JSON.stringify(now)}`); await picture(page, `desk-${size}-as-it-was`);
}
// The visitor saves again while the desk's list stands open.
await isla.saves(2.5);
for (const [size, { page }] of Object.entries(pages)) {
  await page.getByRole("button", { name: /^(?:Close enquiry|Back to enquiries)/u }).first().click(); await page.getByRole("button", { name: /^Isla Munro,/u }).click(); await page.getByText(SINCE).waitFor({ timeout: 20_000 }).catch(() => {});
  const now = await reads(page); say(now.words === SINCE && now.inside && !now.wide, `${size}: opened again without a new list, it says that the layout was changed since: ${JSON.stringify(now)}`); await picture(page, `desk-${size}-changed-since`);
}
// One person may ask a hundred times a minute, and all four windows are the same manager.
await new Promise((done) => setTimeout(done, 65_000));
for (const size of ["computer", "phone"]) {
  const { page } = pages[size];
  await page.route(/\/enquiries\/[0-9a-f-]{36}$/u, (route) => route.abort("internetdisconnected"));
  await opens(page, "Rory Baird").catch(async (error) => { console.log(size, "the page says:", (await page.locator("body").innerText()).slice(0, 900)); await picture(page, `desk-${size}-stopped`); throw error; }); await page.waitForTimeout(2500); const now = await reads(page);
  say(now.words === null, `${size}: where it can't be read nothing is said of it, and the layout can be opened: ${JSON.stringify(now)}`); await picture(page, `desk-${size}-not-read`);
}
for (const [size, { page, context, errors }] of Object.entries(pages)) { say(errors.length === 0, `${size}: no error on the page ${errors.join(" | ")}`); await context.close(); }
await browser.close();
console.log(wrong === 0 ? "ALL HOLDS" : `${wrong} do not hold`); process.exit(wrong === 0 ? 0 : 1);
