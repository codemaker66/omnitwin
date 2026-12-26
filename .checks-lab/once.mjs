// T-1080: is every file of the planner fetched once on a phone, whatever somebody does meanwhile, and does none of them begin beside a page
// that was pressed for? Counted at the server, so that a file which the browser takes from its own store does not count.
//   node once.mjs <built site> <folder for once.json> <chromium|webkit> [slow]
import http2 from "node:http2";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
import { join, resolve } from "node:path";

// Every request that reaches the servers which server.mjs makes.
const hits = [];
const make = http2.createSecureServer;
http2.createSecureServer = (...options) => {
  const server = make(...options);
  server.on("stream", (_stream, headers) => { hits.push({ at: Date.now(), path: new URL(headers[":path"], "https://x.localhost").pathname, method: headers[":method"] }); });
  return server;
};
const web = resolve(".");
const playwright = createRequire(join(web, "package.json"))("@playwright/test");
const load = (file) => import(pathToFileURL(join(web, "scripts/page-moves", file)).href);
const { startServer, SITE } = await load("server.mjs");
const { MOVES } = await load("moves.mjs");
const [distArg, outArg, engine = "chromium", line = "good"] = process.argv.slice(2);
const dist = resolve(distArg), sleep = (ms) => new Promise((ok) => { setTimeout(ok, ms); });
const lists = /var modules = (\[[^\]]*\]), styles = (\[[^\]]*\]);\s+var relList/u.exec(readFileSync(join(dist, "index.html"), "utf8"));
if (lists === null) throw new Error("the page has no list of the planner's files");
const planner = new Set([...JSON.parse(lists[1]), ...JSON.parse(lists[2])]);
const server = await startServer({ dist, publicDir: join(web, "public") });
const [rtt, mbps] = line === "slow" ? [150, 1.6] : [60, 9];
server.setNet({ rtt, apiMs: 60, plantMs: 0, refuse: null });
const chromium = engine === "chromium";
const browser = await playwright[engine].launch(chromium ? {
  channel: "chromium",
  args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", `--ignore-certificate-errors-spki-list=${server.spki}`],
} : {});
const phone = chromium
  ? { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/147.0.0.0 Mobile Safari/537.36" }
  : { ...playwright.devices["iPhone 15"], ignoreHTTPSErrors: true };

const asked = () => hits.filter(({ path, method }) => method === "GET" && planner.has(path));
async function until(what, ms) { const end = Date.now() + ms; while (!what()) { if (Date.now() > end) return false; await sleep(20); } return true; }
/** The page that a move opens stands there to be used, its photograph too. */
async function there(page, { path, heading, main }) {
  await page.waitForFunction(([address, title, body]) => {
    const seen = ({ sel, text, loaded }) => [...document.querySelectorAll(sel)].some((el) => (text === undefined || el.textContent.includes(text))
      && el.getBoundingClientRect().height > 0 && (loaded !== true || (el.complete && el.naturalWidth > 0)));
    return (address === undefined || new RegExp(address, "u").test(location.pathname + location.search)) && seen(title) && seen(body);
  }, [path, heading, main], { polling: 50, timeout: 40_000 });
}
const press = (page, name) => page.locator(MOVES[name].press.sel).first().tap();

const results = {};
async function visit(name, act, { all }) {
  hits.length = 0;
  const context = await browser.newContext({ ...phone, reducedMotion: "no-preference" });
  const page = await context.newPage(); const threw = [];
  page.on("pageerror", (error) => { threw.push(String(error).slice(0, 160)); });
  const got = { threw }; results[name] = got;
  try {
    if (chromium) {
      const devtools = await context.newCDPSession(page);
      await devtools.send("Network.enable");
      await devtools.send("Network.emulateNetworkConditions", { offline: false, latency: 0, downloadThroughput: mbps * 125_000, uploadThroughput: mbps * 62_500 });
      await devtools.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    }
    await page.goto(`${SITE}/`, { waitUntil: "commit", timeout: 40_000 });
    await there(page, { ...MOVES["home>about"].ready });
    const beside = await act(page);
    if (all) await until(() => new Set(asked().map(({ path }) => path)).size === planner.size, 60_000);
    await sleep(4_000);
    if (beside !== undefined) got.beside = asked().filter(({ at }) => at > beside[0] && at < beside[1]).map(({ path }) => path);
  } catch (error) { got.wrong = String(error).split("\n")[0].slice(0, 220); }
  const times = new Map([...planner].map((path) => [path, 0])); for (const { path } of asked()) times.set(path, times.get(path) + 1);
  got.never = [...times].filter(([, n]) => n === 0).map(([path]) => path); got.more = [...times].filter(([, n]) => n > 1).map(([path, n]) => `${path} x${String(n)}`);
  got.once = planner.size - got.never.length - got.more.length;
  got.bad = got.wrong !== undefined || threw.length > 0 || got.more.length > 0 || (all && got.never.length > 0) || (got.beside ?? []).length > 0;
  console.log(`${engine}, ${line} line | ${name}: of the planner's ${String(planner.size)} files ${String(got.once)} once, ${String(got.never.length)} never, ${String(got.more.length)} more than once${got.beside === undefined ? "" : `; begun between the press and the page: ${String(got.beside.length)}`}${got.bad ? `  <-- ${JSON.stringify({ wrong: got.wrong, threw, more: got.more.slice(0, 4), never: got.never.slice(0, 4), beside: got.beside?.slice(0, 6) })}` : ""}`);
  await context.close();
}
const midway = async (page) => { if (!await until(() => asked().length >= 6, 30_000)) throw new Error("the planner's files never began"); };
/** From a little after the press (what is under way arrives) until the page stands there. */
const pressAbout = async (page) => { await press(page, "home>about"); const from = Date.now() + 30; await there(page, MOVES["home>about"].dest); return [from, Date.now()]; };
await visit("left alone", async () => undefined, { all: true });
await visit("About pressed midway", async (page) => { await midway(page); return pressAbout(page); }, { all: true });
await visit("About pressed at once", async (page) => pressAbout(page), { all: false });
await visit("the planner opened midway", async (page) => { await midway(page); await press(page, "home>plan"); await page.waitForURL(/\/plan/u, { timeout: 40_000 }); }, { all: true });
mkdirSync(resolve(outArg), { recursive: true });
writeFileSync(join(resolve(outArg), `once-${engine}-${line}.json`), JSON.stringify(results, null, 1));
await browser.close(); await server.stop().catch(() => undefined);
process.exit(Object.values(results).some(({ bad }) => bad) ? 1 : 0);
