// One file of "/" is refused once, with the word to keep that for a year, as while a release switches over (T-1083). What does the visitor see, does the page come by itself, and does it look right?
//   node refuse.mjs --engine=chromium --before=http://localhost:5700 --after=http://localhost:5701
import { createRequire } from "node:module";
import { TREE } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const pw = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const browser = await pw[args.engine].launch(args.engine === "chromium" ? { channel: "chromium" } : {});
const sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
const film = () => {
  const seen = window.__told = []; const look = () => {
    const alert = document.querySelector('[role="alert"]'), hall = document.querySelector("h1.rooms__heroName"), page = document.querySelector("[data-testid='rooms-home']");
    const now = [page !== null ? "page" : document.querySelector("#vv-front-door") !== null ? "first screen" : "no screen", hall === null ? "no hall" : `hall in ${getComputedStyle(hall).color} at ${Math.round(parseFloat(getComputedStyle(hall).fontSize))} px`, alert === null ? "" : `says ${alert.textContent.trim().slice(0, 40)}`].filter(Boolean).join(", ");
    if (seen.at(-1)?.[1] !== now) seen.push([Math.round(performance.now()), now]); requestAnimationFrame(look);
  }; requestAnimationFrame(look);
};
for (const [what, site] of [["before", args.before], ["after", args.after]]) {
  const html = await (await fetch(`${site}/`)).text();
  const names = { "the app's first script": /src="\/assets\/(index-[^"]+\.js)"/u.exec(html)[1], "a piece it needs": /href="\/assets\/(react-vendor-[^"]+\.js)"/u.exec(html)?.[1], "the site's style sheet": /rel="stylesheet"[^>]*href="\/assets\/([^"]+\.css)"/u.exec(html)[1], "the page's own part": "RoomsHomePage-", "the page's own style sheet": "RoomsHomePage-CSS" };
  for (const [file, name] of Object.entries(names)) {
    if (name === undefined) { console.log(`REFUSED ${args.engine} ${what} | ${file}: no such link in the document`); continue; }
    const context = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, locale: "en-GB", serviceWorkers: "block" }); await context.addInitScript(film); const page = await context.newPage();
    const opened = []; page.on("framenavigated", (frame) => { if (frame === page.mainFrame()) opened.push(Date.now()); });
    const told = []; const keep = async () => { told.push(await page.evaluate(() => window.__told).catch(() => [])); };
    let match = name; if (name.endsWith("-CSS")) { await page.goto(`${site}/`); await page.locator("[data-testid='rooms-home']").waitFor(); const sheet = await page.evaluate(() => [...document.querySelectorAll('link[rel="stylesheet"][crossorigin]')].map((l) => l.href).find((h) => h.includes("RoomsHomePage"))); await context.clearCookies(); match = sheet?.split("/").at(-1) ?? "none"; }
    const visitor = name.endsWith("-CSS") ? await (await browser.newContext({ viewport: { width: 390, height: 844 }, locale: "en-GB", serviceWorkers: "block" })) : context; if (visitor !== context) await visitor.addInitScript(film);
    const view = visitor === context ? page : await visitor.newPage(); if (view !== page) { opened.length = 0; view.on("framenavigated", (frame) => { if (frame === view.mainFrame()) opened.push(Date.now()); }); }
    await fetch(`${site}/__asked`); await fetch(`${site}/__refuse?${match}`); const start = Date.now(); opened.length = 0;
    await view.goto(`${site}/`, { waitUntil: "commit" }).catch(() => undefined);
    const right = () => view.evaluate(() => { const h = document.querySelector("[data-testid='rooms-home'] h1.rooms__heroName"); return h !== null && document.querySelector("#vv-front-door") === null && parseFloat(getComputedStyle(h).fontSize) > 36; }).catch(() => false);
    let came = false; while (Date.now() - start < 12_000 && !(came = await right())) await sleep(40); const took = Date.now() - start; await sleep(300);
    const steps = await view.evaluate(() => window.__told).catch(() => []); const asked = JSON.parse(await (await fetch(`${site}/__asked`)).text()).filter((p) => p.includes(match)).length;
    await view.goto(`${site}/`, { waitUntil: "commit" }).catch(() => undefined); const again = Date.now(); let next = false; while (Date.now() - again < 6_000 && !(next = await right())) await sleep(40);
    console.log(`REFUSED ${args.engine} ${what} | ${file} (${match}) | ${came ? `the page came, right, after ${took} ms` : "THE PAGE DID NOT COME RIGHT in 12 s"} | opened ${opened.length - 1} time(s), asked for ${asked} time(s) | next visit ${next ? "right" : "NOT RIGHT"} | last opening: ${steps.map(([at, said]) => `${at} ${said}`).join(" > ")}`);
    await context.close(); if (visitor !== context) await visitor.close();
  }
}
await browser.close(); process.exit(0);
