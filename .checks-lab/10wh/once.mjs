// How often the building's model comes down the line: in three kinds of browser, each in a window that keeps nothing afterwards, on 25 Mbit/s. The host counts, not the page.
// node once.mjs --as=<variant> --site=<port of the site> --kind=<chromium|firefox|webkit> --go=<n>
// First: the tour is opened and left alone until the model stands in the walk; then Dollhouse; then they leave the tour for another page of the site and come back without loading the page anew, look for six seconds, and press Dollhouse again. Second, in a new window: Dollhouse is pressed 0.8 s after the model was asked for.
import { createRequire } from "node:module"; import { spawn } from "node:child_process"; import fs from "node:fs"; import http from "node:http"; import net from "node:net";
const o = Object.fromEntries(process.argv.slice(2).map((a) => { const [k, ...v] = a.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const LAB = process.env.TENX_HOME, TREE = process.env.TENX_TREE; const kinds = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test"); const rest = (ms) => new Promise((r) => setTimeout(r, ms));
const A = 9700, B = 9701, P = 9702; const line = spawn("node", [`${LAB}/narrow.mjs`, "25", "40", `${A}=127.0.0.1:${o.site}`, `${B}=127.0.0.1:5900`], { stdio: ["ignore", "pipe", "inherit"] }); await new Promise((r) => line.stdout.once("data", r));
// The browser's only way out: the two addresses of the tour, each to its own machine here. Everything else is refused.
const to = { "venviewer.com:443": A, "twin.venviewer.com:443": B };
const gate = http.createServer((_q, r) => { r.writeHead(403); r.end(); }).on("connect", (q, socket, head) => { socket.on("error", () => undefined); const port = to[q.url]; if (port === undefined) { socket.end("HTTP/1.1 403 Forbidden\r\n\r\n"); return; }
  const out = net.connect(port, "127.0.0.1", () => { socket.write("HTTP/1.1 200 OK\r\n\r\n"); if (head.length) out.write(head); out.pipe(socket); socket.pipe(out); }); out.on("error", () => socket.destroy()); socket.on("close", () => out.destroy()); }).listen(P, "127.0.0.1");
const model = async () => (await (await fetch("http://127.0.0.1:5901/sent")).json()).filter((f) => f.name.endsWith("dollhouse.glb")).map((f) => `${f.kb} kB${f.whole ? "" : " (stopped)"}, "${f.priority}"`);
const row = { as: o.as, kind: o.kind, go: Number(o.go) }; const mistakes = []; let browser;
try {
  browser = await kinds[o.kind].launch({ headless: true, proxy: { server: `http://127.0.0.1:${P}` }, ...(o.kind === "firefox" ? { firefoxUserPrefs: { "webgl.force-enabled": true, "webgl.disable-fail-if-major-performance-caveat": true } } : {}), ...(o.kind === "chromium" ? { channel: "chromium", args: ["--disable-quic", "--enable-unsafe-swiftshader"] } : {}) });
  row.version = browser.version();
  const open = async () => { const context = await browser.newContext({ ignoreHTTPSErrors: true, serviceWorkers: "block", locale: "en-GB", viewport: { width: 1280, height: 720 } }); await context.addInitScript(() => { window.__tiers = []; });
    const page = await context.newPage(); page.on("pageerror", (e) => mistakes.push(String(e.message).slice(0, 160))); page.on("console", (m) => { if (m.type() === "error") mistakes.push(m.text().slice(0, 160)); });
    await page.goto("https://venviewer.com/tour", { waitUntil: "commit", timeout: 60_000 }); await until(page, () => window.__tiers.some((t) => t[1] === "base")); return page; };
  const until = (page, test, arg, ms = 60_000) => page.waitForFunction(test, arg, { polling: 50, timeout: ms }).then((h) => h.jsonValue());
  const dollhouse = async (page) => { const at = await page.evaluate(() => performance.now()); await page.getByRole("radio", { name: "Dollhouse" }).click(); return Math.round(await until(page, () => window.__dollhouse ?? null) - at); };
  await model();
  const first = await open(); row.finePointer = await first.evaluate(() => matchMedia("(pointer: fine)").matches); row.inTheWalk = Math.round(await until(first, () => window.__model ?? null)); await rest(3500); row.pressedLater = await dollhouse(first); await rest(1500); await first.screenshot({ path: `${LAB}/results/once/${o.kind}-${o.as}-${o.go}.png` });
  const goTo = (path) => first.evaluate((to) => { history.pushState(null, "", to); dispatchEvent(new PopStateEvent("popstate", { state: null })); }, path);
  row.beforeLeaving = await model(); await goTo("/privacy"); await until(first, () => document.querySelector("canvas") === null); await first.evaluate(() => { window.__tiers = []; window.__model = null; window.__dollhouse = null; }); await rest(1000); await goTo("/tour"); await until(first, () => window.__tiers.some((t) => t[1] === "base")); await rest(6000); row.backInTheWalk = await first.evaluate(() => window.__model !== null); row.pressedAfterComingBack = await dollhouse(first); await rest(1000); await rest(300); row.back = await model(); await first.context().close(); await rest(300); row.first = await model();
  const page = await open(); const asked = page.waitForRequest((q) => q.url().endsWith("dollhouse.glb"), { timeout: 60_000 }); await asked; await rest(800); row.pressedUnderWay = await dollhouse(page); await rest(1500); await page.context().close(); await rest(300); row.second = await model();
} catch (e) { row.failed = String(e.message).split("\n")[0].slice(0, 200); }
row.mistakes = [...new Set(mistakes)].slice(0, 6); console.log(JSON.stringify(row)); fs.writeFileSync(`${LAB}/results/once/${o.kind}-${o.as}-${o.go}.json`, JSON.stringify(row)); await browser?.close(); gate.close(); line.kill(); process.exit(0);
