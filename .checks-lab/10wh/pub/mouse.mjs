// A mouse rests on a way in as the page takes the first screen's place, in Firefox on the real page: which colour has the link in every frame?
//   node mouse.mjs --name=after --site=https://site.localhost:5764 --hold=<the page's script> --goes=6
import { createRequire } from "node:module";
import { appendFileSync } from "node:fs";
import { TREE, RESULTS } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const { firefox } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const books = `http://127.0.0.1:${Number(new URL(args.site).port) + 2}`, tell = async (what) => (await fetch(`${books}/${what}`)).text(), sleep = (ms) => new Promise((done) => { setTimeout(done, ms); });
const browser = await firefox.launch({ headless: true });
for (let go = 1; go <= Number(args.goes); go += 1) {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, locale: "en-GB", timezoneId: "Europe/London", serviceWorkers: "block", ignoreHTTPSErrors: true }), page = await context.newPage(); page.setDefaultTimeout(20_000);
  await tell("reset"); await tell(`hold?${args.hold}`); await page.goto(`${args.site}/`, { waitUntil: "commit" });
  await page.waitForFunction(() => { const i = document.querySelector("#vv-front-door img.rooms__heroPoster"); return i !== null && i.complete && i.naturalWidth > 0; });
  const link = page.locator("#vv-front-door").getByRole("link", { name: "Take the panorama tour" }), cold = await link.evaluate((l) => getComputedStyle(l).backgroundColor), box = await link.boundingBox();
  await page.mouse.move(box.x + 30, box.y + 15); await sleep(600);
  await page.evaluate(() => {
    const seen = window.__lit = [];
    const look = () => { const l = [...document.querySelectorAll("a.rooms__enter")].at(-1), s = getComputedStyle(l); seen.push([Math.round(performance.now()), l.closest("#root") === null ? "screen" : "page", s.backgroundColor, s.color, l.matches(":hover")]); requestAnimationFrame(look); };
    requestAnimationFrame(look);
  });
  await sleep(200); await tell("go");
  await page.waitForFunction(() => document.querySelector("#root .rooms--resolved") !== null && document.querySelector("#vv-front-door") === null); await sleep(1000);
  const lit = await page.evaluate(() => window.__lit), speaks = [...new Set(JSON.parse(await tell("log")).map((r) => r.speaks))].join("+"), own = lit.filter((f) => f[1] === "page"), change = own[0][0];
  const runs = lit.filter((f, i) => i === 0 || f[2] !== lit[i - 1][2] || f[3] !== lit[i - 1][3]), late = own.find((f) => f[4]);
  appendFileSync(`${RESULTS}/mouse.jsonl`, `${JSON.stringify({ name: args.name, go, cold, lit })}\n`);
  console.log(`MOUSE | ${args.name} | go ${go} | speaks HTTP/${speaks} | without a mouse ${cold}, under it ${lit[0][2]} | ${lit.length - own.length} frames of the screen, ${own.length} of the page | ${runs.length === 1 ? "ONE colour in every frame" : `${runs.length} COLOURS: ${runs.slice(1, 6).map((f) => `${f[0] - change} ms ${f[2]}`).join(", ")} … back to it at ${(own.find((f, i) => i > 0 && f[2] === lit[0][2] && own.slice(i).every((g) => g[2] === lit[0][2]))?.[0] ?? NaN) - change} ms`} | Firefox finds the mouse on the page's link ${late === undefined ? "never" : `${late[0] - change} ms`} after the change`);
  await context.close();
}
await browser.close();
