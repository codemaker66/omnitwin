// What does the browser's own scheduler say while a finger is down on the front page? Read only.
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const { chromium } = createRequire(import.meta.url)("@playwright/test");
const browser = await chromium.launch({ channel: "chromium" });
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
  userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36" });
await context.route("**/*", (route) => (["GET", "HEAD"].includes(route.request().method()) ? route.continue() : route.abort()));
const page = await context.newPage(); const tools = await browser.newBrowserCDPSession(); const own = await context.newCDPSession(page);
await page.goto("https://venviewer.com/", { waitUntil: "load", timeout: 40_000 }); await page.locator("h1").first().waitFor(); await page.waitForTimeout(3_000);
await own.send("Emulation.setCPUThrottlingRate", { rate: 4 });
await page.evaluate(() => { window.said = {}; let t = 0; const at = (k) => () => { window.said[k] ??= Math.round(performance.now() - t); performance.mark(`probe ${k}`); };
  addEventListener("pointerdown", (event) => { t = event.timeStamp; at("heard")(); setTimeout(at("timer"), 0); }, { passive: true, capture: true, once: true }); addEventListener("pointerup", at("up"), { passive: true, capture: true, once: true }); });
await page.evaluate(() => { document.querySelector("h1").scrollIntoView({ block: "center" }); }); await page.waitForTimeout(500); const box = await page.locator("h1").first().boundingBox(); console.log(JSON.stringify(box));
const parts = []; let done; const ended = new Promise((ok) => { done = ok; });
tools.on("Tracing.dataCollected", ({ value }) => { parts.push(...value); }); tools.on("Tracing.tracingComplete", () => { done(); });
await tools.send("Tracing.start", { transferMode: "ReportEvents", traceConfig: { recordMode: "recordUntilFull", includedCategories: ["blink", "benchmark", "input", "latencyInfo", "cc", "devtools.timeline", "renderer.scheduler", "scheduler", "sequence_manager", "toplevel", "disabled-by-default-renderer.scheduler", "disabled-by-default-renderer.scheduler.debug", "disabled-by-default-sequence_manager", "disabled-by-default-cc.debug", "blink.user_timing"] } });
await page.waitForTimeout(300);
await own.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: box.x + 60, y: box.y + box.height / 2 }] }); await page.waitForTimeout(150); await own.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
await page.waitForTimeout(400); console.log(JSON.stringify(await page.evaluate(() => window.said)));
await tools.send("Tracing.end"); await ended;
writeFileSync(process.argv[2], JSON.stringify(parts)); console.log(`${String(parts.length)} events`);
await browser.close();
