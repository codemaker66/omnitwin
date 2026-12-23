// The Event Architect's three options, drawn as the pieces stand in the room (T-1027): a dinner as the engine set it
// before the change, the same dinner as it sets it now, and slanted trestles no option of the engine's has. Each is
// opened as staff open a saved comparison, on a laptop and on a phone, and photographed whole and around its first
// drawing. The page is opened with a stand-in of this file's own, which answers the venue and the saved comparison and
// lets the page's other reads fail as missing: they are listed, never answered.
import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, join } from "node:path";
import { PEOPLE, VENUE, photograph } from "./frames-lib.mjs";
import { API, DEVICES, FakeApi, Run } from "./planner-lib.mjs";

const RUNS = JSON.parse(readFileSync(new URL("./architect-runs.json", import.meta.url), "utf8"));
const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };
DEVICES["phone-390"] = { ...DEVICES.phone, viewport: { width: 390, height: 844 }, deviceScaleFactor: 2 };
DEVICES["desk-1366"] = { viewport: { width: 1366, height: 768 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false };

class ArchitectApi extends FakeApi {
  constructor(build, saved) { super(); this.build = build; this.saved = saved; this.elsewhere = []; }

  async attach(context) {
    await context.addInitScript((user) => {
      Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
      Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user, writable: false });
      if ("serviceWorker" in navigator) navigator.serviceWorker.register = () => Promise.reject(new Error("no worker here"));
    }, PEOPLE.staff);
    await context.routeWebSocket(() => true, (socket) => { this.elsewhere.push(`SOCKET ${socket.url()}`); void socket.close(); });
    await context.route(() => true, (route) => this.any(route));
  }

  async any(route) {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.origin === new URL(API).origin) {
      const told = method !== "GET" ? undefined : {
        [`/event-architect/runs/${this.saved.run.runId}`]: this.saved,
        "/event-architect/brief-drafts/status": { configured: false, provider: null, model: null, disabledReason: null },
        "/notifications/unread-count": { unread: 0 },
      }[url.pathname];
      if (told === undefined) return this.answer(route);
      this.log.push({ at: Date.now() - this.startedAt, method, path: url.pathname, status: 200 });
      return route.fulfill({ status: 200, headers: CORS, json: { data: told } });
    }
    if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    if (url.hostname !== "127.0.0.1") { this.elsewhere.push(`${method} ${url.origin}${url.pathname}`); return route.abort("blockedbyclient"); }
    if (method === "GET" && request.resourceType() === "document") return route.continue();
    const file = join(this.build, decodeURIComponent(url.pathname));
    if ((method === "GET" || method === "HEAD") && extname(url.pathname) !== "" && existsSync(file) && statSync(file).isFile()) return route.continue();
    this.elsewhere.push(`${method} (site) ${url.pathname}`);
    return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
  }
}

/** What the first drawing shows, from the browser's own transforms: chairs askew to their table, and the gap between the first two tables. */
const READ = (svg) => {
  const pieces = [...svg.querySelectorAll(".event-architect-plan-object")].map((shape) => {
    const box = shape.getBBox();
    const m = shape.transform.baseVal.consolidate().matrix;
    const at = (x, y) => ({ x: m.a * x + m.c * y + m.e, y: m.b * x + m.d * y + m.f });
    return {
      chair: shape.classList.contains("event-architect-plan-object--chair"), table: shape.classList.contains("event-architect-plan-object--table"),
      middle: at(box.x + box.width / 2, box.y + box.height / 2), angle: Math.atan2(m.b, m.a),
      corners: [at(box.x, box.y), at(box.x + box.width, box.y), at(box.x + box.width, box.y + box.height), at(box.x, box.y + box.height)],
    };
  });
  const tables = pieces.filter((piece) => piece.table);
  let askew = 0;
  for (const chair of pieces.filter((piece) => piece.chair)) {
    const near = tables.map((table) => ({ x: table.middle.x - chair.middle.x, y: table.middle.y - chair.middle.y })).sort((a, b) => Math.hypot(a.x, a.y) - Math.hypot(b.x, b.y))[0];
    if (near === undefined) continue;
    const off = Math.abs(Math.sin(2 * (Math.atan2(near.y, near.x) - chair.angle)));
    if (off > 0.02) askew += 1;
  }
  const toEdge = (p, a, b) => { const [x, y] = [b.x - a.x, b.y - a.y]; const t = Math.max(0, Math.min(1, ((p.x - a.x) * x + (p.y - a.y) * y) / (x * x + y * y))); return Math.hypot(p.x - a.x - t * x, p.y - a.y - t * y); };
  const [one, two] = tables;
  const gap = one === undefined || two === undefined ? null : Math.min(...[[one, two], [two, one]].flatMap(([p, q]) => p.corners.flatMap((corner) => q.corners.map((a, i) => toEdge(corner, a, q.corners[(i + 1) % 4])))));
  return { chairs: pieces.filter((piece) => piece.chair).length, chairsAskewToTheirTable: askew, tables: tables.length, firstTwoTablesApartM: gap === null ? null : Math.round(gap * 1000) / 1000 };
};

