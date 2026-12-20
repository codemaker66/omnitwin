import http from "node:http";
import { expect, test, type Browser } from "@playwright/test";
import warmTheServer from "./support/warm-the-server.js";

// The warm-up that CI's browser shards run before their first case (support/warm-the-server.ts) loads the real
// planner, so it must let that page reach nothing but the development server, and that only by reading. Two small
// servers stand in here: "site" for the development server and "api" for the API. The site's page does what a planner
// could: it reads the API, writes to it on open, opens a socket to it, writes through the site, registers a service
// worker, and writes again as the page is left, once by a request that outlives the page and once by a beacon. A plain
// browser context shows that the page really does every one of those; the warm-up must let none of it arrive.
//
// Playwright does not ask a route about everything. One page here also goes round it: it reads a file that the site
// sends on to the API's origin, and has a worker do the same and open a socket. A plain context shows that all three
// arrive; the warm-up must let none of them, and must fail for the page's own read. The browser holds that read's second
// hop before or after it announces it, as it happens, and when the hold comes first Playwright loses the hop's address:
// the warm-up must notice the read in either order.

interface Stand {
  readonly origin: string;
  /** Every request that arrived, as "METHOD /path". */
  readonly seen: string[];
  close(): Promise<void>;
}

type Answer = (path: string, origin: string) => { readonly type: string; readonly body: string } | { readonly movedTo: string } | null;

async function stand(answer: Answer): Promise<Stand> {
  const seen: string[] = [];
  let origin = "";
  const server = http.createServer((request, response) => {
    const path = (request.url ?? "").split("?")[0] ?? "";
    seen.push(`${request.method ?? "?"} ${path}`);
    const found = answer(path, origin);
    response.setHeader("access-control-allow-origin", "*");
    if (found === null) {
      response.statusCode = 204;
      response.end();
      return;
    }
    if ("movedTo" in found) {
      response.statusCode = 302;
      response.setHeader("location", found.movedTo);
      response.end();
      return;
    }
    response.setHeader("content-type", found.type);
    response.end(found.body);
  });
  server.on("upgrade", (request, socket) => {
    seen.push(`SOCKET ${request.url ?? ""}`);
    socket.destroy();
  });
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  const address = server.address();
  if (address === null || typeof address === "string") throw new Error("The stand-in server has no port.");
  origin = `http://127.0.0.1:${String(address.port)}`;
  return {
    origin,
    seen,
    close: () => new Promise<void>((resolve) => {
      server.closeAllConnections();
      server.close(() => { resolve(); });
    }),
  };
}

const WORKER = "/stand-in-worker.js";
const MOVED = "/moved-file.json";
const MOVED_FOR_A_WORKER = "/moved-file-for-a-worker.json";
const SOCKET_IN_A_WORKER = "/socket-in-a-worker";

/** What a page does that Playwright asks no route about: its own read that is sent on, and a worker's, and its socket. */
const ROUND_THE_ROUTE = `
    fetch(${JSON.stringify(MOVED)}).catch(() => {});
    const inAWorker = "fetch(" + JSON.stringify(location.origin + ${JSON.stringify(MOVED_FOR_A_WORKER)}) + ").catch(() => {});"
      + "new WebSocket(" + JSON.stringify(api.replace(/^http/, "ws") + ${JSON.stringify(SOCKET_IN_A_WORKER)}) + ");";
    new Worker(URL.createObjectURL(new Blob([inAWorker], { type: "text/javascript" })));`;

