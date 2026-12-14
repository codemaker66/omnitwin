import http from "node:http";
import type { AddressInfo } from "node:net";
import { chromium, expect, test } from "@playwright/test";
import warmTheServer from "./support/t876-warm-up.js";

// T-876 probe, never to be merged: does the warm-up's browser let anything reach an API? Two small servers stand in:
// "site" for the development server and "api" for the API. The site's planner page reads the API, writes to it on
// open, opens a socket to it, writes through the site, and writes again as the page is left. A plain browser shows
// that the page really sends all of that; the warm-up must let none of it arrive.

interface Stand { readonly origin: string; readonly seen: string[]; close(): Promise<void> }

async function stand(answer: (path: string, origin: () => string) => { type: string; body: string } | null): Promise<Stand> {
  const seen: string[] = [];
  let origin = "";
  const server = http.createServer((request, response) => {
    const path = (request.url ?? "").split("?")[0] ?? "";
    seen.push(`${request.method ?? "?"} ${path}`);
    const found = answer(path, () => origin);
    response.setHeader("access-control-allow-origin", "*");
    response.setHeader("access-control-allow-headers", "*");
    if (found === null) { response.statusCode = 204; response.end(); return; }
    response.setHeader("content-type", found.type);
    response.end(found.body);
  });
  server.on("upgrade", (request, socket) => { seen.push(`SOCKET ${request.url ?? ""}`); socket.destroy(); });
  await new Promise<void>((resolve) => { server.listen(0, "127.0.0.1", resolve); });
  origin = `http://127.0.0.1:${String((server.address() as AddressInfo).port)}`;
  return { origin, seen, close: () => new Promise<void>((resolve) => { server.closeAllConnections(); server.close(() => { resolve(); }); }) };
}

function plannerPage(apiBase: string, apiSocket: string): string {
  return `<!doctype html><title>stand-in planner</title><script type="module">
    const api = ${JSON.stringify(apiBase)};
    fetch(api + "/configurations/warm-up").catch(() => {});
    fetch(api + "/configurations", { method: "POST", body: "{}" }).catch(() => {});
    fetch("/own-file.json").catch(() => {});
    fetch("/write-through-the-site", { method: "POST", body: "x" }).catch(() => {});
    try { new WebSocket(${JSON.stringify(apiSocket)}); } catch {}
    const leave = () => {
      fetch(api + "/leave", { method: "POST", keepalive: true, body: "bye" }).catch(() => {});
      navigator.sendBeacon(api + "/beacon", "bye");
    };
    addEventListener("pagehide", leave);
    document.addEventListener("visibilitychange", () => { if (document.visibilityState === "hidden") leave(); });
  </script>`;
}

async function pair(apiThroughTheSite: boolean): Promise<{ site: Stand; api: Stand }> {
  const api = await stand(() => null);
  const site = await stand((path, origin) => {
    const apiBase = apiThroughTheSite ? `${origin()}/api` : api.origin;
    if (path === "/src/config/env.ts") return { type: "text/javascript", body: `export const API_URL = ${JSON.stringify(apiBase)};` };
    if (path === "/plan/warm-up") return { type: "text/html", body: plannerPage(apiBase, `${api.origin.replace("http", "ws")}/socket`) };
    if (path === "/own-file.json") return { type: "application/json", body: "{}" };
    return null;
  });
  return { site, api };
}

const settle = (): Promise<void> => new Promise((resolve) => { setTimeout(resolve, 1500); });

test.describe("T-876 probe warm-up refuses", () => {
  test("control: a plain browser lets the stand-in planner reach the API, on open and as it is left", async () => {
    const { site, api } = await pair(false);
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(`${site.origin}/plan/warm-up`);
    await page.waitForLoadState("networkidle");
    await page.goto("about:blank");
    await browser.close();
    await settle();
    console.log(`T876REFUSE control api saw: ${JSON.stringify(api.seen)}`);
    console.log(`T876REFUSE control site saw: ${JSON.stringify(site.seen)}`);
    expect(api.seen).toContain("GET /configurations/warm-up");
    expect(api.seen).toContain("POST /configurations");
    expect(api.seen.some((line) => line.startsWith("SOCKET"))).toBe(true);
    expect(api.seen.some((line) => line === "POST /leave" || line === "POST /beacon")).toBe(true);
    expect(site.seen).toContain("POST /write-through-the-site");
    await site.close(); await api.close();
  });

  test("control: a plain browser closed without leaving the page", async () => {
    const { site, api } = await pair(false);
    const browser = await chromium.launch();
    const page = await browser.newPage();
    await page.goto(`${site.origin}/plan/warm-up`);
    await page.waitForLoadState("networkidle");
    await browser.close();
    await settle();
    console.log(`T876REFUSE control-close api saw: ${JSON.stringify(api.seen)}`);
    await site.close(); await api.close();
  });

  test("the warm-up lets nothing reach an API on another origin, and nothing be written through the site", async () => {
    const { site, api } = await pair(false);
    await warmTheServer({ projects: [{ use: { baseURL: site.origin } }] });
    await settle();
    console.log(`T876REFUSE warm api saw: ${JSON.stringify(api.seen)}`);
    console.log(`T876REFUSE warm site saw: ${JSON.stringify(site.seen)}`);
    expect(api.seen).toEqual([]);
    expect(site.seen).toContain("GET /plan/warm-up");
    expect(site.seen).toContain("GET /own-file.json");
    expect(site.seen.filter((line) => !line.startsWith("GET ") && !line.startsWith("HEAD "))).toEqual([]);
    await site.close(); await api.close();
  });

  test("the warm-up lets nothing reach an API served through the site itself", async () => {
    const { site, api } = await pair(true);
    await warmTheServer({ projects: [{ use: { baseURL: site.origin } }] });
    await settle();
    console.log(`T876REFUSE through-site api saw: ${JSON.stringify(api.seen)}`);
    console.log(`T876REFUSE through-site site saw: ${JSON.stringify(site.seen)}`);
    expect(api.seen).toEqual([]);
    expect(site.seen.filter((line) => line.includes("/api"))).toEqual([]);
    expect(site.seen.filter((line) => !line.startsWith("GET ") && !line.startsWith("HEAD "))).toEqual([]);
    expect(site.seen).toContain("GET /own-file.json");
    await site.close(); await api.close();
  });

  test("the warm-up refuses a base URL that is not on this machine, and an API at the site's root", async () => {
    await expect(warmTheServer({ projects: [{ use: { baseURL: "https://planner.example.test" } }] })).rejects.toThrow(/not one\. No case has run/u);
    await expect(warmTheServer({ projects: [{ use: {} }] })).rejects.toThrow(/no base URL/u);
    const api = await stand(() => null);
    const site = await stand((path, origin) => {
      if (path === "/src/config/env.ts") return { type: "text/javascript", body: `export const API_URL = ${JSON.stringify(origin())};` };
      if (path === "/plan/warm-up") return { type: "text/html", body: plannerPage(origin(), `${api.origin.replace("http", "ws")}/socket`) };
      return null;
    });
    await expect(warmTheServer({ projects: [{ use: { baseURL: site.origin } }] })).rejects.toThrow(/served from the root of the development server/u);
    await settle();
    console.log(`T876REFUSE root site saw: ${JSON.stringify(site.seen)}`);
    expect(site.seen).not.toContain("GET /plan/warm-up");
    expect(api.seen).toEqual([]);
    await site.close(); await api.close();
  });
});
