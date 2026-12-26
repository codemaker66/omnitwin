// The same question as held.mjs on a page that listens to touches as React's root does (passive), and with a click that keeps the processor busy, as
// the router's does: when does the answer of import() for code that is here come, and does it come before the click?
import { createServer } from "node:http";
import { createRequire } from "node:module";
const { chromium } = createRequire(process.argv[2] ?? import.meta.url)("@playwright/test");
const page0 = (touch) => `<!doctype html><meta name="viewport" content="width=device-width"><a id="go" href="/x" style="position:fixed;inset:20px">press</a><script type="module">
import("/next.js"); window.said = {}; let t = 0; const at = (k) => () => { window.said[k] ??= Math.round((performance.now() - t) * 10) / 10; };
${touch === "none" ? "" : `for (const kind of ["touchstart", "touchmove", "touchend"]) document.addEventListener(kind, () => {}, { passive: ${touch === "passive"} });`}
document.addEventListener("pointerdown", (event) => { t = event.timeStamp; at("landing heard")(); 
  Promise.resolve().then(at("a promise")); import("/next.js").then(at("import() of code already here")); setTimeout(at("a timer of 0 ms"), 0); const c = new MessageChannel(); c.port1.onmessage = at("a message"); c.port2.postMessage(0);
  requestAnimationFrame(at("the next frame")); fetch("/small").then(at("the answer to a question")); }, { passive: true });
document.addEventListener("click", (event) => { event.preventDefault(); at("the click")(); const until = performance.now() + 60; while (performance.now() < until); at("the click is dealt with")(); });
</script>`;
const server = createServer((req, res) => { res.setHeader("cache-control", req.url === "/next.js" ? "max-age=600" : "no-store");
  if (req.url === "/next.js") { res.setHeader("content-type", "text/javascript"); res.end("export const next = 1;"); } else if (req.url === "/small") res.end("ok"); else { res.setHeader("content-type", "text/html"); res.end(page0(req.url.slice(1))); } });
await new Promise((ok) => { server.listen(0, "127.0.0.1", ok); }); const site = `http://127.0.0.1:${server.address().port}/`;
const browser = await chromium.launch({ channel: "chromium" }); console.log(`Chromium ${browser.version()}`);
for (const touch of ["none", "passive", "blocking"]) for (const held of [60, 150]) {
  const all = [];
  for (let n = 0; n < 5; n += 1) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true }); const page = await context.newPage(); const tools = await context.newCDPSession(page);
    await page.goto(site + touch); await page.waitForTimeout(250); await tools.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    await tools.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: 100, y: 100 }] }); await page.waitForTimeout(held); await tools.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await page.waitForTimeout(500); all.push(await page.evaluate(() => window.said)); await context.close();
  }
  const middle = (k) => all.map((s) => s[k]).filter((x) => x !== undefined).sort((a, b) => a - b)[2];
  console.log(`listens to touches: ${touch}, finger down ${held} ms: ${Object.keys(all[0]).sort((a, b) => middle(a) - middle(b)).map((k) => `${k} ${middle(k)}`).join("; ")} ms`);
}
await browser.close(); server.close();
