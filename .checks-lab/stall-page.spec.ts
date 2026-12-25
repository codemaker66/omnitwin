import { expect, test } from "@playwright/test";
import { frameFaults, recordFramesInPage, summarizeFrames, type FrameBudget } from "../src/test/frame-sample.js";
import { readFailedPage, recordLoads } from "./support/failed-page.js";

// The daily check's own recorder in a real browser, on pages that stall on purpose.
const BUDGET: FrameBudget = { targetMs: 16.7, p95Ms: 18.5, sustained: 1, longestMs: 200 };
const page300 = (block: number): string => `<!doctype html><body style="height:3000px"><script>
  addEventListener("wheel", () => { const end = performance.now() + ${String(block)}; while (performance.now() < end); }, { passive: true });
</script>`;

for (const [name, block, passes] of [["a page that answers the wheel at once", 0, true], ["a page whose wheel handler holds it for 300 ms", 300, false]] as const) {
  test(name, async ({ page }) => {
    await page.setContent(page300(block));
    await page.waitForTimeout(500);
    const recorder = await page.evaluateHandle(recordFramesInPage);
    await page.mouse.move(200, 200);
    await page.mouse.wheel(0, 200);
    const sample = await recorder.evaluate((recording, forMs) => recording.finish(forMs), 1200);
    const faults = frameFaults(summarizeFrames(sample, 1200, BUDGET), BUDGET);
    console.log(`${name}: ${String(sample.intervalsMs.length)} frames, longest ${Math.max(...sample.intervalsMs).toFixed(0)} ms, ${String(sample.inputs)} inputs, ${JSON.stringify(faults)}`);
    expect(sample.inputs).toBeGreaterThan(0);
    if (passes) expect(faults).toEqual([]);
    else expect(faults.some((fault) => /^one frame took/u.test(fault))).toBe(true);
  });
}

// What the daily check says of a page that did not come: one that mends itself, and one that never does.
for (const mends of [true, false]) {
  test(`a page that lost a file ${mends ? "and comes by itself" : "and stays away"}`, async ({ page }) => {
    let asked = 0;
    await page.route("http://lab.test/**", async (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/") { await route.fulfill({ contentType: "text/html", body: `<!doctype html><body><p>Opening</p><script src="/app.js?v=1" onerror="setTimeout(() => location.reload(), 1500)"></script>` }); return; }
      asked += 1;
      if (mends && asked > 1) await route.fulfill({ contentType: "text/javascript", body: "document.querySelector('p').textContent = 'The proposal'" });
      else await route.fulfill({ status: 404, body: "" });
    });
    const record = recordLoads(page);
    await page.goto("http://lab.test/");
    const failed = await readFailedPage(page, record, 6_000);
    console.log(`${mends ? "MENDS" : "STAYS AWAY"}: ${JSON.stringify(failed)}`);
    expect(failed.stood).toBe("Opening");
    expect(failed.missing[0]).toMatch(/^[0-9.]+ s: 404 http:\/\/lab\.test\/app\.js$/u);
    expect(failed.changedTo).toBe(mends ? "The proposal" : null);
    expect(failed.documents.length).toBeGreaterThan(1);
    if (mends) expect(failed.changedAfterSeconds).toBeGreaterThan(1);
  });
}
