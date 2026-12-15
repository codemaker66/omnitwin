import http from "node:http";
import { expect, test, type Browser } from "@playwright/test";
import warmTheServer from "./support/t876-warm-new.js";

// The warm-up that CI's browser shards run before their first case (support/warm-the-server.ts) loads the real
// planner, so it must let that page reach nothing but the development server, and that only by reading. Two small
// servers stand in here: "site" for the development server and "api" for the API. The site's page does what a planner
// could: it reads the API, writes to it on open, opens a socket to it, writes through the site, registers a service
// worker, and writes again as the page is left, once by a request that outlives the page and once by a beacon. A plain
// browser context shows that the page really does every one of those; the warm-up must let none of it arrive.
//
// The page holds its own load event until everything it sends on open has been answered or turned away. The warm-up
// leaves once the page has loaded and its network has been quiet for half a second, and that half second can pass
// before a stalled runner has sent anything at all: a case that relied on it failed once in CI.
//
// One thing the warm-up cannot refuse is a read that the server itself sends on to another origin. That read does
// arrive there, and the warm-up must then fail, whether or not it was answered.

interface Stand {
  readonly origin: string;
  /** Every request that arrived, as "METHOD /path". */
  readonly seen: string[];
  close(): Promise<void>;
}

type Answer = (path: string, origin: string) => { readonly type: string; readonly body: string } | { readonly movedTo: string } | "hang up" | null;

async function stand(answer: Answer): Promise<Stand> {
  const seen: string[] = [];
  let origin = "";
  let settled = false;
  const held: http.ServerResponse[] = [];
  const server = http.createServer((request, response) => {
    const path = (request.url ?? "").split("?")[0] ?? "";
    seen.push(`${request.method ?? "?"} ${path}`);
    if (path === HELD && !settled) {
      held.push(response);
      return;
    }
    if (path === SETTLED) {
      settled = true;
      for (const waiting of held.splice(0)) waiting.writeHead(204).end();
    }
    const found = answer(path, origin);
    if (found === "hang up") {
      request.socket.destroy();
      return;
    }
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
/** An image the page cannot load without, kept waiting until the page asks for the second of these. */
const HELD = "/held-until-settled";
const SETTLED = "/settled";

/**
 * A page that does what a planner could do to an API, on open and as it is left. Its load event waits for all that it
 * sends on open to be answered or turned away.
 */
function plannerPage(apiBase: string, readsAMovedFile: boolean): string {
  return `<!doctype html><title>stand-in planner</title><img src=${JSON.stringify(HELD)} alt=""><script type="module">await new Promise((go) => setTimeout(go, 600));
    const api = ${JSON.stringify(apiBase)};
    const socket = new WebSocket(api.replace(/^http/, "ws") + "/socket");
    Promise.allSettled([
      fetch(api + "/configurations/warm-up"),
      fetch(api + "/configurations", { method: "POST", body: "{}" }),
      fetch("/own-file.json"),
      fetch("/write-through-the-site", { method: "POST", body: "x" }),
      ${readsAMovedFile ? `fetch(${JSON.stringify(MOVED)}),` : ""}
      new Promise((closed) => { socket.addEventListener("close", closed); }),
      navigator.serviceWorker.register(${JSON.stringify(WORKER)}),
    ]).then(() => fetch(${JSON.stringify(SETTLED)}));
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
 * or at the site's root. With `sendsAReadOn` the page also reads one file that the site sends on to the API's origin,
 * which takes the read and hangs up without an answer.
 */
async function pair(apiAt: "its own origin" | "under the site" | "the site's root", sendsAReadOn = false): Promise<Pair> {
  const api = await stand((path) => path === MOVED ? "hang up" : null);
  const site = await stand((path, origin) => {
    const apiBase = apiAt === "its own origin" ? api.origin : apiAt === "under the site" ? `${origin}/api` : origin;
    if (path === "/src/config/env.ts") return { type: "text/javascript", body: `export const API_URL = ${JSON.stringify(apiBase)};` };
    if (path === "/plan/warm-up") return { type: "text/html", body: plannerPage(apiBase, sendsAReadOn) };
    if (path === "/own-file.json") return { type: "application/json", body: "{}" };
    if (path === WORKER) return { type: "text/javascript", body: "self.addEventListener('fetch', () => {});" };
    if (path === MOVED && sendsAReadOn) return { movedTo: `${api.origin}${MOVED}` };
    return null;
  });
  return { site, api, close: async () => { await site.close(); await api.close(); } };
}

/**
 * Opens the stand-in planner in a plain context and leaves it, and returns once everything it sends has been heard:
 * the API's read, the write on open, the socket and both leaving writes at `heard` under `underApi`, and the write
 * through the site and the service worker's script at the site.
 */
async function throughAPlainContext(browser: Browser, stands: Pair, heard: Stand, underApi: string): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${stands.site.origin}/plan/warm-up`);
  await expect.poll(() => heard.seen).toEqual(expect.arrayContaining([
    `GET ${underApi}/configurations/warm-up`, `POST ${underApi}/configurations`, `SOCKET ${underApi}/socket`,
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

test.describe("T-876 stand-ins new held back", () => {
  test("lets nothing reach an API on another origin, on open or as its page is left", async ({ browser }) => {
    // First, that the stand-in planner really sends: through a plain context all of it arrives at the API.
    const plain = await pair("its own origin");
    await throughAPlainContext(browser, plain, plain.api, "");
    await plain.close();

    const stands = await pair("its own origin");
    const said = await warmed(stands);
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

    // What no refusal reaches: a read that the server itself sends on to another origin. It arrives there, and the
    // warm-up fails for it, saying nothing else. That the read was never answered does not excuse it.
    const sentOn = await pair("its own origin", true);
    const said2: string[] = [];
    await expect(warmTheServer({ projects: [{ use: { baseURL: sentOn.site.origin } }] }, (line) => { said2.push(line); }))
      .rejects.toThrow(`reached something other than a read of the development server: GET ${sentOn.api.origin}. No case has run.`);
    await alreadyOnItsWay();
    expect(sentOn.api.seen).toEqual([`GET ${MOVED}`]);
    expect(sentOn.site.seen.filter(notAReading)).toEqual([]);
    expect(said2).toEqual([]);
    await sentOn.close();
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
