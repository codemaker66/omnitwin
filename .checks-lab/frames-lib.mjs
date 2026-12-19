// Photographs of a changed planner screen: a production build of the branch, opened in a real browser by a signed-in
// person, against a stand-in API held in memory. A journey file calls photograph() once; see journey-costs-margin.mjs.
//   node <journey file> --build <built web folder> --label after|before --out <folder>
// The stand-in answers only what it has been told about. Anything else the page asks for (an API route, another site, a
// socket, a file the build does not hold) is refused, listed, and fails the run.
import { appendFileSync, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import { API, DEVICES, FakeApi, GRAND_HALL, Run, SALOON, VENUE, roundsOfTen } from "./planner-lib.mjs";

export { GRAND_HALL, SALOON, VENUE, roundsOfTen };

// What staff's screens read is checked for real identities, so the stand-in's venue, rooms and plan have them.
VENUE.id = "00000000-0000-4000-8000-00000000a001";
GRAND_HALL.id = "00000000-0000-4000-8000-00000000a011";
SALOON.id = "00000000-0000-4000-8000-00000000a012";
for (const room of [GRAND_HALL, SALOON]) room.venueId = VENUE.id;
export const PLAN = "00000000-0000-4000-8000-00000000a021";

/** Who can be signed in. `visitor` is nobody. */
const person = (role, n, name, platformRole = "none") => ({
  id: `00000000-0000-4000-8000-00000000b0${n}`, email: `${role}@frames.test`, role, platformRole, venueId: VENUE.id, name,
});
export const PEOPLE = {
  staff: person("staff", "01", "Catherine Tait"), manager: person("manager", "02", "Isla Reid"),
  admin: person("admin", "03", "Ewan Muir"), hallkeeper: person("hallkeeper", "04", "Rab Sloan"),
  planner: { ...person("planner", "05", "Morag Anderson"), venueId: null }, client: { ...person("client", "06", "Fiona Grant"), venueId: null },
  visitor: null,
};

/** The instant a London calendar day begins. */
function londonMidnight(date) {
  const utc = Date.parse(`${date}T00:00:00.000Z`);
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/London", hour: "2-digit", hourCycle: "h23" }).format(utc));
  return new Date(utc - hour * 3600_000).toISOString();
}
const addDays = (date, days) => new Date(Date.parse(`${date}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

class StandIn extends FakeApi {
  /** `answers`: { "GET /configurations/*": { status, json, delayMs, times } }. `*` is one part of the path. */
  constructor(build, user, answers) {
    super();
    this.buildFolder = build;
    this.user = user;
    this.told = Object.entries(answers).map(([route, answer]) => {
      const [method, path] = route.split(" ");
      if (path === undefined || !path.startsWith("/")) throw new Error(`an answer is named "METHOD /path": ${route}`);
      const parts = path.split("*").map((part) => part.replace(/[.+?^${}()|[\]\\]/gu, "\\$&"));
      return { route, method, path: new RegExp(`^${parts.join("[^/]+")}$`, "u"), left: answer.times ?? Infinity, used: 0, ...answer };
    });
  }

  refuse(what) { this.unknown.push({ at: Date.now() - this.startedAt, ...what }); }

  async attach(context) {
    await context.addInitScript((user) => {
      // The app's own way in for its browser tests; it exists only in a build made with VITE_ENABLE_E2E_AUTH_BYPASS.
      Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true, writable: false });
      Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: user, writable: false });
      // Requests of a service worker would not pass through the stand-in, so none is registered.
      if ("serviceWorker" in navigator) navigator.serviceWorker.register = () => Promise.reject(new Error("no worker here"));
    }, this.user);
    await context.routeWebSocket(() => true, (socket) => { this.refuse({ method: "SOCKET", path: socket.url() }); void socket.close(); });
    await context.route(() => true, (route) => this.any(route));
  }

  async any(route) {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    if (url.origin === new URL(API).origin) return this.answer(route);
    if (url.protocol === "data:" || url.protocol === "blob:") return route.continue();
    if (url.hostname !== "127.0.0.1") { this.refuse({ method, path: `${url.origin}${url.pathname}` }); return route.abort("blockedbyclient"); }
    // The site itself: pages, and the files the build holds. The server would answer any other address with the page.
    if (method === "GET" && request.resourceType() === "document") return route.continue();
    const file = join(this.buildFolder, decodeURIComponent(url.pathname));
    if ((method === "GET" || method === "HEAD") && extname(url.pathname) !== "" && existsSync(file) && statSync(file).isFile()) return route.continue();
    this.refuse({ method, path: `(site) ${url.pathname}` });
    return route.fulfill({ status: 404, contentType: "text/plain", body: "not found" });
  }

  async answer(route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const headers = { "access-control-allow-origin": "*", "access-control-allow-methods": "*", "access-control-allow-headers": request.headers()["access-control-request-headers"] ?? "*" };
    if (method === "OPTIONS") return route.fulfill({ status: 204, headers });
    const reply = (status, json) => {
      this.log.push({ at: Date.now() - this.startedAt, method, path, status });
      return status === 204 ? route.fulfill({ status, headers }) : route.fulfill({ status, headers, json });
    };
    const told = this.told.find((one) => one.method === method && one.path.test(path) && one.left > 0);
    if (told !== undefined) {
      told.left -= 1;
      told.used += 1;
      if (told.delayMs !== undefined) await new Promise((wake) => setTimeout(wake, told.delayMs));
      const status = told.status ?? 200;
      return reply(status, told.json ?? (status >= 400 ? { error: "The stand-in was told to fail this.", code: "TOLD_TO_FAIL" } : { data: null }));
    }
    // What staff's planner reads besides the plan: the room's schedule (nothing booked) and where the plan's review is.
    if (method === "GET" && path === "/calendar/layout-timeline") {
      const query = Object.fromEntries(url.searchParams);
      const days = query.scope === "week" ? 7 : 1;
      const weekday = query.scope === undefined ? 0 : (new Date(`${query.anchorDate}T12:00:00Z`).getUTCDay() + 6) % 7;
      const first = query.scope === undefined ? null : query.scope === "week" ? addDays(query.anchorDate, -weekday) : query.anchorDate;
      const from = first === null ? query.from : londonMidnight(first);
      const to = first === null ? query.to : londonMidnight(addDays(first, days));
      return reply(200, { data: { venueId: query.venueId, spaceId: query.spaceId, timeZone: "Europe/London", from, to, frames: [],
        range: { scope: query.scope ?? "custom", anchorDate: query.anchorDate ?? null, from, to } } });
    }
    const transitions = /^\/configurations\/([^/]+)\/review\/available-transitions$/u.exec(path);
    if (method === "GET" && transitions !== null) {
      return reply(200, { data: { configurationId: transitions[1], currentStatus: "draft", availableTransitions: ["submitted"], internalDemoReviewEligible: false } });
    }
    return super.answer(route);
  }
}

/** Words inside `root` that a person cannot read whole, going by where the browser drew them, not by eye. */
const CUT_OFF = (root) => {
  const found = [];
  const edge = root.getBoundingClientRect();
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const words = node.textContent.trim();
    if (words === "" || node.parentElement.closest(".vv-sr-only") !== null) continue;
    const range = document.createRange();
    range.selectNodeContents(node);
    const box = range.getBoundingClientRect();
    if (box.width === 0) continue;
    if (box.left < edge.left - 0.5 || box.right > edge.left + root.clientLeft + root.clientWidth + 0.5) found.push({ words, why: "past the side of the panel" });
    for (let up = node.parentElement; up !== null && up !== root; up = up.parentElement) {
      const style = getComputedStyle(up);
      const b = up.getBoundingClientRect();
      if (style.overflowX !== "visible" && (box.right > b.right + 0.5 || box.left < b.left - 0.5)) found.push({ words, why: "cut by its own box" });
    }
  }
  for (const field of root.querySelectorAll("input, select, textarea")) if (field.scrollWidth > field.clientWidth + 1) found.push({ words: field.value, why: "longer than its field" });
  if (root.scrollWidth > root.clientWidth + 1) found.push({ words: "", why: `the panel scrolls sideways by ${String(root.scrollWidth - root.clientWidth)} px` });
  return found;
};

class Shot {
  constructor(run, api, session) { this.run = run; this.page = run.page; this.api = api; this.session = session; }

  /** Photograph the window as `<name>.png`, and `panel` alone beside it as `<name>-panel.png`. `facts` go in the results. */
  async take(name, { panel = null, facts = {} } = {}) {
    const still = await this.run.settle(500, 20000);
    const file = `${this.session.label}-${name}.png`;
    await this.page.screenshot({ path: join(this.session.out, file), animations: "disabled", timeout: 60000 });
    const frame = { file, still, ...facts };
    if (panel !== null) {
      await panel.screenshot({ path: join(this.session.out, file.replace(/\.png$/u, "-panel.png")), animations: "disabled", timeout: 60000 });
      const box = await panel.boundingBox();
      Object.assign(frame, { panelWidth: Math.round(box.width), panelHeight: Math.round(box.height), cutOff: await panel.evaluate(CUT_OFF) });
    }
    this.session.frames.push(frame);
    this.session.say(`  ${file}: ${JSON.stringify({ ...frame, file: undefined })}`);
  }
}

class Session {
  frames = [];
  screens = [];
  faults = [];
  constructor(options) { Object.assign(this, options); }
  say(line) {
    console.log(line);
    if (process.env.FRAMES_RESULTS !== undefined) appendFileSync(process.env.FRAMES_RESULTS, `${line}\n`);
  }

  /** Open the planner on a plan. `as`: a key of PEOPLE. `viewport`: [width, height], or `device`: a key of qol-lib's DEVICES
   *  (phones and tablets). `objects`: what stands in the room. `answers`: see StandIn. Then `work(shot)`. */
  async open({ name, as = "staff", viewport = [1366, 641], device = null, room = GRAND_HALL, objects = [], plan = {}, answers = {}, path = `/plan/${PLAN}` }, work) {
    if (!(as in PEOPLE)) throw new Error(`nobody is called ${as}`);
    const key = device ?? viewport.join("x");
    if (device === null) DEVICES[key] = { viewport: { width: viewport[0], height: viewport[1] }, deviceScaleFactor: 1, isMobile: false, hasTouch: false };
    const user = PEOPLE[as];
    const api = new StandIn(this.build, user, answers);
    api.seed({ id: PLAN, name: "Wedding dinner", space: room, objects });
    Object.assign(api.layouts.get(PLAN), user === null ? {} : { userId: user.id, isPublicPreview: false }, plan);
    const run = await Run.start({
      build: this.build, device: key, out: this.out, label: `${this.label}-${name}`, video: false, api,
      storage: [
        { name: "venviewer.planner.eventKind", value: JSON.stringify({ version: 1, entries: [], quiet: true }) },
        { name: "venviewer.assembly", value: "off" },
      ],
    });
    let failed = null;
    try {
      await run.goto(path);
      const { page } = run;
      await page.getByTestId(run.touch ? "mobile-planner-topbar" : "cockpit-shell").waitFor({ state: "visible", timeout: 120000 });
      // The arrival curtain covers the room until it can be drawn.
      await page.waitForFunction(() => document.querySelector("[data-testid=planner-threshold]") === null
        && !(document.querySelector("[data-testid=planner-behind-threshold]")?.hasAttribute("inert") ?? false), null, { timeout: 120000, polling: 250 });
      await run.settle(800, 45000);
      await work(new Shot(run, api, this));
    } catch (error) {
      failed = String(error?.message ?? error).slice(0, 600);
      await run.page.screenshot({ path: join(this.out, `FAILED-${this.label}-${name}.png`), timeout: 30000 }).catch(() => undefined);
    }
    const refused = [...new Set(api.unknown.map((one) => `${one.method} ${one.path}`))];
    const unused = api.told.filter((one) => one.used === 0).map((one) => one.route);
    const errors = [...run.pageErrors];
    const consoleErrors = [...run.consoleErrors.keys()];
    await run.finish();
    this.screens.push({ name, as, size: key, failed, refused, unused, errors, consoleErrors });
    if (failed !== null) this.faults.push(`${name}: ${failed}`);
    for (const one of refused) this.faults.push(`${name}: asked for something the stand-in was not told about: ${one}`);
    for (const one of unused) this.faults.push(`${name}: was told an answer nothing asked for: ${one}`);
    for (const one of errors) this.faults.push(`${name}: the page threw: ${one}`);
    this.say(`${this.label} ${name} (${as}, ${key}): ${failed === null && refused.length + unused.length + errors.length === 0 ? "ok" : "NOT OK"}`);
  }
}

/** Runs one journey and ends the process: 0 when every screen was photographed and nothing unknown was asked for. */
export async function photograph(journey) {
  const option = (name) => { const at = process.argv.indexOf(`--${name}`); if (at < 0 || process.argv[at + 1] === undefined) throw new Error(`--${name} is needed`); return process.argv[at + 1]; };
  const session = new Session({ build: option("build"), label: option("label"), out: option("out") });
  mkdirSync(session.out, { recursive: true });
  try { await journey(session); } catch (error) { session.faults.push(String(error?.stack ?? error).slice(0, 600)); }
  if (session.frames.length === 0) session.faults.push("no frame was taken");
  writeFileSync(join(session.out, `${session.label}-results.json`), `${JSON.stringify({ label: session.label, frames: session.frames, screens: session.screens, faults: session.faults }, null, 2)}\n`);
  session.say(`${session.label}: ${String(session.frames.length)} frames, ${String(session.faults.length)} faults`);
  for (const fault of session.faults) session.say(`  FAULT ${fault}`);
  process.exit(session.faults.length === 0 ? 0 : 1);
}