/** A page that does what a planner could do to an API, on open and as it is left. */
function plannerPage(apiBase: string, goesRoundTheRoute: boolean): string {
  return `<!doctype html><title>stand-in planner</title><script type="module">
    const api = ${JSON.stringify(apiBase)};
    fetch(api + "/configurations/warm-up").catch(() => {});
    fetch(api + "/configurations", { method: "POST", body: "{}" }).catch(() => {});
    fetch("/own-file.json").catch(() => {});
    fetch("/write-through-the-site", { method: "POST", body: "x" }).catch(() => {});
    ${goesRoundTheRoute ? ROUND_THE_ROUTE : ""}
    try { new WebSocket(api.replace(/^http/, "ws") + "/socket"); } catch {}
    if (navigator.serviceWorker) navigator.serviceWorker.register(${JSON.stringify(WORKER)}).catch(() => {});
    const leave = () => {
      fetch(api + "/leave", { method: "POST", keepalive: true, body: "bye" }).catch(() => {});
      navigator.sendBeacon(api + "/beacon", "bye");
    };
    addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") leave(); });
  </script>`;
}

interface Pair { readonly site: Stand; readonly api: Stand; close(): Promise<void> }

/**
 * The two stand-ins. `apiAt` says where the site's app is told its API is: on the API's own origin, under the site,
 * or at the site's root. With `goesRoundTheRoute` the page also does the three things a route is not asked about.
 */
async function pair(apiAt: "its own origin" | "under the site" | "the site's root", goesRoundTheRoute = false): Promise<Pair> {
  const api = await stand(() => null);
  const site = await stand((path, origin) => {
    const apiBase = apiAt === "its own origin" ? api.origin : apiAt === "under the site" ? `${origin}/api` : origin;
    if (path === "/src/config/env.ts") return { type: "text/javascript", body: `export const API_URL = ${JSON.stringify(apiBase)};` };
    if (path === "/plan/warm-up") return { type: "text/html", body: plannerPage(apiBase, goesRoundTheRoute) };
    if (path === "/own-file.json") return { type: "application/json", body: "{}" };
    if (path === WORKER) return { type: "text/javascript", body: "self.addEventListener('fetch', () => {});" };
    if (path === MOVED || path === MOVED_FOR_A_WORKER) return { movedTo: `${api.origin}${path}` };
    return null;
  });
  return { site, api, close: async () => { await site.close(); await api.close(); } };
}

/**
 * Opens the stand-in planner in a plain context and leaves it, and returns once everything it sends has been heard:
 * the API's read, the write on open, the socket and both leaving writes at `heard` under `underApi`, with whatever
 * `besides` names, and the write through the site and the service worker's script at the site.
 */
