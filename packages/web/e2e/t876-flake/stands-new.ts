import http from "node:http";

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
  return `<!doctype html><title>stand-in planner</title><img src=${JSON.stringify(HELD)} alt=""><script type="module">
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

export { pair };
