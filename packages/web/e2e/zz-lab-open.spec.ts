import { writeFileSync } from "node:fs";
import { test, expect } from "@playwright/test";
import { API, CONFIG_ID, GRAND_HALL_SPACE, PLAN_CONFIG, VENUE, stubPlannerBootstrap, waitForCurtainGone } from "./support/plan-bootstrap.js";

// Lab only: where the time of opening the planner goes.
for (const round of [1, 2, 3]) {
  test(`open ${String(round)}`, async ({ page }) => {
    await stubPlannerBootstrap(page);
    await page.route(`${API}/public/configurations/${CONFIG_ID}`, (route) => { void route.fulfill({ json: { data: { ...PLAN_CONFIG, spaceId: GRAND_HALL_SPACE.id } } }); });
    await page.route(`${API}/venues/${VENUE.id}/spaces/${GRAND_HALL_SPACE.id}`, (route) => { void route.fulfill({ json: { data: GRAND_HALL_SPACE } }); });
    await page.route(`${API}/venues/${VENUE.id}`, (route) => { void route.fulfill({ json: { data: { ...VENUE, spaces: [GRAND_HALL_SPACE] } } }); });
    await page.addInitScript(() => {
      const seen: Record<string, number> = {}; let long = 0, longest = 0;
      Object.assign(window, { labSeen: seen, labLong: () => [Math.round(long), Math.round(longest)] });
      new PerformanceObserver((list) => { for (const entry of list.getEntries()) { long += entry.duration; longest = Math.max(longest, entry.duration); } }).observe({ entryTypes: ["longtask"] });
      new MutationObserver(() => {
        for (const [name, there] of [["curtain", document.querySelector('[data-testid="planner-threshold"]')], ["shell", document.querySelector('[data-testid="cockpit-shell"]')], ["canvas", document.querySelector("canvas")]] as const) {
          if (there !== null && seen[name] === undefined) seen[name] = Math.round(performance.now());
          if (there === null && seen[name] !== undefined && seen[`${name} gone`] === undefined) seen[`${name} gone`] = Math.round(performance.now());
        }
      }).observe(document, { childList: true, subtree: true });
    });
    const cdp = await page.context().newCDPSession(page);
    if (round === 3) { await cdp.send("Profiler.enable"); await cdp.send("Profiler.setSamplingInterval", { interval: 1000 }); await cdp.send("Profiler.start"); }
    const started = Date.now();
    await page.goto(`/plan/${CONFIG_ID}`);
    const loaded = Date.now() - started;
    await expect(page.getByTestId("cockpit-shell")).toBeVisible();
    await waitForCurtainGone(page);
    const open = Date.now() - started;
    const before = Date.now();
    await page.locator("canvas").click();
    const click = Date.now() - before;
    const inside = await page.evaluate(() => {
      const gl = document.createElement("canvas").getContext("webgl2");
      const info = gl?.getExtension("WEBGL_debug_renderer_info");
      const bytes = performance.getEntriesByType("resource").reduce((sum, entry) => sum + (entry instanceof PerformanceResourceTiming ? entry.decodedBodySize : 0), 0);
      const slow = performance.getEntriesByType("resource").filter((entry) => entry.duration > 400).map((entry) => `${entry.name.split("/").slice(-1)[0] ?? ""} ${String(Math.round(entry.startTime))}+${String(Math.round(entry.duration))}`);
      const measures = performance.getEntriesByType("measure").concat(performance.getEntriesByType("mark")).map((entry) => `${entry.name} ${String(Math.round(entry.startTime))}+${String(Math.round(entry.duration))}`);
      const lab = window as unknown as { labSeen: Record<string, number>; labLong: () => number[] };
      return { renderer: info === null || info === undefined ? "?" : String(gl?.getParameter(info.UNMASKED_RENDERER_WEBGL)), seen: lab.labSeen, long: lab.labLong(), megabytes: Math.round(bytes / 1e6), files: performance.getEntriesByType("resource").length, slow: slow.slice(0, 25), measures: measures.slice(0, 40) };
    });
    console.log(`\nLABOPEN ${JSON.stringify({ round, loaded, open, click, ...inside })}`);
    if (round === 3) {
      const { profile } = await cdp.send("Profiler.stop");
      writeFileSync(`/tmp/open-${process.env["LAB_NAME"] ?? "x"}.cpuprofile`, JSON.stringify(profile));
      const self = new Map<string, number>(); const deltas = profile.timeDeltas ?? []; const nodes = new Map(profile.nodes.map((node) => [node.id, node]));
      (profile.samples ?? []).forEach((id, index) => { const at = nodes.get(id)?.callFrame; if (at !== undefined) { const name = `${at.functionName || "(anonymous)"} ${at.url.split("/").slice(-1)[0] ?? ""}:${String(at.lineNumber)}`; self.set(name, (self.get(name) ?? 0) + (deltas[index] ?? 0) / 1000); } });
      for (const [name, ms] of [...self].sort((a, b) => b[1] - a[1]).slice(0, 22)) console.log(`LABOPEN   ${ms.toFixed(0)} ms ${name}`);
    }
  });
}
