// What does the browser's own scheduler say while a finger is down? The live front page, read only, and a page of two lines beside it.
import { createRequire } from "node:module";
import { createServer } from "node:http";
const { chromium } = createRequire(import.meta.url)("@playwright/test");
const small = createServer((_req, res) => { res.setHeader("content-type", "text/html"); res.end('<!doctype html><meta name="viewport" content="width=device-width"><h1>one</h1>'); });
await new Promise((ok) => { small.listen(0, "127.0.0.1", ok); });
const browser = await chromium.launch({ channel: "chromium" });
for (const [name, address] of [["small", `http://127.0.0.1:${small.address().port}/`], ["front", "https://venviewer.com/"]]) {
  const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true,
    userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36" });
  await context.route("**/*", (route) => (["GET", "HEAD"].includes(route.request().method()) ? route.continue() : route.abort()));
  const page = await context.newPage(); const own = await context.newCDPSession(page);
  await page.goto(address, { waitUntil: "load", timeout: 40_000 }); await page.locator("h1").first().waitFor(); await page.waitForTimeout(2_500);
  await page.evaluate(() => { document.querySelector("h1").scrollIntoView({ block: "center" }); window.said = {}; let t = 0; const at = (k) => () => { window.said[k] ??= Math.round(performance.now() - t); performance.mark(`probe ${k}`); };
    addEventListener("pointerdown", (event) => { t = event.timeStamp; at("heard")(); setTimeout(at("timer"), 0); }, { passive: true, capture: true, once: true }); addEventListener("pointerup", at("up"), { passive: true, capture: true, once: true }); });
  await page.waitForTimeout(500); const box = await page.locator("h1").first().boundingBox();
  await browser.startTracing(page, { path: `${process.argv[2]}/${name}.json`, categories: ["blink.user_timing", "input", "disabled-by-default-renderer.scheduler", "disabled-by-default-renderer.scheduler.debug", "renderer.scheduler", "devtools.timeline"] });
  await own.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: Math.round(box.x + 60), y: Math.round(box.y + box.height / 2) }] }); await page.waitForTimeout(150); await own.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  await page.waitForTimeout(400); console.log(name, JSON.stringify(await page.evaluate(() => window.said)));
  await browser.stopTracing(); await context.close();
}
await browser.close(); small.close();
