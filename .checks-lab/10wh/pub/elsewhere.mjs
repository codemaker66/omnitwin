// index.html is the document of many addresses. What does each engine ask THE SERVER for there, the hall's photograph above all?   node elsewhere.mjs --engine=firefox --before=http://localhost:5700 --after=http://localhost:5701
import { createRequire } from "node:module";
import { TREE } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const playwright = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const browser = await playwright[args.engine].launch({ headless: true, ...(args.engine === "chromium" ? { channel: "chromium" } : {}) });
const sizes = { phone: { viewport: { width: 390, height: 844 }, deviceScaleFactor: 3 }, desk: { viewport: { width: 1440, height: 900 } } };
let bad = 0;
for (const [size, look] of Object.entries(sizes)) for (const address of ["/", "/#enquire", "/login", "/fresh", "/tour", "/room/grand-hall", "/dashboard", "/diary", "/nowhere", "/index.html"]) {
  const row = [];
  for (const site of ["before", "after"]) {
    const context = await browser.newContext({ ...look, locale: "en-GB", serviceWorkers: "block" }), page = await context.newPage();
    await (await fetch(`${args[site]}/__asked`)).text();
    await page.goto(`${args[site]}${address}`, { waitUntil: "domcontentloaded" }).catch(() => undefined); await page.waitForTimeout(1500);
    const asked = JSON.parse(await (await fetch(`${args[site]}/__asked`)).text()), hall = asked.filter((p) => p.includes("/ladder/grand-hall-room"));
    row.push(`${site} ${hall.length === 0 ? "none" : hall.map((p) => p.split("-").at(-1)).join("+")}`);
    if (site === "after" && address.startsWith("/") && (address === "/" || address === "/#enquire")) { const own = await page.evaluate(() => { const i = document.querySelector("img.rooms__heroPoster"); return i !== null && i.complete && i.naturalWidth > 0; }); if (hall.length !== 1 || !own) { bad += 1; row.push(own ? "NOT ONCE" : "NO PICTURE ON THE SCREEN"); } }
    else if (site === "after" && address !== "/fresh" && hall.length > 0) { bad += 1; row.push("STILL ASKED FOR"); }
    await context.close();
  }
  console.log(`elsewhere | ${args.engine} ${size} ${address} | the hall's photograph: ${row.join(" | ")}`);
}
console.log(`elsewhere | ${args.engine} | ${bad === 0 ? "it is asked for once at the front door and nowhere else (but where the page itself shows it)" : `${bad} WRONG`}`);
await browser.close();
