// Audit lab: the stack's last self-check, and its warm-up. With the working directory at packages/web:
//   1. the API takes the first coordinator's test identity: a layout is made, one table saved into it, read back;
//   2. Chromium opens that layout in the planner from the development server, signed in by the e2e bypass, and
//      the planner joins the layout's live room and draws the table;
//   3. so the development server has prepared the planner's modules before any measured case opens one.
// Each part prints what it found ("warm | ..."); the first that fails prints "warm | FAILED | <why>" and exits 1.
// Requests to any host but this runner are refused in the browser and counted.
import { createRequire } from "node:module";
import { join } from "node:path";

function need(name) {
  const value = process.env[name];
  if (value === undefined || value === "") {
    console.log(`warm | FAILED | ${name} is not set`);
    process.exit(2);
  }
  return value;
}

const API = need("E2E_API_URL");
const BASE = need("E2E_BASE_URL");
const VENUE = need("E2E_VENUE_ID");
const GRAND_HALL = need("E2E_SPACE_ID");
const FIRST = need("LAB_FIRST_ID");
const DATABASE_URL = need("LAB_DATABASE_URL");
const API_DIR = need("LAB_API_DIR");
const ROUND_TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const LOCAL_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

const { chromium } = createRequire(join(process.cwd(), "package.json"))("@playwright/test");
const { Pool } = createRequire(join(API_DIR, "package.json"))("pg");

const began = Date.now();
const seconds = (from) => `${((Date.now() - from) / 1000).toFixed(1)} s`;
function failed(message) {
  console.log(`warm | FAILED | ${message}`);
  process.exit(1);
}
let stage = "reading the first coordinator";
// The whole warm-up has an end of its own, inside the stack's 420 s.
setTimeout(() => { failed(`the warm-up did not finish within 400 s (it was at: ${stage})`); }, 400_000).unref();

const pool = new Pool({ connectionString: DATABASE_URL, max: 1, application_name: "two-browsers-warm" });
const row = (await pool.query("select id, email, name, role, platform_role, venue_id from users where id = $1", [FIRST])).rows[0];
await pool.end();
if (row === undefined) failed(`no user ${FIRST} in the lab's database`);
const seed = {
  id: row.id, email: row.email, role: row.role,
  platformRole: row.platform_role === "admin" || row.platform_role === "operator" ? row.platform_role : "none",
  venueId: row.venue_id, name: row.name,
};
const token = JSON.stringify({ id: seed.id, email: seed.email, role: seed.role, platformRole: seed.platformRole, venueId: seed.venueId });

async function api(method, path, body) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${token}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  if (!response.ok) failed(`${method} ${path} answered ${String(response.status)}: ${text.slice(0, 300)}`);
  return JSON.parse(text).data;
}

stage = "making a layout through the API";
let at = Date.now();
const created = await api("POST", "/configurations", { spaceId: GRAND_HALL, venueId: VENUE, name: "Two browsers warm-up", layoutStyle: "dinner-rounds" });
await api("POST", `/configurations/${created.id}/objects/batch`, {
  expectedRevision: created.revision,
  objects: [{ assetDefinitionId: ROUND_TABLE, positionX: 0, positionY: 0, positionZ: 0, rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: 0 }],
});
const read = await api("GET", `/configurations/${created.id}`);
if ((read.objects ?? []).length !== 1) failed(`the saved layout reads back with ${String((read.objects ?? []).length)} pieces, not 1`);
console.log(`warm | api | ok | the test identity made layout ${created.id}, saved one table (revision ${String(read.revision)}) and read it back, in ${seconds(at)}`);

stage = "starting Chromium";
const browser = await chromium.launch();
const context = await browser.newContext({
  viewport: { width: 1280, height: 800 },
  storageState: {
    cookies: [],
    origins: [{ origin: new URL(BASE).origin, localStorage: [{ name: "venviewer.planner.eventKind", value: JSON.stringify({ version: 1, entries: [], quiet: true }) }] }],
  },
});
const refused = new Set();
await context.route((url) => (url.protocol === "http:" || url.protocol === "https:") && !LOCAL_HOSTS.has(url.hostname), async (route) => {
  refused.add(new URL(route.request().url()).host);
  await route.abort("blockedbyclient").catch(() => undefined);
});
await context.addInitScript((user) => {
  Object.assign(window, { __OMNITWIN_E2E__: true, __OMNITWIN_E2E_LIVE__: true, __OMNITWIN_SEED_USER__: user });
}, seed);
const page = await context.newPage();
const pageErrors = [];
let consoleErrors = 0;
page.on("pageerror", (error) => { pageErrors.push(error.message.split("\n")[0]); });
page.on("console", (message) => { if (message.type() === "error") consoleErrors += 1; });

stage = "opening the planner";
at = Date.now();
await page.goto(`${BASE}/plan/${created.id}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
const readState = () => page.evaluate(async () => {
  const editor = await import("/src/stores/editor-store.ts");
  const live = await import("/src/stores/layout-live-store.ts");
  const placement = await import("/src/stores/placement-store.ts");
  const state = editor.useEditorStore.getState();
  return {
    configId: state.configId, loading: state.isLoading, error: state.error ?? null,
    live: live.useLayoutLiveStore.getState().status,
    scene: placement.usePlacementStore.getState().placedItems.length,
  };
}).catch((error) => ({ unreadable: error instanceof Error ? error.message.split("\n")[0] : String(error) }));
let state = await readState();
while (Date.now() - at < 180_000 && !(state.configId === created.id && state.loading === false)) {
  await page.waitForTimeout(500);
  state = await readState();
}
if (!(state.configId === created.id && state.loading === false)) {
  failed(`waited 180 s for the planner to load layout ${created.id}; it last read ${JSON.stringify(state)}; page errors: ${pageErrors.slice(0, 3).join(" / ") || "none"}`);
}
console.log(`warm | planner | ok | the planner loaded the layout in ${seconds(at)}`);

stage = "joining the layout's live room";
at = Date.now();
while (Date.now() - at < 60_000 && state.live !== "live") {
  await page.waitForTimeout(500);
  state = await readState();
}
if (state.live !== "live") failed(`waited 60 s for the planner to join the layout's live room; its room status is ${String(state.live)}`);
console.log(`warm | room | ok | joined the live room in ${seconds(at)}`);

stage = "waiting for the scene to draw the table";
at = Date.now();
while (Date.now() - at < 20_000 && state.scene !== 1) {
  await page.waitForTimeout(500);
  state = await readState();
}
if (state.scene !== 1) failed(`waited 20 s for the scene to hold the one saved table; it holds ${String(state.scene)}`);
const bridge = await page.evaluate(() => Reflect.get(window, "__venPerf") !== undefined);
console.log(`warm | scene | ok | the scene holds the table; renderer bridge for screen positions ${bridge ? "present" : "absent (mouse drags will fall back to the store)"}`);
console.log(`warm | page | console errors ${String(consoleErrors)}, page errors ${String(pageErrors.length)}${pageErrors.length > 0 ? ` (first: ${pageErrors[0]})` : ""}; hosts refused off the runner: ${[...refused].join(", ") || "none"}`);

await context.close();
await browser.close();
console.log(`warm | done | in ${seconds(began)}`);
process.exit(0);
