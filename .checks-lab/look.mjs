// look.mjs <address of the built site> <folder> [msedge]: what a visitor sees when the app's first file breaks off, when it never comes and when scripts
// are switched off, on a phone, a small phone and a desk; and whether the page still opens afterwards.
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
const { chromium } = createRequire(`${process.cwd()}/package.json`)("@playwright/test");
const [site, out, channel] = process.argv.slice(2), browser = await chromium.launch(channel ? { channel } : {}); let bad = 0;
console.log("LAB look with", channel ?? "chromium", browser.version());
// Playwright's own picture waits for every typeface, and a page that is still opening may have some on their way: this one shows what is there now.
const picture = async (page, path) => { const c = await page.context().newCDPSession(page); writeFileSync(path, Buffer.from((await c.send("Page.captureScreenshot", { format: "png" })).data, "base64")); await c.detach(); };
const say = (...w) => console.log("LAB look", ...w), FIRST = /\/assets\/index-[^/]*\.js$/;
const SIZES = [["phone", { width: 390, height: 844 }], ["small", { width: 320, height: 568 }], ["desk", { width: 1440, height: 900 }]];
const PLACES = [["front", "/"], ["planner", "/plan?space=grand-hall"]];
const measure = (page) => page.evaluate(() => {
  const box = (q) => { const e = document.querySelector(q); if (!e) return null; const r = e.getBoundingClientRect(); return [r.left, r.top, r.right, r.bottom].map(Math.round); };
  const b = document.querySelector('#vv-bootstrap [role="alert"] button'), note = b && box('#vv-bootstrap [role="alert"]'), status = box('#vv-bootstrap [role="status"]'), r = b?.getBoundingClientRect();
  return { note, status, over: note && status ? note[1] < status[3] && note[3] > status[1] && note[0] < status[2] && note[2] > status[0] : false, button: r && [Math.round(r.width), Math.round(r.height)], colour: b && getComputedStyle(b).color,
    ground: getComputedStyle(document.body).backgroundColor, focused: document.activeElement === b, sideways: document.documentElement.scrollWidth > innerWidth, down: document.documentElement.scrollHeight > innerHeight };
});
const each = (run) => Promise.all(SIZES.flatMap(([size, viewport]) => PLACES.map(async ([name, path]) => {
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2 }), page = await context.newPage();
  try { await run(page, `${name}-${size}`, site + path, context); } catch (e) { bad = 1; say(name, size, "FAILED", String(e.message).split("\n")[0]); }
  await context.close();
})));
await each(async (page, name, address) => { // it breaks off, every time
  const asked = []; page.on("request", (r) => { if (r.isNavigationRequest() || r.method() === "HEAD") asked.push(r.method()); });
  await page.route(FIRST, (route) => route.abort("connectionreset"));
  await page.goto(address, { waitUntil: "commit" }); await page.getByRole("heading", { name: "Couldn't reach the server" }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(300); await picture(page, `${out}/failed-${name}.png`);
  await page.keyboard.press("Tab"); say("failed", name, JSON.stringify(await measure(page)), "asked", asked.join(" "));
  await picture(page, `${out}/failed-${name}-keyboard.png`);
});
const slow = async (how) => each(async (page, name, address) => { // it never comes
  const held = [], start = Date.now(); let come = false;
  await page.route(FIRST, (route) => { if (come) return route.continue(); held.push(route); });
  await page.goto(address, { waitUntil: "commit" });
  await page.waitForTimeout(8000); const before = await measure(page); if (how === "comes") await picture(page, `${out}/opening-${name}.png`);
  await page.getByText("This is taking longer than usual.").waitFor({ timeout: 30000 }); const at = Date.now() - start;
  await page.waitForTimeout(200); const now = await measure(page); if (how === "comes") await picture(page, `${out}/slow-${name}.png`);
  await page.keyboard.press("Tab"); const focused = (await measure(page)).focused; if (how === "comes") await picture(page, `${out}/slow-${name}-keyboard.png`);
  come = true;
  if (how === "comes") for (const route of held) await route.continue(); else await page.keyboard.press("Enter");
  await page.locator("#vv-bootstrap").waitFor({ state: "detached", timeout: 20000 });
  say("slow", how, name, `words after ${at} ms, opening moved: ${JSON.stringify(before.status) !== JSON.stringify(now.status)}, first with Tab: ${focused}`, JSON.stringify(now), `OPEN after ${Date.now() - start} ms, words left: ${await page.getByText("This is taking longer than usual.").count()}`);
  if (now.over || now.sideways || !focused) bad = 1;
});
await slow("comes"); await slow("pressed");
await Promise.all(SIZES.map(async ([size, viewport]) => { // scripts switched off
  const context = await browser.newContext({ viewport, deviceScaleFactor: 2, javaScriptEnabled: false }), page = await context.newPage();
  await page.goto(site + "/", { waitUntil: "load" }); await page.waitForTimeout(500); await picture(page, `${out}/no-scripts-${size}.png`);
  say("no scripts", size, JSON.stringify((await page.locator("body").innerText()).trim())); await context.close();
}));
{ // beside it, the app's own recovery screen: a piece of a page that never loads
  const page = await browser.newPage({ viewport: SIZES[0][1], deviceScaleFactor: 2 });
  await page.route(/\/assets\/LegalPage-[^/]*\.js$/, (route) => route.abort("connectionreset"));
  await page.goto(site + "/privacy", { waitUntil: "commit" }); await page.getByRole("heading", { name: "Couldn't reach the server" }).waitFor({ timeout: 20000 });
  await page.waitForTimeout(300); await picture(page, `${out}/recovery-screen-phone.png`); say("the app's own recovery screen", JSON.stringify(await page.getByRole("alert").innerText()));
}
await browser.close(); process.exit(bad);
