import http from "node:http";
import { expect, test, type Browser } from "@playwright/test";
import warmTheServer from "./support/warm-the-server.js";

// The warm-up that CI's browser shards run before their first case (support/warm-the-server.ts) loads the real
// planner, so it must let that page reach nothing but the development server, and that only by reading. Two small
// servers stand in here: "site" for the development server and "api" for the API. The site's page does what a planner
// could: it reads the API, writes to it on open, opens a socket to it, writes through the site, and writes again as
// the page is left. A plain browser context shows that the page really sends all of that; the warm-up must let none
// of it arrive.

interface Stand {
  readonly origin: string;
  /** Every request that arrived, as "METHOD /path". */
  readonly seen: string[];
  close(): Promise<void>;
}

type Answer = (path: string, origin: string) => { readonly type: string; readonly body: string } | null;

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

/** A page that does what a planner could do to an API, on open and as it is left. */
function plannerPage(apiBase: string): string {
  return `<!doctype html><title>stand-in planner</title><script type="module">
    const api = ${JSON.stringify(apiBase)};
    fetch(api + "/configurations/warm-up").catch(() => {});
    fetch(api + "/configurations", { method: "POST", body: "{}" }).catch(() => {});
    fetch("/own-file.json").catch(() => {});
    fetch("/write-through-the-site", { method: "POST", body: "x" }).catch(() => {});
    try { new WebSocket(api.replace(/^http/, "ws") + "/socket"); } catch {}
    const leave = () => {
      fetch(api + "/leave", { method: "POST", keepalive: true, body: "bye" }).catch(() => {});
      navigator.sendBeacon(api + "/beacon", "bye");
    };
    addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") leave(); });
  </script>`;
}

interface Pair { readonly site: Stand; readonly api: Stand; close(): Promise<void> }

/** The two stand-ins. `apiAt` says where the site's app is told its API is: on the API's own origin, or under the site. */
async function pair(apiAt: "its own origin" | "under the site" | "the site's root"): Promise<Pair> {
  const api = await stand(() => null);
  const site = await stand((path, origin) => {
    const apiBase = apiAt === "its own origin" ? api.origin : apiAt === "under the site" ? `${origin}/api` : origin;
    if (path === "/src/config/env.ts") return { type: "text/javascript", body: `export const API_URL = ${JSON.stringify(apiBase)};` };
    if (path === "/plan/warm-up") return { type: "text/html", body: plannerPage(apiBase) };
    if (path === "/own-file.json") return { type: "application/json", body: "{}" };
    return null;
  });
  return { site, api, close: async () => { await site.close(); await api.close(); } };
}

/** Opens the stand-in planner in a plain context and leaves it, and returns once its leaving has been heard. */
async function throughAPlainContext(browser: Browser, stands: Pair, heard: Stand, underApi: string): Promise<void> {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`${stands.site.origin}/plan/warm-up`);
  await expect.poll(() => heard.seen).toEqual(expect.arrayContaining([
    `GET ${underApi}/configurations/warm-up`, `POST ${underApi}/configurations`, `SOCKET ${underApi}/socket`,
  ]));
  await expect.poll(() => stands.site.seen).toContain("POST /write-through-the-site");
  await page.goto("about:blank");
  await expect.poll(() => heard.seen.some((line) => line === `POST ${underApi}/leave` || line === `POST ${underApi}/beacon`)).toBe(true);
  await context.close();
}

/** The warm-up's browser is closed when it returns; this is only for what was already on its way. */
const alreadyOnItsWay = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 300); });
const notAReading = (line: string): boolean => !line.startsWith("GET ") && !line.startsWith("HEAD ");

test.describe("the browser shards' warm-up", () => {
  test("lets nothing reach an API on another origin, on open or as its page is left", async ({ browser }) => {
    // First, that the stand-in planner really sends: through a plain context all of it arrives at the API.
    const plain = await pair("its own origin");
    await throughAPlainContext(browser, plain, plain.api, "");
    await plain.close();

    const warmed = await pair("its own origin");
    await warmTheServer({ projects: [{ use: { baseURL: warmed.site.origin } }] });
    await alreadyOnItsWay();
    expect(warmed.api.seen).toEqual([]);
    expect(warmed.site.seen).toEqual(expect.arrayContaining(["GET /plan/warm-up", "GET /own-file.json"]));
    expect(warmed.site.seen.filter(notAReading)).toEqual([]);
    await warmed.close();
  });

  test("lets nothing reach an API that is served through the development server", async ({ browser }) => {
    // Through a plain context the API's read, write, socket and leaving all arrive at the site, under /api.
    const plain = await pair("under the site");
    await throughAPlainContext(browser, plain, plain.site, "/api");
    await plain.close();

    const warmed = await pair("under the site");
    await warmTheServer({ projects: [{ use: { baseURL: warmed.site.origin } }] });
    await alreadyOnItsWay();
    expect(warmed.site.seen.filter((line) => line.includes(" /api"))).toEqual([]);
    expect(warmed.site.seen.filter(notAReading)).toEqual([]);
    expect(warmed.site.seen).toEqual(expect.arrayContaining(["GET /plan/warm-up", "GET /own-file.json"]));
    expect(warmed.api.seen).toEqual([]);
    await warmed.close();
  });

  test("refuses a server that is not on this machine, and an API at the server's root, before it loads the planner", async () => {
    await expect(warmTheServer({ projects: [{ use: { baseURL: "https://planner.example.test" } }] })).rejects.toThrow(/is not one\. No case has run\./u);
    await expect(warmTheServer({ projects: [{ use: {} }] })).rejects.toThrow(/has no base URL to load/u);

    const atTheRoot = await pair("the site's root");
    await expect(warmTheServer({ projects: [{ use: { baseURL: atTheRoot.site.origin } }] })).rejects.toThrow(/served from the root of the development server/u);
    await alreadyOnItsWay();
    expect(atTheRoot.site.seen).not.toContain("GET /plan/warm-up");
    expect(atTheRoot.site.seen.filter(notAReading)).toEqual([]);
    expect(atTheRoot.api.seen).toEqual([]);
    await atTheRoot.close();
  });
});
