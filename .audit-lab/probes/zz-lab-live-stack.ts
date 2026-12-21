import { appendFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";
import { expect, type Browser, type BrowserContext, type Page, type Request, type Route, type WebSocketRoute } from "@playwright/test";

// ---------------------------------------------------------------------------
// Audit lab: what the two-browser cases share, on the live stack .audit-lab/stack.sh starts (a database of its own,
// the API in test mode, the development server). Copied in for one step only.
//
// Only what every version of the planner has is used: the stores the page itself serves (imported by the URL Vite
// serves them at, as e2e/layout-live-coediting.spec.ts does), the browser's own routing, and the database for what
// is stored. People are read from the seeded database at run time; no address is written here.
// ---------------------------------------------------------------------------

function required(name: string): string {
  const value = process.env[name];
  if (value === undefined || value === "") throw new Error(`${name} is not set: these cases run only on the stack .audit-lab/stack.sh starts`);
  return value;
}

export const API = required("E2E_API_URL");
export const VENUE = required("E2E_VENUE_ID");
export const GRAND_HALL = required("E2E_SPACE_ID");
export const FIRST_ID = required("LAB_FIRST_ID");
export const SECOND_ID = required("LAB_SECOND_ID");
const DATABASE_URL = required("LAB_DATABASE_URL");
const API_DIR = required("LAB_API_DIR");
const NOTES = join(process.env["LAB_OUT"] ?? join(process.cwd(), "test-results"), "notes");
/** The catalogue's 6ft round table, as the committed spec places it. */
export const ROUND_TABLE = "a1ef4d89-7786-5878-bee1-87b3fac28200";
const LOCAL_HOSTS: ReadonlySet<string> = new Set(["127.0.0.1", "localhost", "[::1]"]);
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/giu;
const BATCH_PATH = /\/configurations\/[^/]+\/objects\/batch$/u;

{
  const target = new URL(DATABASE_URL);
  if (target.hostname !== "127.0.0.1" || target.port !== "55477" || target.pathname !== "/venviewer_two_browsers") {
    throw new Error("These cases read only the lab's own database: 127.0.0.1:55477/venviewer_two_browsers");
  }
}

export const sleep = (ms: number): Promise<void> => new Promise((resolve) => { setTimeout(resolve, ms); });

export function note(file: string, line: string): void {
  mkdirSync(NOTES, { recursive: true });
  appendFileSync(join(NOTES, file), `${line}\n`);
}

// --- the database, read directly (what is stored) ---------------------------------------------------------------

interface PgResult<R> { readonly rows: R[] }
interface PgPool {
  query<R>(text: string, values?: readonly unknown[]): Promise<PgResult<R>>;
  end(): Promise<void>;
}
interface PgModule {
  readonly Pool: new (options: { connectionString: string; max: number; application_name: string }) => PgPool;
}
const pg = createRequire(join(API_DIR, "package.json"))("pg") as PgModule;
let pool: PgPool | null = null;
function db(): PgPool {
  pool ??= new pg.Pool({ connectionString: DATABASE_URL, max: 2, application_name: "two-browsers-cases" });
  return pool;
}
export async function closeDatabase(): Promise<void> {
  const open = pool;
  pool = null;
  if (open !== null) await open.end();
}

export interface Piece {
  readonly id: string;
  readonly x: number;
  readonly z: number;
  readonly centerpiece: string | null;
}

export interface Stored { readonly revision: number; readonly pieces: readonly Piece[] }

export async function storedLayout(configId: string): Promise<Stored> {
  const config = await db().query<{ revision: number }>("select revision from configurations where id = $1", [configId]);
  const rows = await db().query<{ id: string; x: string; z: string; centerpiece: string | null }>(
    "select id, position_x as x, position_z as z, metadata->>'centerpiece' as centerpiece from placed_objects where configuration_id = $1 order by id",
    [configId],
  );
  return {
    revision: config.rows[0]?.revision ?? -1,
    pieces: rows.rows.map((row) => ({ id: row.id, x: Number(row.x), z: Number(row.z), centerpiece: row.centerpiece })),
  };
}

// --- people ------------------------------------------------------------------------------------------------------

export interface Person {
  readonly id: string;
  readonly email: string;
  readonly role: string;
  readonly platformRole: "none" | "operator" | "admin";
  readonly venueId: string | null;
  readonly name: string;
  /** How the notes name them: "first planner", "second planner". */
  readonly label: string;
}

export async function person(id: string, label: string): Promise<Person> {
  const { rows } = await db().query<{ id: string; email: string; name: string; role: string; platform_role: string; venue_id: string | null }>(
    "select id, email, name, role, platform_role, venue_id from users where id = $1", [id],
  );
  const row = rows[0];
  if (row === undefined) throw new Error(`no user ${id} in the lab's database`);
  const platformRole = row.platform_role === "operator" || row.platform_role === "admin" ? row.platform_role : "none";
  return { id: row.id, email: row.email, role: row.role, platformRole, venueId: row.venue_id, name: row.name, label };
}

function tokenOf(who: Person): string {
  return JSON.stringify({ id: who.id, email: who.email, role: who.role, platformRole: who.platformRole, venueId: who.venueId });
}

async function api(who: Person, method: string, path: string, body?: unknown): Promise<unknown> {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: { authorization: `Bearer ${tokenOf(who)}`, ...(body === undefined ? {} : { "content-type": "application/json" }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`${method} ${path} answered ${String(response.status)} ${text.slice(0, 300)}`);
  return text.length === 0 ? null : (JSON.parse(text) as unknown);
}

interface WireConfig { readonly id: string; readonly revision: number }

/** A layout in the Grand Hall, made and filled the way the committed spec makes one. */
export async function createLayout(owner: Person, tables: readonly (readonly [number, number])[], name: string): Promise<WireConfig> {
  const created = (await api(owner, "POST", "/configurations", {
    spaceId: GRAND_HALL, venueId: VENUE, name, layoutStyle: "dinner-rounds",
  }) as { data: WireConfig }).data;
  if (tables.length === 0) return created;
  await api(owner, "POST", `/configurations/${created.id}/objects/batch`, {
    expectedRevision: created.revision,
    objects: tables.map(([x, z], index) => ({
      assetDefinitionId: ROUND_TABLE, positionX: x, positionY: 0, positionZ: z,
      rotationX: 0, rotationY: 0, rotationZ: 0, scale: 1, sortOrder: index,
    })),
  });
  return (await api(owner, "GET", `/configurations/${created.id}`) as { data: WireConfig }).data;
}

// --- what one browser sends and meets ----------------------------------------------------------------------------

export interface Traffic {
  /** Every request to the API: when, and its kind (method and path, ids as :id). */
  readonly sent: { readonly at: number; readonly kind: string }[];
  /** Layout saves answered with a refusal, by status and code; saves that never reached an answer, by error. */
  readonly refused: Map<string, number>;
  /** Frames this page sent on the layout's socket, by type. */
  readonly framesSent: Map<string, number>;
  readonly blockedHosts: Set<string>;
  readonly pageErrors: string[];
  readonly consoleErrors: string[];
  saves: number;
}

function kindOf(method: string, url: string): string {
  return `${method} ${new URL(url).pathname.replace(UUID, ":id")}`;
}

function bump(map: Map<string, number>, key: string, by = 1): void {
  map.set(key, (map.get(key) ?? 0) + by);
}

export interface DroppedSave {
  readonly at: number;
  /** What the server answered the save whose answer the page never got: it landed only with a 2xx. */
  readonly status: number;
  readonly revision: number | null;
  readonly error: string | null;
}

/**
 * Lets a layout save that places a new piece reach the server, then drops its answer on the way back, as a blink of
 * the connection does: the server stores it, the page hears nothing. Only saves carrying a new piece (one without
 * an id) are taken, so the save dropped is the one that placed what the case placed.
 */
export class AnswerDrop {
  private remaining = 0;
  private goingAway: (() => Promise<void>) | null = null;
  private readonly taken = new WeakSet<Request>();
  readonly dropped: DroppedSave[] = [];

  arm(count: number, goingAway: (() => Promise<void>) | null = null): void {
    this.remaining = count;
    this.goingAway = goingAway;
  }

  wasDropped(request: Request): boolean {
    return this.taken.has(request);
  }

  wants(request: Request): boolean {
    if (this.remaining <= 0 || request.method() !== "POST" || !BATCH_PATH.test(new URL(request.url()).pathname)) return false;
    try {
      const body: unknown = request.postDataJSON();
      const objects: unknown = typeof body === "object" && body !== null ? Reflect.get(body, "objects") : null;
      return Array.isArray(objects) && objects.some((object: unknown) =>
        typeof object === "object" && object !== null && (Reflect.get(object, "id") === undefined || Reflect.get(object, "id") === null));
    } catch {
      return false;
    }
  }

  async take(route: Route): Promise<void> {
    this.remaining -= 1;
    this.taken.add(route.request());
    const at = Date.now();
    let status = 0;
    let revision: number | null = null;
    let error: string | null = null;
    try {
      const response = await route.fetch();
      status = response.status();
      const body: unknown = await response.json().catch(() => null);
      const data: unknown = typeof body === "object" && body !== null ? Reflect.get(body, "data") : null;
      const value: unknown = typeof data === "object" && data !== null ? Reflect.get(data, "revision") : null;
      revision = typeof value === "number" ? value : null;
    } catch (failure) {
      error = failure instanceof Error ? failure.message.split("\n")[0] ?? "fetch failed" : String(failure);
    }
    const away = this.goingAway;
    if (away !== null) await away();
    this.dropped.push({ at, status, revision, error });
    await route.abort(away === null ? "connectionreset" : "internetdisconnected").catch(() => undefined);
  }
}

/** The page's link: how slow it is, and whether it is away (API requests fail, the room's socket is refused). */
export interface Link {
  slowMs: number;
  away: boolean;
  socket: WebSocketRoute | null;
}

export interface Planner {
  readonly person: Person;
  readonly context: BrowserContext;
  readonly page: Page;
  readonly traffic: Traffic;
  readonly drop: AnswerDrop;
  readonly link: Link;
  readonly configId: string;
  /** Times this person was shown "which version" and answered it (Keep mine), as seen from the cases. */
  answered: number;
}

export interface OpenOptions {
  /** Delay every API request, and every frame of the layout's socket each way by half, by this much. */
  readonly slowMs?: number;
  /** Route the layout's socket through the browser (needed to delay it, count its frames or refuse it). */
  readonly routeSocket?: boolean;
  /** The window's size (1280 x 800 unless given): set as the page opens, so the canvas is never resized under a case. */
  readonly viewport?: { readonly width: number; readonly height: number };
  /**
   * Opens the layout at rest, as the repository's own browser cases do: no opening show (it holds the camera, and drops
   * any view asked for, until it ends), and the drawn hall at once, as a visitor to the product meets it.
   */
  readonly atRest?: boolean;
}

/**
 * One person's planner on a layout, in a browser context of its own: signed in by the e2e bypass with their seeded
 * identity, live room on (as the committed spec opens it). Requests to hosts off this runner are refused.
 */
export async function openPlanner(browser: Browser, who: Person, configId: string, options: OpenOptions = {}): Promise<Planner> {
  const context = await browser.newContext({ viewport: options.viewport ?? { width: 1280, height: 800 } });
  if (options.atRest === true) {
    await context.addInitScript(() => {
      window.localStorage.setItem("venviewer.assembly", "off");
      window.localStorage.setItem("venviewer.e2e.splats", "off");
    });
  }
  const seedUser = { id: who.id, email: who.email, role: who.role, platformRole: who.platformRole, venueId: who.venueId, name: who.name };
  await context.addInitScript((seed) => {
    // The page's sockets, so a case can drop the layout's connection; and the browser's own word on the network,
    // so a case can say "offline" without touching the development server's socket (dropping that reloads the page).
    const Native = window.WebSocket;
    const sockets: WebSocket[] = [];
    Object.assign(window, {
      __OMNITWIN_E2E__: true,
      __OMNITWIN_E2E_LIVE__: true,
      __OMNITWIN_SEED_USER__: seed,
      __layoutLiveSockets: sockets,
      __labOffline: false,
    });
    window.WebSocket = class extends Native {
      constructor(url: string | URL, protocols?: string | string[]) {
        super(url, protocols);
        sockets.push(this);
      }
    } as typeof WebSocket;
    Object.defineProperty(Navigator.prototype, "onLine", { configurable: true, get: () => Reflect.get(window, "__labOffline") !== true });
  }, seedUser);

  const traffic: Traffic = { sent: [], refused: new Map(), framesSent: new Map(), blockedHosts: new Set(), pageErrors: [], consoleErrors: [], saves: 0 };
  const drop = new AnswerDrop();
  const link: Link = { slowMs: options.slowMs ?? 0, away: false, socket: null };

  await context.route(
    (url) => url.href.startsWith(API) || ((url.protocol === "http:" || url.protocol === "https:") && !LOCAL_HOSTS.has(url.hostname)),
    async (route) => {
      const request = route.request();
      if (!request.url().startsWith(API)) {
        traffic.blockedHosts.add(new URL(request.url()).host);
        await route.abort("blockedbyclient").catch(() => undefined);
        return;
      }
      if (link.away) {
        await route.abort("internetdisconnected").catch(() => undefined);
        return;
      }
      if (link.slowMs > 0) await sleep(link.slowMs);
      if (drop.wants(request)) {
        await drop.take(route);
        return;
      }
      await route.continue().catch(() => undefined);
    },
  );

  if (options.routeSocket === true) {
    await context.routeWebSocket(/\/ws\/configurations\//u, (ws) => {
      if (link.away) {
        void ws.close();
        return;
      }
      link.socket = ws;
      const server = ws.connectToServer();
      const half = Math.round(link.slowMs / 2);
      const later = (send: () => void): void => {
        const deliver = (): void => { try { send(); } catch { /* the socket closed meanwhile */ } };
        if (half > 0) setTimeout(deliver, half);
        else deliver();
      };
      ws.onMessage((message) => {
        if (typeof message === "string") {
          try {
            const type: unknown = Reflect.get(JSON.parse(message) as object, "type");
            bump(traffic.framesSent, typeof type === "string" ? type : "unknown");
          } catch {
            bump(traffic.framesSent, "unreadable");
          }
        }
        later(() => { server.send(message); });
      });
      server.onMessage((message) => { later(() => { ws.send(message); }); });
    });
  }

  const page = await context.newPage();
  page.on("dialog", (dialog) => { void dialog.accept(); });
  page.on("pageerror", (error) => { traffic.pageErrors.push(error.message.split("\n")[0] ?? ""); });
  page.on("console", (message) => {
    if (message.type() === "error" && traffic.consoleErrors.length < 200) traffic.consoleErrors.push(message.text().slice(0, 300));
  });
  page.on("request", (request) => {
    if (!request.url().startsWith(API)) return;
    traffic.sent.push({ at: Date.now(), kind: kindOf(request.method(), request.url()) });
    if (request.method() === "POST" && BATCH_PATH.test(new URL(request.url()).pathname)) traffic.saves += 1;
  });
  page.on("response", (response) => {
    const request = response.request();
    if (request.method() !== "POST" || !BATCH_PATH.test(new URL(request.url()).pathname) || response.status() < 400) return;
    void response.json().then(
      (body: unknown) => {
        const code: unknown = typeof body === "object" && body !== null ? Reflect.get(body, "code") : null;
        bump(traffic.refused, `${String(response.status())} ${typeof code === "string" ? code : "(no code)"}`);
      },
      () => { bump(traffic.refused, `${String(response.status())} (unreadable answer)`); },
    );
  });
  page.on("requestfailed", (request) => {
    if (request.method() !== "POST" || !BATCH_PATH.test(new URL(request.url()).pathname) || drop.wasDropped(request)) return;
    bump(traffic.refused, `no answer: ${request.failure()?.errorText ?? "failed"}`);
  });
  if (options.routeSocket !== true) {
    page.on("websocket", (socket) => {
      if (!socket.url().includes("/ws/configurations/")) return;
      socket.on("framesent", (frame) => {
        try {
          const type: unknown = Reflect.get(JSON.parse(String(frame.payload)) as object, "type");
          bump(traffic.framesSent, typeof type === "string" ? type : "unknown");
        } catch {
          bump(traffic.framesSent, "unreadable");
        }
      });
    });
  }

  const planner: Planner = { person: who, context, page, traffic, drop, link, configId, answered: 0 };
  await page.goto(`/plan/${configId}`, { waitUntil: "domcontentloaded", timeout: 120_000 });
  await waitLoaded(planner);
  return planner;
}

// --- the stores the page serves ----------------------------------------------------------------------------------

interface StoreApi<S> {
  getState(): S;
  subscribe(listener: (state: S) => void): () => void;
}
interface EditorObjectView {
  readonly id: string;
  readonly positionX: number;
  readonly positionZ: number;
  readonly centerpiece?: string | null;
}
interface EditorStateView {
  readonly configId: string | null;
  readonly isLoading: boolean;
  readonly isDirty: boolean;
  readonly isSaving: boolean;
  readonly configRevision: number | null;
  readonly saveConflict?: unknown;
  readonly saveError?: string | null;
  readonly saveErrorCode?: string | null;
  readonly objects: readonly EditorObjectView[];
  beginHistoryGesture(): symbol | null;
  endHistoryGesture(token: symbol): void;
  updateObject(id: string, patch: { positionX: number; positionZ: number }): void;
  addObject(assetId: string, x: number, y: number, z: number): void;
  removeObject(id: string): void;
  setObjectDressing?: (id: string, patch: { readonly centerpiece?: string | null }) => void;
  keepMine?: (isAuthenticated?: boolean) => Promise<boolean>;
  showTheirVersion?: (isAuthenticated?: boolean) => Promise<void>;
}
interface EditorModule { readonly useEditorStore: StoreApi<EditorStateView> }
interface SceneItemView { readonly id: string; readonly x: number; readonly z: number; readonly centerpiece?: string | null }
interface PlacementModule { readonly usePlacementStore: StoreApi<{ readonly placedItems: readonly SceneItemView[] }> }
interface LiveModule {
  readonly useLayoutLiveStore: StoreApi<{
    readonly status: string;
    readonly participants: readonly unknown[];
    readonly overlay: ReadonlyMap<string, unknown>;
  }>;
}

export interface View {
  readonly editor: readonly Piece[];
  readonly scene: readonly Piece[];
  readonly configId: string | null;
  readonly loading: boolean;
  readonly revision: number | null;
  readonly dirty: boolean;
  readonly saving: boolean;
  /** "Which version": a save conflict waits for this person's choice. */
  readonly asked: boolean;
  readonly saveError: string | null;
  readonly saveErrorCode: string | null;
  readonly live: string;
  readonly participants: number;
  readonly overlay: number;
}

/** What one page holds: its editor (what its saves send), its scene (what it draws), and how it stands. */
export async function viewOf(page: Page): Promise<View | null> {
  return page.evaluate(async () => {
    const editor = (await import("/src/stores/editor-store.ts")) as EditorModule;
    const placement = (await import("/src/stores/placement-store.ts")) as PlacementModule;
    const live = (await import("/src/stores/layout-live-store.ts")) as LiveModule;
    const state = editor.useEditorStore.getState();
    const room = live.useLayoutLiveStore.getState();
    return {
      editor: state.objects.map((o) => ({ id: o.id, x: o.positionX, z: o.positionZ, centerpiece: o.centerpiece ?? null })),
      scene: placement.usePlacementStore.getState().placedItems.map((i) => ({ id: i.id, x: i.x, z: i.z, centerpiece: i.centerpiece ?? null })),
      configId: state.configId,
      loading: state.isLoading,
      revision: state.configRevision,
      dirty: state.isDirty,
      saving: state.isSaving,
      asked: state.saveConflict !== null && state.saveConflict !== undefined,
      saveError: state.saveError ?? null,
      saveErrorCode: state.saveErrorCode ?? null,
      live: room.status,
      participants: room.participants.length,
      overlay: room.overlay.size,
    };
  }).catch(() => null);
}

export function describeView(view: View | null): string {
  if (view === null) return "the page could not be read";
  const parts = [`revision ${String(view.revision)}`, view.dirty ? "unsaved work" : "nothing unsaved"];
  if (view.saving) parts.push("saving");
  if (view.asked) parts.push("asked which version");
  if (view.overlay > 0) parts.push(`${String(view.overlay)} live changes drawn on top`);
  if (view.saveError !== null) parts.push(`save line "${view.saveError.slice(0, 120)}"${view.saveErrorCode === null ? "" : ` (${view.saveErrorCode})`}`);
  parts.push(`room ${view.live}`);
  return parts.join(", ");
}

async function waitLoaded(planner: Planner, limitMs = 120_000): Promise<void> {
  await expect.poll(async () => {
    const view = await viewOf(planner.page);
    return view !== null && view.configId === planner.configId && !view.loading;
  }, { timeout: limitMs, message: `${planner.person.label}: waited ${String(limitMs / 1000)} s for the planner to load the layout` }).toBe(true);
}

/** In the live room, with at least this many people in it (the page's own entry counts). */
export async function waitLive(planner: Planner, people: number, limitMs = 60_000): Promise<void> {
  await expect.poll(async () => {
    const view = await viewOf(planner.page);
    return view !== null && view.live === "live" && view.participants >= people;
  }, { timeout: limitMs, message: `${planner.person.label}: waited ${String(limitMs / 1000)} s to be in the live room with ${String(people)}` }).toBe(true);
}

export async function reload(planner: Planner): Promise<void> {
  await planner.page.reload({ waitUntil: "domcontentloaded", timeout: 120_000 });
  await waitLoaded(planner);
}

/** "Keep mine", as the person answers "which version" when it is asked of them. */
export async function answerIfAsked(planner: Planner): Promise<boolean> {
  const view = await viewOf(planner.page);
  if (view === null || !view.asked) return false;
  planner.answered += 1;
  // The answer's own save has an end here: 20 s, then the case goes on and looks again.
  await Promise.race([
    planner.page.evaluate(async () => {
      const editor = (await import("/src/stores/editor-store.ts")) as EditorModule;
      const state = editor.useEditorStore.getState();
      if (typeof state.keepMine === "function") await state.keepMine(true);
      else if (typeof state.showTheirVersion === "function") await state.showTheirVersion(true);
    }).catch(() => undefined),
    sleep(20_000),
  ]);
  return true;
}

export interface Rest {
  readonly rested: boolean;
  readonly waitedMs: number;
  /** How each page stood when the wait ended. */
  readonly state: string;
}

/**
 * Waits until every page has nothing unsaved, no save out, no question waiting and nothing drawn on top, and holds
 * the revision the database holds, for three looks in a row half a second apart; or until the limit. A question of
 * "which version" is answered (Keep mine) as a person would.
 */
export async function waitRested(planners: readonly Planner[], configId: string, limitMs: number): Promise<Rest> {
  const started = Date.now();
  let calm = 0;
  let state = "";
  for (;;) {
    const stored = await storedLayout(configId);
    const parts: string[] = [];
    let all = true;
    for (const planner of planners) {
      if (await answerIfAsked(planner)) all = false;
      const view = await viewOf(planner.page);
      const settled = view !== null && !view.dirty && !view.saving && !view.asked && view.overlay === 0 && view.revision === stored.revision;
      if (!settled) all = false;
      parts.push(`${planner.person.label}: ${describeView(view)}`);
    }
    state = `${parts.join("; ")}; the database at revision ${String(stored.revision)}`;
    calm = all ? calm + 1 : 0;
    if (calm >= 3) return { rested: true, waitedMs: Date.now() - started, state };
    if (Date.now() - started >= limitMs) return { rested: false, waitedMs: Date.now() - started, state };
    await sleep(500);
  }
}

// --- edits, as a gesture makes them ------------------------------------------------------------------------------

/** One gesture, as a drag or a click ends in: its end asks for the autosave. */
export async function placeTable(page: Page, x: number, z: number): Promise<number> {
  return page.evaluate(async ({ asset, nx, nz }) => {
    const editor = (await import("/src/stores/editor-store.ts")) as EditorModule;
    const store = editor.useEditorStore.getState();
    const token = store.beginHistoryGesture();
    const at = Date.now();
    store.addObject(asset, nx, 0, nz);
    if (token !== null) store.endHistoryGesture(token);
    return at;
  }, { asset: ROUND_TABLE, nx: x, nz: z });
}

export async function movePiece(page: Page, id: string, x: number, z: number): Promise<number> {
  return page.evaluate(async ({ pid, nx, nz }) => {
    const editor = (await import("/src/stores/editor-store.ts")) as EditorModule;
    const store = editor.useEditorStore.getState();
    const token = store.beginHistoryGesture();
    const at = Date.now();
    store.updateObject(pid, { positionX: nx, positionZ: nz });
    if (token !== null) store.endHistoryGesture(token);
    return at;
  }, { pid: id, nx: x, nz: z });
}

export async function removePiece(page: Page, id: string): Promise<number> {
  return page.evaluate(async (pid) => {
    const editor = (await import("/src/stores/editor-store.ts")) as EditorModule;
    const store = editor.useEditorStore.getState();
    const token = store.beginHistoryGesture();
    const at = Date.now();
    store.removeObject(pid);
    if (token !== null) store.endHistoryGesture(token);
    return at;
  }, id);
}

/** Dresses a table with a centrepiece. False when this version of the planner has no dressing. */
export async function dressPiece(page: Page, id: string, centerpiece: string): Promise<number | null> {
  return page.evaluate(async ({ pid, value }) => {
    const editor = (await import("/src/stores/editor-store.ts")) as EditorModule;
    const store = editor.useEditorStore.getState();
    if (typeof store.setObjectDressing !== "function") return null;
    const at = Date.now();
    store.setObjectDressing(pid, { centerpiece: value });
    return at;
  }, { pid: id, value: centerpiece });
}

/** The piece standing at a spot in this page's editor (the first, if more than one stands there). */
export function pieceAt(pieces: readonly Piece[], spot: Spot, within = 0.05): Piece | null {
  let best: Piece | null = null;
  let bestDistance = within;
  for (const piece of pieces) {
    const distance = Math.hypot(piece.x - spot.x, piece.z - spot.z);
    if (distance <= bestDistance) {
      best = piece;
      bestDistance = distance;
    }
  }
  return best;
}

export function piecesAt(pieces: readonly Piece[], spot: Spot, within = 0.05): number {
  return pieces.filter((piece) => Math.hypot(piece.x - spot.x, piece.z - spot.z) <= within).length;
}

// --- the connection, dropped and back ----------------------------------------------------------------------------

/** The browser says it is offline (navigator.onLine and the offline event) and the layout's socket closes. */
export async function goAway(planner: Planner): Promise<void> {
  planner.link.away = true;
  if (planner.link.socket !== null) {
    await planner.link.socket.close().catch(() => undefined);
    planner.link.socket = null;
  }
  await planner.page.evaluate(() => {
    Reflect.set(window, "__labOffline", true);
    window.dispatchEvent(new Event("offline"));
    const sockets: unknown = Reflect.get(window, "__layoutLiveSockets");
    if (!Array.isArray(sockets)) return;
    for (const socket of sockets) {
      if (socket instanceof WebSocket && socket.url.includes("/ws/configurations/")) socket.close();
    }
  }).catch(() => undefined);
}

export async function comeBack(planner: Planner): Promise<void> {
  planner.link.away = false;
  await planner.page.evaluate(() => {
    Reflect.set(window, "__labOffline", false);
    window.dispatchEvent(new Event("online"));
  }).catch(() => undefined);
}

// --- the judge ---------------------------------------------------------------------------------------------------

export interface Spot { readonly x: number; readonly z: number }

export interface Verdict {
  readonly surface: string;
  readonly pieces: number;
  /** Pieces standing on a spot another piece already stands on: "standing twice". */
  readonly twice: number;
  /** Spots where a piece was left and none stands. */
  readonly missing: number;
  /** Pieces standing where nobody left one. */
  readonly extra: number;
}

const SAME_SPOT = 0.02;

export function judge(surface: string, intended: readonly Spot[], pieces: readonly Piece[]): Verdict {
  let missing = 0;
  for (const spot of intended) if (piecesAt(pieces, spot, SAME_SPOT) === 0) missing += 1;
  const extra = pieces.filter((piece) => !intended.some((spot) => Math.hypot(piece.x - spot.x, piece.z - spot.z) <= SAME_SPOT)).length;
  const groups: Spot[] = [];
  for (const piece of pieces) {
    if (!groups.some((spot) => Math.hypot(piece.x - spot.x, piece.z - spot.z) <= SAME_SPOT)) groups.push({ x: piece.x, z: piece.z });
  }
  return { surface, pieces: pieces.length, twice: pieces.length - groups.length, missing, extra };
}

export function verdictHolds(verdict: Verdict): boolean {
  return verdict.twice === 0 && verdict.missing === 0 && verdict.extra === 0;
}

export function describeVerdict(verdict: Verdict): string {
  const faults: string[] = [];
  if (verdict.twice > 0) faults.push(`${String(verdict.twice)} standing twice`);
  if (verdict.missing > 0) faults.push(`${String(verdict.missing)} missing`);
  if (verdict.extra > 0) faults.push(`${String(verdict.extra)} where nobody left one`);
  return `${verdict.surface} ${String(verdict.pieces)}${faults.length > 0 ? ` (${faults.join(", ")})` : ""}`;
}

// --- a story, told whatever it finds -----------------------------------------------------------------------------

export class StoryVoid extends Error {}

export interface PhaseRecord {
  readonly name: string;
  /** False for a moment told but not judged (the page is away by design, and a colleague's screen may still draw
   *  its unsaved piece on top until that expires or the page comes back). */
  readonly judged: boolean;
  readonly rested: boolean;
  readonly waitedMs: number;
  readonly state: string;
  readonly verdicts: readonly Verdict[];
}

export class Story {
  readonly phases: PhaseRecord[] = [];
  readonly found: string[] = [];
  readonly planners: Planner[] = [];
  void: string | null = null;
  broke: string | null = null;

  constructor(readonly file: string, readonly name: string, readonly what: string) {}

  say(line: string): void {
    this.found.push(line);
    // eslint-disable-next-line no-console -- the run's own account of what it found
    console.log(`[${this.file}] ${this.name}: ${line}`);
  }
}

/** Reads what is stored and what each screen shows, and judges each against where the pieces were left. */
export async function phase(story: Story, name: string, configId: string, intended: readonly Spot[], rest: Rest, judged = true): Promise<void> {
  const stored = await storedLayout(configId);
  const verdicts: Verdict[] = [judge("database", intended, stored.pieces)];
  for (const planner of story.planners) {
    const view = await viewOf(planner.page);
    if (view === null) {
      verdicts.push({ surface: `${planner.person.label}'s screen (unreadable)`, pieces: 0, twice: 0, missing: intended.length, extra: 0 });
      continue;
    }
    verdicts.push(judge(`${planner.person.label}'s screen`, intended, view.scene));
    verdicts.push(judge(`${planner.person.label}'s editor`, intended, view.editor));
  }
  story.phases.push({ name, judged, rested: rest.rested, waitedMs: rest.waitedMs, state: rest.state, verdicts });
  story.say(`${name}${judged ? "" : " (told, not judged)"}: ${verdicts.map(describeVerdict).join(" · ")}; ${rest.rested ? `at rest after ${(rest.waitedMs / 1000).toFixed(1)} s` : `not at rest after ${(rest.waitedMs / 1000).toFixed(1)} s: ${rest.state}`}`);
}

/** Waits for the dropped save; a story whose save never went, or did not land, is void (said, never passed). */
export async function lostAnswer(story: Story, planner: Planner, limitMs = 20_000): Promise<DroppedSave> {
  const started = Date.now();
  while (planner.drop.dropped.length === 0) {
    if (Date.now() - started > limitMs) throw new StoryVoid(`no save carrying the new piece went within ${String(limitMs / 1000)} s, so no answer was dropped`);
    await sleep(200);
  }
  const dropped = planner.drop.dropped[0] as DroppedSave;
  if (dropped.status < 200 || dropped.status > 299) {
    throw new StoryVoid(`the save whose answer was dropped did not land (the server answered ${String(dropped.status)}${dropped.error === null ? "" : `, ${dropped.error}`})`);
  }
  story.say(`the save landed at revision ${String(dropped.revision)} and its answer was dropped`);
  const waited = Date.now();
  for (;;) {
    const view = await viewOf(planner.page);
    if (view !== null && !view.saving) break;
    if (Date.now() - waited > 15_000) {
      story.say("the page was still saving 15 s after its answer was dropped");
      break;
    }
    await sleep(200);
  }
  return dropped;
}

/** Runs a story to its end whatever it meets, closes its browsers, writes what it found, then judges it. */
export async function tell(story: Story, body: () => Promise<void>): Promise<void> {
  try {
    await body();
  } catch (failure) {
    const message = failure instanceof Error ? failure.message.split("\n")[0] ?? "" : String(failure);
    if (failure instanceof StoryVoid) story.void = message;
    else story.broke = message;
  }
  for (const planner of story.planners) {
    note(`${story.file}-console.txt`, `${story.name} / ${planner.person.label}: page errors ${String(planner.traffic.pageErrors.length)}, console errors ${String(planner.traffic.consoleErrors.length)}, saves sent ${String(planner.traffic.saves)}, refused ${[...planner.traffic.refused].map(([k, n]) => `${k} x${String(n)}`).join(", ") || "none"}, asked which version ${String(planner.answered)}, hosts refused off the runner ${[...planner.traffic.blockedHosts].join(", ") || "none"}`);
    for (const line of [...planner.traffic.pageErrors, ...planner.traffic.consoleErrors].slice(0, 40)) note(`${story.file}-console.txt`, `    ${line}`);
    await planner.context.close().catch(() => undefined);
  }
  const judgedPhases = story.phases.filter((ph) => ph.judged);
  const faults = judgedPhases.flatMap((ph) => ph.verdicts.filter((v) => !verdictHolds(v)).map((v) => `${ph.name}: ${describeVerdict(v)}`));
  const twiceInDatabase = Math.max(0, ...judgedPhases.map((ph) => ph.verdicts[0]?.twice ?? 0));
  const twiceOnScreens = Math.max(0, ...judgedPhases.flatMap((ph) => ph.verdicts.filter((v) => v.surface.endsWith("screen")).map((v) => v.twice)));
  const asked = story.planners.reduce((sum, planner) => sum + planner.answered, 0);
  const verdict = story.void !== null
    ? `VOID: ${story.void}`
    : story.broke !== null
      ? `STOPPED: ${story.broke}${faults.length > 0 ? `; before that FOUND ${faults.join("; ")}` : ""}`
      : faults.length === 0
        ? "every piece stands once, where it was left, in the database and on each screen"
        : `FOUND ${faults.join("; ")}`;
  const line = `${story.name}: ${verdict} | pieces standing twice at most: database ${String(twiceInDatabase)}, screens ${String(twiceOnScreens)}; asked which version ${String(asked)}`;
  note(`${story.file}.txt`, line);
  note(`${story.file}.jsonl`, JSON.stringify({ story: story.name, what: story.what, verdict, void: story.void, broke: story.broke, found: story.found, phases: story.phases }));
  // eslint-disable-next-line no-console -- the run's own account of what it found
  console.log(`[${story.file}] ${line}`);
  expect(story.void, line).toBeNull();
  expect(story.broke, line).toBeNull();
  expect(faults, line).toEqual([]);
}
