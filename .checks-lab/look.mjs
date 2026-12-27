// node look.mjs <build> <folder for the pictures> : the page that leads on to a plan, as a phone and a desk show it.
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join, normalize, resolve } from "node:path";
const [build, out] = process.argv.slice(2, 4).map((one) => resolve(one)); const only = process.argv[4] === "addresses"; mkdirSync(out, { recursive: true });
const { chromium } = createRequire(resolve("packages/web/package.json"))("@playwright/test");
const KINDS = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".json": "application/json", ".woff2": "font/woff2", ".png": "image/png", ".webp": "image/webp", ".jpg": "image/jpeg", ".ico": "image/x-icon" };
const server = createServer((request, response) => {
  const path = normalize(decodeURIComponent(new URL(request.url, "http://x").pathname)); const file = join(build, path);
  if (file.startsWith(build) && existsSync(file) && statSync(file).isFile()) { response.writeHead(200, { "content-type": KINDS[extname(file)] ?? "application/octet-stream" }); createReadStream(file).pipe(response); return; }
  if (extname(path) !== "") { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { "content-type": "text/html" }); createReadStream(join(build, "index.html")).pipe(response);
});
await new Promise((ready) => { server.listen(0, "127.0.0.1", ready); }); const { port } = server.address();
const base = `http://127.0.0.1:${port}`, plan = "/studio/index.html?plan=b0000000-0000-4000-8000-000000000001";
const user = { id: "00000000-0000-4000-8000-00000000000a", email: "guest@example.test", role: "client", platformRole: "none", venueId: null, name: "Test Guest" };
// Nothing in here waits without an end: the browser never answers a key press on a page that is being left.
const within = (promise, ms, what) => { let t; return Promise.race([promise, new Promise((_, no) => { t = setTimeout(() => { no(new Error(`no answer in ${ms} ms: ${what}`)); }, ms); })]).finally(() => { clearTimeout(t); }); };
setTimeout(() => { console.log("STOPPED: twelve minutes are over"); process.exit(1); }, 12 * 60_000).unref();
let bad = 0; const check = (what, right, more = "") => { if (!right) bad += 1; console.log(`${right ? "ok  " : "BAD "} ${what} ${more}`); };
const browser = await chromium.launch();
try {
  for (const [size, width, height] of only ? [] : [["phone", 390, 844], ["desk", 1440, 900]]) for (const route of ["login", "register"]) {
    const context = await browser.newContext({ viewport: { width, height } });
    await context.addInitScript((seed) => { Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true }); Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: seed }); }, user);
    const page = await context.newPage(); const asked = []; let how = "nothing";
    page.on("pageerror", (e) => console.log("page error", String(e).slice(0, 200)));
    await page.route("**/studio/**", async (r) => { asked.push(r.request().url().replace(base, "")); if (how === "held") return; if (how === "nothing") return r.fulfill({ status: 204 }); return r.fulfill({ contentType: "text/html", body: "<title>The planner</title><h1>The planner</h1>" }); });
    await page.goto(`${base}/${route}?returnTo=${encodeURIComponent(plan)}`, { waitUntil: "commit", timeout: 30_000 });
    // The load comes to nothing, and the page stays: while a load is held back, the browser answers no question about the page at all.
    const cdp = await context.newCDPSession(page);
    const on = async (expression) => { const { result, exceptionDetails } = await within(cdp.send("Runtime.evaluate", { expression, returnByValue: true }), 15_000, expression.slice(0, 60)); if (exceptionDetails) throw new Error(exceptionDetails.text); return result.value; };
    const until = async (what, expression, most) => { const end = Date.now() + most; for (;;) { if (await on(expression).catch(() => false)) return; if (Date.now() > end) throw new Error(`never: ${what}; the page says ${await on("document.body.innerText").catch(String)}`); await new Promise((r) => setTimeout(r, 150)); } };
    const picture = async (name) => { console.log(`     picture ${name}`); const { data } = await within(cdp.send("Page.captureScreenshot", { format: "png" }), 30_000, `the picture ${name}`); writeFileSync(`${out}/${name}.png`, Buffer.from(data, "base64")); };
    const press = async (key, code, text) => { for (const type of ["keyDown", "keyUp"]) await within(cdp.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code, ...(type === "keyDown" && text ? { text } : {}) }), 3000, key).catch((e) => { console.log(`     ${String(e)}`); }); };
    const says = (text) => `document.body.innerText.includes(${JSON.stringify(text)})`, link = `[...document.querySelectorAll("a")].find((a) => a.textContent.trim() === "Open the planner")`;
    await until("Opening the planner…", says("Opening the planner…"), 30_000); const began = Date.now();
    await new Promise((r) => setTimeout(r, 700)); await picture(`${route}-${size}-opening`);
    check(`${route} ${size}: goes to the plan it came from`, asked.length === 1 && asked[0] === plan, JSON.stringify(asked));
    check(`${route} ${size}: no form and no "Loading secure sign-in" beside it`, !(await on(`/secure sign|secure account|Loading/iu.test(document.body.innerText)`)), JSON.stringify(await on("document.body.innerText")));
    check(`${route} ${size}: not wider than the screen`, await on("document.documentElement.scrollWidth <= window.innerWidth"));
    const box = await on(`(() => { const a = ${link}; if (!a) return null; const b = a.getBoundingClientRect(); return { x: b.x, y: b.y, width: b.width, height: b.height }; })()`);
    check(`${route} ${size}: the link can be seen and hit`, box !== null && box.height >= 44 && box.y + box.height <= height, JSON.stringify(box));
    check(`${route} ${size}: it is told to a screen reader`, await on(`document.querySelector('[role=status],[aria-live]')?.textContent.includes("Opening the planner") === true`), await on(`document.querySelector('[role=status],[aria-live]')?.outerHTML.slice(0, 200) ?? "none"`));
    if (route === "login") { await until("This is taking longer than usual.", says("This is taking longer than usual."), 60_000); check(`${route} ${size}: says when it takes long`, true, `after ${Math.round((Date.now() - began) / 1000)} s`); await picture(`${route}-${size}-long`); }
    how = "answer"; for (let i = 0; i < 8 && !(await on(`document.activeElement === ${link}`)); i += 1) await press("Tab", 9);
    check(`${route} ${size}: the keyboard reaches the link`, await on(`document.activeElement === ${link}`)); await picture(`${route}-${size}-focus`);
    await press("Enter", 13, "\r"); await until("the planner", `document.querySelector("h1")?.textContent === "The planner"`, 15_000);
    check(`${route} ${size}: the link opens it, after the first load came to nothing`, page.url() === base + plan, page.url().replace(base, ""));
    await within(context.close(), 20_000, "closing").catch((e) => { console.log(`     ${String(e)}`); });
  }
  // The same page while the load is held back, as on a slow line: it can only be photographed then.
  for (const [size, width, height] of only ? [] : [["phone", 390, 844], ["desk", 1440, 900]]) {
    const context = await browser.newContext({ viewport: { width, height } });
    await context.addInitScript((seed) => { Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true }); Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: seed }); }, user);
    const page = await context.newPage(); const asked = []; const cdp = await context.newCDPSession(page);
    await page.route("**/studio/**", (r) => { asked.push(r.request().url().replace(base, "")); });
    await page.goto(`${base}/login?returnTo=${encodeURIComponent(plan)}`, { waitUntil: "commit", timeout: 30_000 });
    for (let i = 0; i < 200 && asked.length === 0; i += 1) await new Promise((r) => setTimeout(r, 150));
    check(`held ${size}: the plan is asked for once`, asked.length === 1 && asked[0] === plan, JSON.stringify(asked));
    for (const [name, ms] of [["held", 1500], ["held-long", 12_000]]) { await new Promise((r) => setTimeout(r, ms)); const { data } = await within(cdp.send("Page.captureScreenshot", { format: "png" }), 30_000, `the picture ${name}`); writeFileSync(`${out}/login-${size}-${name}.png`, Buffer.from(data, "base64")); console.log(`     picture login-${size}-${name}`); }
    await within(context.close(), 20_000, "closing").catch((e) => { console.log(`     ${String(e)}`); });
  }
  for (const [what, to] of [["nowhere", null], ["another site", "//elsewhere.example/studio/"], ["another site in a query of ours", "https://elsewhere.example/studio/index.html"], ["a sign-in page", "/login"], ["a page of the app", "/events"]]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addInitScript((seed) => { Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true }); Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: seed }); }, user);
    const page = await context.newPage(); const outside = [], went = [], said = [], refused = [];
    page.on("request", (r) => { if (new URL(r.url()).hostname === "elsewhere.example") outside.push(r.url()); });
    page.on("framenavigated", (f) => { went.push(f.url().replace(base, "")); }); page.on("console", (m) => { if (["error", "warning"].includes(m.type())) said.push(m.text().slice(0, 160)); }); page.on("pageerror", (e) => { said.push(`page error ${String(e).slice(0, 160)}`); });
    page.on("requestfailed", (r) => { refused.push(r.url().replace(base, "").slice(0, 90)); });
    await page.goto(to === null ? `${base}/login` : `${base}/login?returnTo=${encodeURIComponent(to)}`, { waitUntil: "commit" });
    const end = Date.now() + 25_000; while (Date.now() < end && page.url().includes("/login")) await new Promise((r) => setTimeout(r, 200));
    await new Promise((r) => setTimeout(r, 1500));
    const name = `asked-${what.replaceAll(" ", "-")}`; await within(page.screenshot({ path: `${out}/${name}.png` }), 30_000, name).catch((e) => { console.log(`     ${String(e)}`); });
    const text = await within(page.evaluate(() => document.body.innerText), 10_000, "the words").catch(String);
    check(`asked to go to ${what}: goes to their own first page`, outside.length === 0 && new URL(page.url()).origin === base && !page.url().includes("/login"), JSON.stringify({ at: page.url().replace(base, ""), went, text: text.slice(0, 200), said: said.slice(0, 5), refused: refused.slice(0, 6) }));
    await within(context.close(), 20_000, "closing").catch((e) => { console.log(`     ${String(e)}`); });
  }
} catch (e) { bad += 1; console.log("STOPPED", String(e).slice(0, 600)); } finally { await within(browser.close(), 20_000, "closing the browser").catch(() => undefined); server.closeAllConnections(); server.close(); }
console.log(bad === 0 ? "ALL RIGHT" : `${bad} wrong`); process.exit(bad === 0 ? 0 : 1);
