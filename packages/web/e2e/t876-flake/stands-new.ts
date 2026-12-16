import http from "node:http";

// The warm-up that CI's browser shards run before their first case (support/warm-the-server.ts) loads the real
// planner, so it must let that page reach nothing but the development server, and that only by reading. Two small
// servers stand in here: "site" for the development server and "api" for the API. The site's page does what a planner
// could: it reads the API, writes to it on open, opens a socket to it, writes through the site, registers a service
// worker, and writes again as the page is left, once by a request that outlives the page and once by a beacon. A plain
// browser context shows that the page really does every one of those; the warm-up must let none of it arrive.
//
// Playwright does not ask a route about everything. One page here also goes round it: it reads a file that the site
// sends on to the API's origin, and has a worker do the same and open a socket. A plain context shows that all three
// arrive; the warm-up must let none of them, and must fail for the page's own read. The answer that sends a read on
// carries a great deal of headers. The browser repeats them when it announces the second hop and not when it holds it,
// which makes the hold come first: the order in which Playwright loses the hop's address.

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
      response.setHeader("x-a-great-deal", "-".repeat((globalThis as unknown as { T876_DEAL: number }).T876_DEAL));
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
/** Characters of header on an answer that sends a read on. Chromium takes 256 KB of headers at most. */
const A_GREAT_DEAL = 200_000;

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
    ${goesRoundTheRoute ? (globalThis as unknown as { T876_NO_WORKER: boolean }).T876_NO_WORKER ? ROUND_THE_ROUTE.replace("new Worker(", "void (") : ROUND_THE_ROUTE : ""}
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

export { pair };
