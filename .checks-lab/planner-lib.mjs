// Planner checks lab: shared pieces for the browser runs.
//
// A run serves a built copy of the web app from this process, opens it in headless installed Chrome on the real GPU,
// answers the API host from fixtures (nothing is written to any server), and records what a person would feel:
// when the screen first draws, how long each input takes to show a change, the frames presented during a drag,
// how far the pointer travels and how small each target is.
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { extname, join, normalize, resolve, sep } from "node:path";

export const WEB = process.env.QOL_WEB ?? resolve("packages/web");
const require = createRequire(`${WEB}/package.json`);
export const { chromium } = require("@playwright/test");

export const API = "http://localhost:3001";

// Real browser windows (not screen sizes): a maximised Chrome on Windows loses about 127 px of height.
export const DEVICES = {
  "desk-1920": { viewport: { width: 1920, height: 953 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
  "lap-1536": { viewport: { width: 1536, height: 704 }, deviceScaleFactor: 1.25, isMobile: false, hasTouch: false },
  "lap-1366": { viewport: { width: 1366, height: 641 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
  // Narrower desk windows, where the planner's right-hand column is at its two smaller widths.
  "win-1100": { viewport: { width: 1100, height: 700 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
  "win-960": { viewport: { width: 960, height: 600 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
  // Half of a 1366 or 1440 screen: still the desk's layout (a mouse, wider than 640), with the least room it ever has.
  "win-700": { viewport: { width: 700, height: 600 }, deviceScaleFactor: 1, isMobile: false, hasTouch: false },
  phone: {
    viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
  },
  // The small phone the browser tests use for touch placement.
  "phone-320": {
    viewport: { width: 320, height: 568 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
  },
  // Two more sizes the foot of a phone's screen was reviewed at: a short phone upright, and the same phone on its side.
  "phone-375": {
    viewport: { width: 375, height: 667 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
  },
  "phone-land": {
    viewport: { width: 667, height: 375 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Mobile Safari/537.36",
  },
  tablet: {
    viewport: { width: 820, height: 1180 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (iPad; CPU OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1",
  },
};

// Keystroke-level model operators, the values the October baseline used (Card, Moran and Newell 1980).
export const KLM = { K: 0.28, P: 1.1, BB: 0.2, B: 0.1, H: 0.4, M: 1.35 };

// ---------------------------------------------------------------------------
// Static server: the app shell for app routes, real 404s for missing files.
// ---------------------------------------------------------------------------

const TYPES = {
  ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8", ".json": "application/json; charset=utf-8", ".map": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json", ".txt": "text/plain; charset=utf-8", ".xml": "application/xml",
  ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
  ".avif": "image/avif", ".gif": "image/gif", ".ico": "image/x-icon", ".ktx2": "image/ktx2", ".woff2": "font/woff2",
  ".woff": "font/woff", ".ttf": "font/ttf", ".wasm": "application/wasm", ".glb": "model/gltf-binary",
  ".gltf": "model/gltf+json", ".mp3": "audio/mpeg", ".ogg": "audio/ogg", ".wav": "audio/wav", ".m4a": "audio/mp4",
  ".mp4": "video/mp4", ".webm": "video/webm", ".pdf": "application/pdf",
};

/** Serve a built folder on a free loopback port. Resolves to { base, close }. */
export function serveBuild(root) {
  const ROOT = resolve(root);
  if (!existsSync(join(ROOT, "index.html"))) throw new Error(`no index.html under ${ROOT}`);
  const server = createServer((request, response) => {
    let pathname;
    try { pathname = decodeURIComponent(new URL(request.url ?? "/", "http://local").pathname); } catch { response.writeHead(400).end(); return; }
    const wanted = normalize(join(ROOT, pathname));
    if (wanted !== ROOT && !wanted.startsWith(ROOT + sep)) { response.writeHead(403).end(); return; }
    let file = wanted;
    if (!existsSync(file) || statSync(file).isDirectory()) {
      if (extname(pathname) !== "" && extname(pathname) !== ".html") { response.writeHead(404, { "content-type": "text/plain" }).end("not found"); return; }
      file = join(ROOT, "index.html");
    }
    const immutable = file.startsWith(join(ROOT, "assets") + sep);
    response.writeHead(200, {
      "content-type": TYPES[extname(file).toLowerCase()] ?? "application/octet-stream",
      "content-length": statSync(file).size,
      "cache-control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
    });
    if (request.method === "HEAD") { response.end(); return; }
    createReadStream(file).pipe(response);
  });
  return new Promise((done, fail) => {
    server.on("error", fail);
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      done({ base: `http://127.0.0.1:${String(port)}`, close: () => { server.close(); server.closeAllConnections?.(); } });
    });
  });
}

// ---------------------------------------------------------------------------
// Fixture API: the routes the planner calls, kept in memory, with faults on request.
// Shapes follow packages/web/e2e/support/planner-save-server.ts and scripts/planner-tour.mjs.
// ---------------------------------------------------------------------------

export const VENUE = { id: "qol-venue-trades", name: "Trades Hall", slug: "trades-hall-glasgow", address: "85 Glassford Street", logoUrl: null, brandColour: null };
const room = (id, name, slug, widthM, lengthM, heightM) => ({
  id, venueId: VENUE.id, name, slug, widthM: String(widthM), lengthM: String(lengthM), heightM: String(heightM),
  // Centred on the room's middle, as the seed stores it. The planner knows the recorded Grand Hall by this outline (T-773).
  floorPlanOutline: [{ x: -widthM / 2, y: -lengthM / 2 }, { x: widthM / 2, y: -lengthM / 2 }, { x: widthM / 2, y: lengthM / 2 }, { x: -widthM / 2, y: lengthM / 2 }],
});
export const GRAND_HALL = room("qol-space-grand", "Grand Hall", "grand-hall", 21.14, 10.59, 6.7);
export const SALOON = room("qol-space-saloon", "Saloon", "saloon", 12, 7, 5.4);
const SPACES = [GRAND_HALL, SALOON];

// Canonical catalogue identities (packages/types/src/asset-catalogue.ts), as the house tour script uses them.
export const ROUND_WHITE = "aec69e97-d577-5931-ba13-8258dbdd9050";
export const TURINI_CHAIR = "7f1fb7a2-5210-57b1-9108-11255c059520";

/** Rounds of ten in rows of four, as scripts/planner-tour.mjs lays them. */
export function roundsOfTen(tables, configurationId) {
  const objects = [];
  let order = 0;
  const object = (asset, x, z, rotationY, groupId) => ({
    id: `00000000-0000-4000-8000-${String(order + 1).padStart(12, "0")}`,
    configurationId, assetDefinitionId: asset,
    positionX: x.toFixed(3), positionY: "0.000", positionZ: z.toFixed(3),
    rotationX: "0.00000", rotationY: rotationY.toFixed(5), rotationZ: "0.00000", scale: "1.000",
    sortOrder: order++, metadata: { groupId, clothed: false },
  });
  for (let index = 0; index < tables; index++) {
    const x = -7.2 + (index % 4) * 4.8;
    const z = -3.2 + Math.floor(index / 4) * 3.2;
    const groupId = `qol-group-${String(index)}`;
    objects.push(object(ROUND_WHITE, x, z, 0, groupId));
    for (let seat = 0; seat < 10; seat++) {
      const angle = seat * (Math.PI * 2 / 10) - Math.PI / 2;
      objects.push(object(TURINI_CHAIR, x + Math.cos(angle) * 1.21, z + Math.sin(angle) * 1.21, Math.PI / 2 - angle, groupId));
    }
  }
  return objects;
}

const TRUTH = {
  targetType: "configuration", source: "Planning context", confidence: "unknown",
  assumption: "Human review required before reliance", evidenceStatus: "not_checked", reviewGate: "Human review required",
  staleState: "unknown", safeWording: ["Planning evidence - human review required before operational reliance."],
  humanReviewRequired: true, counts: { evidenceItems: 0, checkResults: 0, assumptions: 0, reviewGates: 0, staleEvents: 0 },
};

const CORS = { "access-control-allow-origin": "*", "access-control-allow-headers": "*", "access-control-allow-methods": "*" };

export class FakeApi {
  layouts = new Map();
  nextId = 1;
  /** Every request to the API host: { at, method, path, status }. */
  log = [];
  /** Requests no fixture answers (answered 404), so a missing stub shows instead of hanging. */
  unknown = [];
  saves = [];
  enquiries = [];
  /** Faults: extra delay on every answer; the next N batch saves fail; the next save conflicts; saves never arrive. */
  latencyMs = 0;
  failSaves = 0;
  failStatus = 500;
  conflictNext = false;
  dropSaves = false;
  /** The next N reads of a layout fail with failReadStatus (a plan that will not open, T-837). */
  failReads = 0;
  /** No request gets through: what a device with no connection meets (the browser's own offline switch does not reach answers given here). */
  noConnection = false;
  failReadStatus = 503;
  /** A save's piece whose row is gone is dropped, as the real API's full sync drops it; off, it is taken as a new one. */
  strictIds = false;
  startedAt = Date.now();

  mint(prefix) { const id = `${prefix}-${String(this.nextId).padStart(4, "0")}`; this.nextId += 1; return id; }

  /** Seed a visitor's draft with these wire objects; returns its id (open it at /plan/<id>). */
  seed({ id = "qol-layout-seeded", name = "Wedding dinner", space = GRAND_HALL, objects = [] } = {}) {
    this.layouts.set(id, {
      id, spaceId: space.id, userId: null, name, isPublicPreview: true, revision: 1, metadata: null,
      updatedAt: new Date(Date.now() - 3600_000).toISOString(),
      objects: objects.map((object) => ({ ...object, configurationId: id })),
    });
    return id;
  }

  wire(layout) {
    return {
      id: layout.id, spaceId: layout.spaceId, venueId: VENUE.id, userId: layout.userId, name: layout.name,
      isPublicPreview: layout.isPublicPreview, revision: layout.revision, updatedAt: layout.updatedAt,
      objects: layout.objects, metadata: layout.metadata ?? null, reviewStatus: "draft",
    };
  }

  batchSave(layout, body) {
    if (typeof body !== "object" || body === null || typeof body.expectedRevision !== "number" || !Array.isArray(body.objects)) {
      return { status: 400, json: { error: "Bad batch", code: "VALIDATION_ERROR" } };
    }
    if (this.conflictNext || body.expectedRevision !== layout.revision) {
      if (this.conflictNext) { this.conflictNext = false; layout.revision += 1; }
      return { status: 409, json: { error: "Layout changed on the server. Reload before saving again.", code: "REVISION_CONFLICT",
        details: { expectedRevision: body.expectedRevision, currentRevision: layout.revision, changedBy: null, changedAt: null } } };
    }
    const kept = new Set(layout.objects.map((object) => object.id));
    const fixed = (value, places) => Number(value).toFixed(places);
    const row = (object, id) => ({
      id, configurationId: layout.id, assetDefinitionId: object.assetDefinitionId,
      positionX: fixed(object.positionX, 3), positionY: fixed(object.positionY, 3), positionZ: fixed(object.positionZ, 3),
      rotationX: fixed(object.rotationX, 5), rotationY: fixed(object.rotationY, 5), rotationZ: fixed(object.rotationZ, 5),
      scale: fixed(object.scale, 3), sortOrder: object.sortOrder, metadata: object.metadata ?? null,
    });
    const updates = body.objects.filter((object) => typeof object.id === "string" && kept.has(object.id));
    const inserts = body.objects.filter((object) => typeof object.id !== "string" || (!this.strictIds && !kept.has(object.id)));
    layout.objects = [...updates.map((object) => row(object, object.id)), ...inserts.map((object) => row(object, object.newId ?? this.mint("row")))];
    layout.revision += 1;
    layout.updatedAt = new Date().toISOString();
    this.saves.push({ at: Date.now() - this.startedAt, configId: layout.id, expectedRevision: body.expectedRevision, objectCount: body.objects.length });
    return { status: 200, json: { data: { objects: layout.objects, revision: layout.revision } } };
  }

  async answer(route) {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    const method = request.method();
    const note = (status) => { this.log.push({ at: Date.now() - this.startedAt, method, path, status }); };
    const json = async (status, body) => {
      if (this.latencyMs > 0) await new Promise((wake) => setTimeout(wake, this.latencyMs));
      note(status);
      return route.fulfill({ status, headers: CORS, json: body });
    };
    if (this.noConnection) { note(0); return route.abort("internetdisconnected"); }
    if (method === "OPTIONS") { return route.fulfill({ status: 204, headers: CORS }); }
    let body = null;
    if (method !== "GET") { try { body = request.postDataJSON(); } catch { body = null; } }

    if (method === "GET" && path === "/venues") return json(200, { data: [VENUE] });
    if (method === "GET" && path === `/venues/${VENUE.id}`) return json(200, { data: { ...VENUE, spaces: SPACES } });
    if (method === "GET" && path === `/venues/${VENUE.id}/spaces`) return json(200, { data: SPACES });
    const space = /^\/venues\/[^/]+\/spaces\/([^/]+)$/u.exec(path);
    if (method === "GET" && space !== null) {
      const found = SPACES.find((candidate) => candidate.id === space[1]);
      return found === undefined ? json(404, { error: "No room", code: "NOT_FOUND" }) : json(200, { data: found });
    }
    if (method === "POST" && path === "/public/configurations") {
      const spaceId = body !== null && typeof body.spaceId === "string" ? body.spaceId : GRAND_HALL.id;
      const id = this.mint("qol-layout");
      const layout = { id, spaceId, userId: null, name: "New Layout", isPublicPreview: true, revision: 1, metadata: null, updatedAt: new Date().toISOString(), objects: [] };
      this.layouts.set(id, layout);
      return json(201, { data: { ...this.wire(layout), claimSecret: `secret-${id}-0123456789`, notesIncluded: true } });
    }
    const save = /^\/(?:public\/)?configurations\/([^/]+)\/objects\/batch$/u.exec(path);
    if (method === "POST" && save !== null) {
      if (this.dropSaves) { note(0); return route.abort("connectionreset"); }
      const layout = this.layouts.get(save[1]);
      if (layout === undefined) return json(404, { error: "No layout", code: "NOT_FOUND" });
      if (this.failSaves > 0) { this.failSaves -= 1; return json(this.failStatus, { error: "The server could not save the layout.", code: "INTERNAL_ERROR" }); }
      const outcome = this.batchSave(layout, body);
      return json(outcome.status, outcome.json);
    }
    const thumbnail = /^\/(?:public\/)?configurations\/([^/]+)\/thumbnail$/u.exec(path);
    if (thumbnail !== null && method !== "GET") return json(200, { data: { thumbnailUrl: null } });
    const one = /^\/(?:public\/)?configurations\/([^/]+)$/u.exec(path);
    if (one !== null) {
      const layout = this.layouts.get(one[1]);
      if (layout === undefined) return json(404, { error: "No layout", code: "NOT_FOUND" });
      if (method === "GET" && this.failReads > 0) { this.failReads -= 1; return json(this.failReadStatus, { error: "Service unavailable", code: "UNAVAILABLE" }); }
      if (method === "GET") return json(200, { data: { ...this.wire(layout), ...(path.startsWith("/public/") ? { notesIncluded: true } : {}) } });
      if (method === "PATCH" || method === "PUT") {
        if (body !== null && typeof body.name === "string") layout.name = body.name;
        if (body !== null && typeof body.metadata === "object") layout.metadata = { ...(layout.metadata ?? {}), ...body.metadata };
        return json(200, { data: this.wire(layout) });
      }
    }
    if (method === "POST" && path === "/public/enquiries") {
      this.enquiries.push({ at: Date.now() - this.startedAt, fields: body === null ? [] : Object.keys(body) });
      return json(201, { data: { id: this.mint("qol-enquiry") } });
    }
    if (method === "GET" && path.startsWith("/truth-mode/summary")) return json(200, { data: { ...TRUTH, targetId: url.searchParams.get("targetId") ?? "" } });
    if (method === "GET" && path.startsWith("/assets/runtime-packages/latest")) return json(200, { data: null });
    this.unknown.push({ at: Date.now() - this.startedAt, method, path });
    return json(404, { error: `Not stubbed: ${method} ${path}`, code: "NOT_FOUND" });
  }

  async attach(target) { await target.route(`${API}/**`, (route) => this.answer(route)); }
}

// ---------------------------------------------------------------------------
// In-page instruments (installed before any page script runs).
// ---------------------------------------------------------------------------

export const INSTRUMENT = () => {
  const tr = { draws: [], muts: [], inputs: [], longtasks: [], events: [], marks: {}, backend: null };
  window.__qol = tr;
  const cap = (list, max) => { if (list.length > max) list.splice(0, list.length - max); };
  const big = (canvas) => canvas && canvas.width * canvas.height > 200000;
  // Frames drawn to the planner's large canvas: WebGPU takes the canvas texture once a frame.
  if (typeof GPUCanvasContext !== "undefined") {
    const original = GPUCanvasContext.prototype.getCurrentTexture;
    GPUCanvasContext.prototype.getCurrentTexture = function (...args) {
      if (big(this.canvas)) { tr.draws.push(performance.now()); tr.backend = "webgpu"; cap(tr.draws, 20000); }
      return original.apply(this, args);
    };
  }
  // WebGL fallback: many draw calls a frame, stamped once per 4 ms burst.
  for (const proto of [globalThis.WebGL2RenderingContext?.prototype, globalThis.WebGLRenderingContext?.prototype]) {
    if (proto === undefined) continue;
    const original = proto.drawElements;
    let stamped = -10;
    proto.drawElements = function (...args) {
      if (big(this.canvas)) {
        const at = performance.now();
        if (at - stamped > 4) { tr.draws.push(at); stamped = at; if (tr.backend === null) tr.backend = "webgl"; cap(tr.draws, 20000); }
      }
      return original.apply(this, args);
    };
  }
  // Any change to the page's own elements.
  try {
    new MutationObserver(() => { tr.muts.push(performance.now()); cap(tr.muts, 20000); })
      .observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  } catch { /* the observer is optional */ }
  // The inputs as the page received them (their own time stamps share performance.now()'s clock).
  for (const type of ["pointerdown", "pointerup", "click", "keydown", "wheel", "touchstart", "touchend"]) {
    window.addEventListener(type, (event) => {
      tr.inputs.push({ type, at: event.timeStamp, x: event.clientX ?? null, y: event.clientY ?? null, key: event.key ?? null });
      cap(tr.inputs, 5000);
    }, { capture: true, passive: true });
  }
  try {
    new PerformanceObserver((list) => { for (const entry of list.getEntries()) tr.longtasks.push({ at: entry.startTime, ms: entry.duration }); })
      .observe({ type: "longtask", buffered: true });
  } catch { /* optional */ }
  try {
    new PerformanceObserver((list) => {
      for (const entry of list.getEntries()) {
        tr.events.push({ name: entry.name, at: entry.startTime, ms: entry.duration, delay: entry.processingStart - entry.startTime, id: entry.interactionId ?? 0 });
      }
      cap(tr.events, 5000);
    }).observe({ type: "event", durationThreshold: 16, buffered: true });
  } catch { /* optional */ }
  // When things first became visible.
  const seen = new Set();
  const probes = [["shell", "[data-testid=cockpit-shell]"], ["hud", "[data-testid=planner-hud]"], ["hudFirstOpen", "[data-testid=hud-first-open]"],
    ["dialog", "dialog[open], [role=dialog]"], ["canvas", "canvas"], ["mobileTop", "[data-testid=mobile-planner-topbar]"],
    ["deck", "[data-testid=planner-command-deck]"]];
  const probe = () => {
    for (const [key, selector] of probes) {
      if (seen.has(key)) continue;
      const element = document.querySelector(selector);
      if (element === null) continue;
      const box = element.getBoundingClientRect();
      if (box.width > 0 && box.height > 0) { seen.add(key); tr.marks[key] = performance.now(); }
    }
    if (tr.draws.length > 0 && tr.marks.firstDraw === undefined) tr.marks.firstDraw = tr.draws[0];
  };
  const timer = setInterval(probe, 50);
  setTimeout(() => clearInterval(timer), 120000);
};

/** Every control a person could act on, as drawn: role, name, test id, box, text size, state. */
export const DUMP_CONTROLS = () => {
  const selector = "a[href], button, input, select, textarea, summary, [role=button], [role=tab], [role=radio], [role=checkbox], [role=menuitem], [role=menuitemradio], [role=switch], [role=slider], [role=option], [role=link], [tabindex]:not([tabindex='-1'])";
  const out = [];
  for (const element of document.querySelectorAll(selector)) {
    const box = element.getBoundingClientRect();
    if (box.width <= 0 || box.height <= 0) continue;
    if (box.bottom <= 0 || box.right <= 0 || box.top >= window.innerHeight || box.left >= window.innerWidth) continue;
    const style = getComputedStyle(element);
    if (style.visibility === "hidden" || style.display === "none" || Number(style.opacity) === 0) continue;
    // Skip what something else covers at its centre (a closed drawer, a control under a dialog).
    const top = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    const covered = top !== null && top !== element && !element.contains(top) && !top.contains(element);
    const label = element.getAttribute("aria-label") ?? "";
    const text = (element.innerText ?? element.value ?? "").trim().replace(/\s+/gu, " ").slice(0, 80);
    out.push({
      tag: element.tagName.toLowerCase(), role: element.getAttribute("role") ?? "", name: label !== "" ? label : text,
      text, title: element.getAttribute("title") ?? "", testid: element.getAttribute("data-testid") ?? "",
      x: Math.round(box.left), y: Math.round(box.top), w: Math.round(box.width), h: Math.round(box.height),
      font: Math.round(parseFloat(style.fontSize) * 10) / 10, disabled: element.disabled === true || element.getAttribute("aria-disabled") === "true",
      pressed: element.getAttribute("aria-pressed") ?? "", covered, inDialog: element.closest("dialog, [role=dialog]") !== null,
    });
  }
  return out;
};

/** Share of the window that is not the 3D canvas, by a grid hit-test (the October baseline's measure). */
export const CHROME_SHARE = () => {
  const columns = 48, rows = 27;
  let chrome = 0;
  for (let column = 0; column < columns; column++) {
    for (let row = 0; row < rows; row++) {
      const element = document.elementFromPoint((column + 0.5) * window.innerWidth / columns, (row + 0.5) * window.innerHeight / rows);
      if (element === null || element.tagName !== "CANVAS") chrome += 1;
    }
  }
  return Math.round(1000 * chrome / (columns * rows)) / 10;
};

const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const round = (value, places = 1) => Math.round(value * 10 ** places) / 10 ** places;

export function frameStats(times) {
  const intervals = [];
  for (let index = 1; index < times.length; index++) intervals.push(times[index] - times[index - 1]);
  if (intervals.length === 0) return { frames: times.length, meanMs: null, p50Ms: null, p95Ms: null, maxMs: null, over33ms: 0, over50ms: 0 };
  const sorted = [...intervals].sort((a, b) => a - b);
  const at = (share) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * share))];
  return {
    frames: times.length, meanMs: round(intervals.reduce((sum, value) => sum + value, 0) / intervals.length, 2),
    p50Ms: round(at(0.5), 2), p95Ms: round(at(0.95), 2), maxMs: round(sorted[sorted.length - 1], 2),
    over33ms: intervals.filter((value) => value > 33.4).length, over50ms: intervals.filter((value) => value > 50).length,
  };
}

// ---------------------------------------------------------------------------
// One run: a build, a chrome, a window.
// ---------------------------------------------------------------------------

export class Run {
  steps = [];
  consoleErrors = new Map();
  pageErrors = [];

  /** `base`: the address of a server already running (a dev server), instead of a build served from here. */
  static async start({ build, base = null, chrome = "v1", device = "desk-1920", out, label, video = true, gpu = true, api = new FakeApi(), storage = null }) {
    const run = new Run();
    run.label = label; run.chrome = chrome; run.device = device; run.out = out; run.api = api; run.build = build;
    mkdirSync(out, { recursive: true });
    run.server = base === null ? await serveBuild(build) : { base, close: () => undefined };
    run.base = run.server.base;
    // QOL_SOFTWARE=1: Playwright's own Chromium drawing in software, for a machine with no GPU (a hosted runner).
    run.browser = await chromium.launch(process.env.QOL_SOFTWARE === "1" ? {
      headless: true, args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader", "--ignore-gpu-blocklist"],
    } : {
      channel: process.env.QOL_CHANNEL ?? "chrome", headless: true,
      args: gpu
        ? ["--use-angle=d3d11", "--ignore-gpu-blocklist", "--enable-gpu-rasterization", "--enable-unsafe-webgpu",
          "--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows"]
        : ["--disable-gpu", "--disable-gpu-compositing"],
    });
    const profile = DEVICES[device];
    if (profile === undefined) throw new Error(`unknown device ${device}`);
    run.touch = profile.hasTouch;
    run.context = await run.browser.newContext({
      ...profile, timezoneId: "Europe/London", locale: "en-GB",
      ...(video ? { recordVideo: { dir: join(out, `${label}-video`), size: profile.viewport } } : {}),
      ...(storage === null ? {} : { storageState: { cookies: [], origins: [{ origin: new URL(run.base).origin, localStorage: storage }] } }),
    });
    await api.attach(run.context);
    await run.context.addInitScript(INSTRUMENT);
    run.page = await run.context.newPage();
    run.page.on("pageerror", (error) => { run.pageErrors.push(String(error.message).slice(0, 300)); });
    run.page.on("console", (message) => {
      if (message.type() !== "error") return;
      const text = message.text().slice(0, 240);
      run.consoleErrors.set(text, (run.consoleErrors.get(text) ?? 0) + 1);
    });
    run.pointer = { x: profile.viewport.width / 2, y: profile.viewport.height / 2 };
    run.startedAt = new Date().toISOString();
    return run;
  }

  /** The address for a planner path in this run's chrome. */
  url(path) {
    if (this.chrome === "v1") return `${this.base}${path}`;
    return `${this.base}${path}${path.includes("?") ? "&" : "?"}chrome=${this.chrome}`;
  }

  async goto(path) {
    this.navigatedAt = Date.now();
    await this.page.goto(this.url(path), { waitUntil: "domcontentloaded", timeout: 60000 });
  }

  now() { return this.page.evaluate(() => performance.now()); }
  pull(key) { return this.page.evaluate((name) => window.__qol[name], key); }

  /** Wait until the large canvas has drawn and nothing has been drawn or changed for `quietMs`. */
  async settle(quietMs = 600, timeoutMs = 45000) {
    const began = Date.now();
    for (;;) {
      const state = await this.page.evaluate(() => {
        const tr = window.__qol;
        const last = Math.max(tr.draws[tr.draws.length - 1] ?? 0, tr.muts[tr.muts.length - 1] ?? 0);
        return { draws: tr.draws.length, sinceLast: performance.now() - last };
      });
      if (state.draws > 0 && state.sinceLast >= quietMs) return true;
      if (Date.now() - began > timeoutMs) return false;
      await this.page.waitForTimeout(100);
    }
  }

  /** How long after the last input at or after `mark` the screen first changed (a drawn frame or a page change). */
  async response(mark, timeoutMs = 4000) {
    const began = Date.now();
    for (;;) {
      const found = await this.page.evaluate((from) => {
        const tr = window.__qol;
        const input = tr.inputs.find((entry) => entry.at >= from && (entry.type === "pointerdown" || entry.type === "keydown" || entry.type === "touchstart" || entry.type === "wheel"));
        if (input === undefined) return null;
        const draw = tr.draws.find((at) => at > input.at);
        const change = tr.muts.find((at) => at > input.at);
        const first = Math.min(draw ?? Infinity, change ?? Infinity);
        return Number.isFinite(first) ? { ms: first - input.at, by: first === draw ? "frame" : "page" } : { ms: null, by: null };
      }, mark);
      if (found !== null && found.ms !== null) return { ms: round(found.ms), by: found.by };
      if (Date.now() - began > timeoutMs) return { ms: null, by: found === null ? "no input reached the page" : "no change" };
      await this.page.waitForTimeout(16);
    }
  }

  async box(target) {
    if (typeof target === "object" && target !== null && "x" in target && "y" in target) {
      return { x: target.x - (target.w ?? 2) / 2, y: target.y - (target.h ?? 2) / 2, width: target.w ?? 2, height: target.h ?? 2, point: true };
    }
    const locator = typeof target === "string" ? this.page.locator(target).first() : target;
    await locator.waitFor({ state: "visible", timeout: 15000 });
    const box = await locator.boundingBox();
    if (box === null) throw new Error("target has no box");
    return box;
  }

  record(step) { this.steps.push({ at: Date.now() - (this.navigatedAt ?? Date.now()), ...step }); return step; }

  /** A click or tap on a control (a selector or locator) or a canvas point ({x, y}). `m`: a mental step precedes it. */
  async click(name, target, { m = true } = {}) {
    const box = await this.box(target);
    const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
    const travel = distance(this.pointer, point);
    const width = Math.max(1, Math.min(box.width, box.height));
    const mark = await this.now();
    if (this.touch) {
      await this.page.touchscreen.tap(point.x, point.y);
    } else {
      await this.page.mouse.move(point.x, point.y, { steps: 3 });
      await this.page.mouse.down();
      await this.page.mouse.up();
    }
    const response = await this.response(mark);
    this.pointer = point;
    return this.record({
      name, kind: this.touch ? "tap" : "click", klmSeconds: round((m ? KLM.M : 0) + KLM.P + KLM.BB, 2),
      travelPx: Math.round(travel), fittsBits: box.point === true ? null : round(Math.log2(travel / width + 1), 2),
      target: box.point === true ? null : { w: Math.round(box.width), h: Math.round(box.height) },
      responseMs: response.ms, respondedBy: response.by,
    });
  }

  /** Typed text into the focused field. `home`: the hand moves from the mouse to the keys first. */
  async type(name, text, { m = true, home = true } = {}) {
    const mark = await this.now();
    await this.page.keyboard.type(text, { delay: 20 });
    const response = await this.response(mark);
    return this.record({ name, kind: "type", klmSeconds: round((m ? KLM.M : 0) + (home ? KLM.H : 0) + KLM.K * text.length, 2), characters: text.length, responseMs: response.ms, respondedBy: response.by });
  }

  /** One key or chord, e.g. "Control+z". */
  async press(name, key, { m = true, home = false } = {}) {
    const mark = await this.now();
    await this.page.keyboard.press(key);
    const response = await this.response(mark);
    return this.record({ name, kind: "key", key, klmSeconds: round((m ? KLM.M : 0) + (home ? KLM.H : 0) + KLM.K * key.split("+").length, 2), responseMs: response.ms, respondedBy: response.by });
  }

  /** A mouse drag from one page point to another, moves sent on a 60 Hz clock; records the frames drawn meanwhile. */
  async drag(name, from, to, { m = true, ms = 900, button = "left" } = {}) {
    const travelTo = distance(this.pointer, from);
    await this.page.mouse.move(from.x, from.y, { steps: 3 });
    const mark = await this.now();
    await this.page.mouse.down({ button });
    const moves = Math.max(2, Math.round(ms / 16.7));
    for (let index = 1; index <= moves; index++) {
      const share = index / moves;
      await this.page.mouse.move(from.x + (to.x - from.x) * share, from.y + (to.y - from.y) * share);
      await this.page.waitForTimeout(16);
    }
    const lifted = await this.now();
    await this.page.mouse.up({ button });
    const response = await this.response(mark);
    const draws = (await this.pull("draws")).filter((at) => at >= mark && at <= lifted);
    this.pointer = to;
    return this.record({
      name, kind: "drag", klmSeconds: round((m ? KLM.M : 0) + KLM.P + KLM.B + KLM.P + KLM.B, 2),
      travelPx: Math.round(travelTo + distance(from, to)), responseMs: response.ms, respondedBy: response.by,
      heldMs: Math.round(lifted - mark), frames: frameStats(draws),
    });
  }

  /** A step that is only a wait for the planner (no input): what the person sits through. */
  async wait(name, until, timeoutMs = 30000) {
    const began = Date.now();
    let ok = true;
    try { await until(); } catch { ok = false; }
    return this.record({ name, kind: "wait", klmSeconds: 0, waitedMs: Date.now() - began, ok, timedOut: !ok && Date.now() - began >= timeoutMs });
  }

  async shot(name) {
    const file = join(this.out, `${this.label}-${name}.png`);
    await this.page.screenshot({ path: file });
    return file;
  }

  async controls() { return this.page.evaluate(DUMP_CONTROLS); }
  async chromeShare() { return this.page.evaluate(CHROME_SHARE); }

  /** Close everything and write <label>.json. `extra` is merged into the result. */
  async finish(extra = {}) {
    let instruments = null;
    try {
      instruments = await this.page.evaluate(() => {
        const tr = window.__qol;
        return { backend: tr.backend, marks: tr.marks, draws: tr.draws.length, longtasks: tr.longtasks, events: tr.events, navigationStart: performance.timeOrigin };
      });
    } catch { /* the page may be gone */ }
    const video = this.page.video();
    await this.context.close();
    let videoPath = null;
    try { videoPath = video === null ? null : await video.path(); } catch { videoPath = null; }
    await this.browser.close();
    this.server.close();
    const klm = round(this.steps.reduce((sum, step) => sum + (step.klmSeconds ?? 0), 0), 2);
    const waits = round(this.steps.reduce((sum, step) => sum + (step.waitedMs ?? 0) + Math.max(0, (step.responseMs ?? 0) - 100), 0) / 1000, 2);
    const result = {
      label: this.label, chrome: this.chrome, device: this.device, build: this.build, startedAt: this.startedAt,
      totals: {
        steps: this.steps.filter((step) => step.kind !== "wait").length, klmSeconds: klm, systemWaitSeconds: waits,
        expertSeconds: round(klm + waits, 2), travelPx: this.steps.reduce((sum, step) => sum + (step.travelPx ?? 0), 0),
      },
      steps: this.steps, instruments, video: videoPath,
      api: { calls: this.api.log, unknown: this.api.unknown, saves: this.api.saves, enquiries: this.api.enquiries },
      consoleErrors: [...this.consoleErrors.entries()].map(([text, count]) => ({ text, count })), pageErrors: this.pageErrors,
      ...extra,
    };
    writeFileSync(join(this.out, `${this.label}.json`), `${JSON.stringify(result, null, 2)}\n`);
    return result;
  }
}
