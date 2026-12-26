// node look.mjs <build> <folder for the pictures> : the page that leads on to a plan, as a phone and a desk show it.
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { extname, join, normalize, resolve } from "node:path";
const [build, out] = process.argv.slice(2).map((one) => resolve(one)); mkdirSync(out, { recursive: true });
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
let bad = 0; const check = (what, right, more = "") => { if (!right) bad += 1; console.log(`${right ? "ok  " : "BAD "} ${what} ${more}`); };
const browser = await chromium.launch();
try {
  for (const [size, width, height] of [["phone", 390, 844], ["desk", 1440, 900]]) for (const route of ["login", "register"]) {
    const context = await browser.newContext({ viewport: { width, height } });
    await context.addInitScript((seed) => { Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true }); Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: seed }); }, user);
    const page = await context.newPage(); const asked = []; let how = "never";
    page.on("pageerror", (e) => console.log("page error", String(e).slice(0, 200)));
    await page.route("**/studio/**", async (r) => { asked.push(r.request().url().replace(base, "")); if (how === "never") return; if (how === "abort") return r.abort("connectionreset"); return r.fulfill({ contentType: "text/html", body: "<title>The planner</title><h1>The planner</h1>" }); });
    await page.goto(`${base}/${route}?returnTo=${encodeURIComponent(plan)}`, { waitUntil: "commit", timeout: 30_000 });
    // A page whose next load never comes: Playwright's own reads wait for that load, so the browser is asked directly.
    const cdp = await context.newCDPSession(page);
    const on = async (expression) => { const { result, exceptionDetails } = await cdp.send("Runtime.evaluate", { expression, returnByValue: true }); if (exceptionDetails) throw new Error(exceptionDetails.text); return result.value; };
    const until = async (what, expression, most) => { const end = Date.now() + most; for (;;) { if (await on(expression).catch(() => false)) return; if (Date.now() > end) throw new Error(`never: ${what}; the page says ${await on("document.body.innerText").catch(String)}`); await new Promise((r) => setTimeout(r, 150)); } };
    const picture = async (name) => { const { data } = await cdp.send("Page.captureScreenshot", { format: "png" }); writeFileSync(`${out}/${name}.png`, Buffer.from(data, "base64")); };
    const press = async (key, code, text) => { for (const type of ["keyDown", "keyUp"]) await cdp.send("Input.dispatchKeyEvent", { type, key, code: key, windowsVirtualKeyCode: code, ...(type === "keyDown" && text ? { text } : {}) }); };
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
    await context.close();
  }
  for (const [what, to] of [["another site", "//elsewhere.example/studio/"], ["another site in a query of ours", "https://elsewhere.example/studio/index.html"], ["a sign-in page", "/login"]]) {
    const context = await browser.newContext({ viewport: { width: 390, height: 844 } });
    await context.addInitScript((seed) => { Object.defineProperty(window, "__OMNITWIN_E2E__", { value: true }); Object.defineProperty(window, "__OMNITWIN_SEED_USER__", { value: seed }); }, user);
    const page = await context.newPage(); const outside = []; page.on("request", (r) => { if (r.url().includes("elsewhere.example")) outside.push(r.url()); });
    await page.goto(`${base}/login?returnTo=${encodeURIComponent(to)}`, { waitUntil: "commit" }); await page.waitForURL((u) => !u.pathname.startsWith("/login"), { timeout: 60_000 }).catch(() => undefined);
    check(`asked to go to ${what}: goes to their own first page instead`, outside.length === 0 && new URL(page.url()).origin === base && !page.url().includes("/login"), page.url().replace(base, "")); await context.close();
  }
} catch (e) { bad += 1; console.log("STOPPED", String(e).slice(0, 600)); } finally { await browser.close(); server.close(); }
console.log(bad === 0 ? "ALL RIGHT" : `${bad} wrong`); process.exit(bad === 0 ? 0 : 1);