async function throughAPlainContext(browser: Browser, stands: Pair, heard: Stand, underApi: string, besides: readonly string[] = []): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${stands.site.origin}/plan/warm-up`);
  await expect.poll(() => heard.seen).toEqual(expect.arrayContaining([
    `GET ${underApi}/configurations/warm-up`, `POST ${underApi}/configurations`, `SOCKET ${underApi}/socket`, ...besides,
  ]));
  await expect.poll(() => stands.site.seen).toEqual(expect.arrayContaining(["POST /write-through-the-site", `GET ${WORKER}`]));
  await page.goto("about:blank");
  await expect.poll(() => heard.seen).toEqual(expect.arrayContaining([`POST ${underApi}/leave`, `POST ${underApi}/beacon`]));
  await context.close();
}

/** The warm-up's browser is closed when it returns; this is only for what was already on its way. */
const alreadyOnItsWay = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 300); });
const notAReading = (line: string): boolean => !line.startsWith("GET ") && !line.startsWith("HEAD ");
const hostOf = (origin: string): string => new URL(origin).host;

/** Runs the warm-up against a pair's site and returns the one line it said, which a shard's log would have had. */
async function warmed(stands: Pair): Promise<string> {
  const said: string[] = [];
  await warmTheServer({ projects: [{ use: { baseURL: stands.site.origin } }] }, (line) => { said.push(line); });
  await alreadyOnItsWay();
  expect(said).toHaveLength(1);
  return said[0] ?? "";
}

test.describe("the browser shards' warm-up", () => {
  test("lets nothing reach an API on another origin, on open or as its page is left", async ({ browser }) => {
    // First, that the stand-in planner really sends: through a plain context all of it arrives at the API.
    const plain = await pair("its own origin", true);
    await throughAPlainContext(browser, plain, plain.api, "", [`GET ${MOVED}`, `GET ${MOVED_FOR_A_WORKER}`, `SOCKET ${SOCKET_IN_A_WORKER}`]);
    await plain.close();

    const stands = await pair("its own origin");
    const said = await warmed(stands);
    // Beside it, the capture browser drew a frame, and reached no stand-in: what each one heard is checked below. Its
    // line is either kind, since its failure only costs time and must not fail a run, this case included.
    expect(said).toMatch(/The capture browser's graphics(?:: warmed in \d+\.\d s, drawn by \S.*| could not be warmed \(.+\); the first capture case will wait for them itself)\.$/u);
    expect(stands.api.seen).toEqual([]);
    expect(stands.site.seen).toEqual(expect.arrayContaining(["GET /plan/warm-up", "GET /own-file.json"]));
    expect(stands.site.seen.filter(notAReading)).toEqual([]);
    // No service worker was registered: its script was never asked for.
    expect(stands.site.seen).not.toContain(`GET ${WORKER}`);
    // And it says what it turned away.
    for (const turnedAway of [`GET ${stands.api.origin}`, `POST ${stands.api.origin}`, `POST ${stands.site.origin}`, `a socket to ${hostOf(stands.api.origin)}`]) {
      expect(said).toContain(turnedAway);
    }
    await stands.close();

    // What the route is not asked about does not arrive either, and the warm-up fails for the read that the server
    // itself sends on to another origin, saying nothing else.
    const round = await pair("its own origin", true);
    const said2: string[] = [];
    await expect(warmTheServer({ projects: [{ use: { baseURL: round.site.origin } }] }, (line) => { said2.push(line); }))
      .rejects.toThrow(`asked past its route for something other than a read of the development server: GET ${round.api.origin}. No case has run.`);
    await alreadyOnItsWay();
    expect(round.api.seen).toEqual([]);
    expect(round.site.seen.filter(notAReading)).toEqual([]);
    expect(said2).toEqual([]);
    await round.close();
  });

  test("lets nothing reach an API that is served through the development server", async ({ browser }) => {
    // Through a plain context the API's read, write, socket and leaving all arrive at the site, under /api.
    const plain = await pair("under the site");
    await throughAPlainContext(browser, plain, plain.site, "/api");
    await plain.close();

    const stands = await pair("under the site");
    const said = await warmed(stands);
    expect(stands.site.seen.filter((line) => line.includes(" /api"))).toEqual([]);
    expect(stands.site.seen.filter(notAReading)).toEqual([]);
    expect(stands.site.seen).toEqual(expect.arrayContaining(["GET /plan/warm-up", "GET /own-file.json"]));
    expect(stands.site.seen).not.toContain(`GET ${WORKER}`);
    expect(stands.api.seen).toEqual([]);
    for (const turnedAway of [`GET ${stands.site.origin}`, `POST ${stands.site.origin}`, `a socket to ${hostOf(stands.site.origin)}`]) {
      expect(said).toContain(turnedAway);
    }
    await stands.close();
  });

  test("refuses a server that is not on this machine, and an API at the server's root, before it loads the planner", async () => {
    const said: string[] = [];
    const report = (line: string): void => { said.push(line); };
    await expect(warmTheServer({ projects: [{ use: { baseURL: "https://planner.example.test" } }] }, report)).rejects.toThrow(/is not one\. No case has run\./u);
    await expect(warmTheServer({ projects: [{ use: {} }] }, report)).rejects.toThrow(/has no base URL to load/u);

    const atTheRoot = await pair("the site's root");
    await expect(warmTheServer({ projects: [{ use: { baseURL: atTheRoot.site.origin } }] }, report)).rejects.toThrow(/served from the root of the development server/u);
    await alreadyOnItsWay();
    expect(atTheRoot.site.seen).not.toContain("GET /plan/warm-up");
    expect(atTheRoot.site.seen.filter(notAReading)).toEqual([]);
    expect(atTheRoot.api.seen).toEqual([]);
    expect(said).toEqual([]);
    await atTheRoot.close();
  });
});
