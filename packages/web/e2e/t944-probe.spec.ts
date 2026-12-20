import { test } from "@playwright/test";

// A measurement on a throwaway branch, never to be merged (T-944). The same page and the same two waits as
// performance.spec.ts's "page loads within 10 seconds", with each load's own timeline: navigations, every request
// and its answer, console messages, long tasks, when the first canvas appeared, and what the page said meanwhile.
// It always passes.
const API = "http://localhost:3001";
const CONFIG_ID = "e2e-config-001";

declare global {
  interface Window { __t944?: string[] }
}

test("where the page-load case's time goes, load by load", async ({ page }, testInfo) => {
  test.setTimeout(90_000);
  const said: string[] = [];
  const at = (start: number): string => String(Date.now() - start).padStart(6);
  await page.addInitScript(() => {
    if (window.top !== window) return;
    const marks: string[] = [];
    window.__t944 = marks;
    const t = (): string => String(Math.round(performance.now()));
    new MutationObserver((records) => {
      for (const record of records) for (const node of record.addedNodes) {
        if (node instanceof HTMLCanvasElement) marks.push(`${t()} canvas added (${String(document.querySelectorAll("canvas").length)} in all)`);
      }
    }).observe(document, { subtree: true, childList: true });
    try {
      new PerformanceObserver((list) => { for (const e of list.getEntries()) if (e.duration >= 200) marks.push(`${String(Math.round(e.startTime))} long task ${String(Math.round(e.duration))} ms`); }).observe({ type: "longtask", buffered: true });
    } catch { marks.push("no longtask observer"); }
    let last = "";
    window.setInterval(() => {
      const text = (document.body?.innerText ?? "").replace(/\s+/gu, " ").trim().slice(0, 110);
      if (text !== last) { last = text; marks.push(`${t()} says: ${text}`); }
    }, 200);
    void document.fonts.ready.then(() => { marks.push(`${t()} fonts ready`); });
  });
  await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => {
    void route.fulfill({ json: { data: { id: CONFIG_ID, spaceId: "e2e-space-001", venueId: "e2e-venue-001", userId: null, name: "Test Layout", isPublicPreview: true, revision: 1, objects: [] } } });
  });
  const start = Date.now();
  page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) said.push(`${at(start)} navigated ${frame.url().replace(/^https?:\/\/[^/]+/u, "")}`); });
  page.on("console", (message) => { if (message.type() !== "debug") said.push(`${at(start)} console.${message.type()} ${message.text().slice(0, 140)}`); });
  page.on("request", (request) => {
    const url = request.url();
    if (url.startsWith(API) || !/\.(?:m?js|ts|tsx|css|svg|png|woff2?)(?:\?|$)/u.test(url)) said.push(`${at(start)} asked ${request.method()} ${url.replace(/^https?:\/\/[^/]+/u, (o) => (o.includes("3001") ? "API" : "")).slice(0, 100)}`);
  });
  page.on("requestfailed", (request) => { said.push(`${at(start)} FAILED ${request.url().replace(/^https?:\/\/[^/]+/u, "").slice(0, 90)} ${request.failure()?.errorText ?? ""}`); });
  page.on("response", (response) => {
    const url = response.url();
    if (url.startsWith(API) || !/\.(?:m?js|ts|tsx|css|svg|png|woff2?)(?:\?|$)/u.test(url)) said.push(`${at(start)} answered ${String(response.status())} ${url.replace(/^https?:\/\/[^/]+/u, "").slice(0, 90)}`);
  });
  await page.goto(`/plan/${CONFIG_ID}`);
  const gotoReturned = Date.now() - start;
  await page.waitForSelector("canvas", { timeout: 60_000 });
  const elapsed = Date.now() - start;
  const marks = await page.evaluate(() => window.__t944 ?? []);
  const resources = await page.evaluate(() => {
    const list = performance.getEntriesByType("resource") as PerformanceResourceTiming[];
    const slow = [...list].sort((a, b) => b.duration - a.duration).slice(0, 3).map((e) => `${e.name.replace(location.origin, "").slice(-50)} ${String(Math.round(e.duration))}ms@${String(Math.round(e.startTime))}`);
    return `${String(list.length)} requests, slowest: ${slow.join(", ")}`;
  });
  const mode = process.env["E2E_WEB_SERVER"] ?? "dev";
  const slow = elapsed > 4_000;
  // eslint-disable-next-line no-console -- the measurement's output
  console.log(`T944 mode=${mode} repeat=${String(testInfo.repeatEachIndex)} ${slow ? "SLOW" : "quick"} elapsed=${String(elapsed)} gotoReturned=${String(gotoReturned)} | ${resources}`);
  if (slow || testInfo.repeatEachIndex < 2) {
    // eslint-disable-next-line no-console -- the measurement's output
    console.log(`T944-PAGE ${marks.join(" || ").slice(0, 4000)}`);
    // eslint-disable-next-line no-console -- the measurement's output
    console.log(`T944-WIRE ${said.join(" || ").slice(0, 5000)}`);
  }
});