async function comparison(session, name, device, saved, expected) {
  const api = new ArchitectApi(session.build, saved);
  const run = await Run.start({ build: session.build, device, out: session.out, label: `${session.label}-${name}`, video: false, gpu: false, api });
  let failed = null;
  try {
    await run.goto(`/event-architect/runs/${saved.run.runId}`);
    const { page } = run;
    const card = page.locator(".event-architect-candidates > *").first();
    await card.waitFor({ state: "visible", timeout: 60000 });
    const drawing = card.getByRole("img", { name: /top-down snapshot plan/iu });
    await drawing.evaluate((node) => { node.scrollIntoView({ block: "center" }); });
    await page.waitForTimeout(1200);
    const words = await card.locator(".event-architect-witness").allInnerTexts();
    const facts = { ...await drawing.evaluate(READ), checks: words.map((text) => text.replace(/\s+/gu, " ").slice(0, 120)) };
    const file = `${session.label}-${name}.png`;
    await page.screenshot({ path: join(session.out, file), animations: "disabled", timeout: 60000 });
    await drawing.screenshot({ path: join(session.out, file.replace(/\.png$/u, "-drawing.png")), animations: "disabled", timeout: 60000 });
    const checks = card.locator(".event-architect-witnesses");
    await checks.evaluate((node) => { node.scrollIntoView({ block: "center" }); });
    await checks.screenshot({ path: join(session.out, file.replace(/\.png$/u, "-checks.png")), animations: "disabled", timeout: 60000 });
    session.frames.push({ file, ...facts });
    session.say(`  ${file}: ${JSON.stringify(facts)}`);
    for (const [key, value] of Object.entries(expected)) if (facts[key] !== value) throw new Error(`${key} is ${JSON.stringify(facts[key])}, not ${JSON.stringify(value)}`);
  } catch (error) {
    failed = String(error?.message ?? error).slice(0, 600);
    await run.page.screenshot({ path: join(session.out, `FAILED-${session.label}-${name}.png`), timeout: 30000 }).catch(() => undefined);
  }
  const elsewhere = [...new Set([...api.elsewhere, ...api.unknown.map((one) => `${one.method} ${one.path} (answered as missing)`)])];
  const errors = [...run.pageErrors];
  await run.finish();
  session.screens.push({ name, as: "staff", size: device, failed, refused: [], unused: [], errors, consoleErrors: [] });
  if (failed !== null) session.faults.push(`${name}: ${failed}`);
  for (const one of errors) session.faults.push(`${name}: the page threw: ${one}`);
  for (const one of elsewhere) session.say(`    read elsewhere, not answered: ${one}`);
  session.say(`${session.label} ${name} (staff, ${device}): ${failed === null && errors.length === 0 ? "ok" : "NOT OK"}`);
}

await photograph(async (session) => {
  if (VENUE.id !== RUNS.before.hall.run.candidates[0].snapshot.venueId) throw new Error("the saved comparison is of another venue");
  const after = session.label === "after";
  for (const device of ["desk-1366", "phone-390"]) {
    // On each build: a comparison stored before the change, one made now, and slanted tables with what that build's check says of them.
    await comparison(session, `stored-before-${device}`, device, RUNS.before.hall, after ? {} : { chairsAskewToTheirTable: 0 });
    await comparison(session, `made-now-${device}`, device, RUNS.after.hall, after ? { chairsAskewToTheirTable: 0 } : {});
    await comparison(session, `slanted-tables-${device}`, device, after ? RUNS.after.slanted : RUNS.before.slanted, { firstTwoTablesApartM: after ? 0.008 : 1.078 });
  }
});
