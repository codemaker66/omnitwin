// Measuring only (10WH, part public). Writes the front door's finished words into index.html of a built site, with the styles it needs, so that they stand on the screen before any script has come.
//   node standing.mjs --from=<built site> --to=<a copy of it> --url=<address where the first one is served>
import { createRequire } from "node:module";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { HOME, TREE } from "../bench/home.mjs";
const args = Object.fromEntries(process.argv.slice(2).map((one) => { const [k, ...v] = one.replace(/^--/u, "").split("="); return [k, v.join("=")]; }));
const { chromium } = createRequire(`${TREE}/packages/web/package.json`)("@playwright/test");
const spki = existsSync(`${HOME}/bench/cert/spki.txt`) ? readFileSync(`${HOME}/bench/cert/spki.txt`, "utf8") : "";
const browser = await chromium.launch({ channel: "chromium", headless: true, args: ["--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE *.localhost, EXCLUDE 127.0.0.1", `--ignore-certificate-errors-spki-list=${spki}`] });
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, serviceWorkers: "block" });
await page.goto(args.url, { waitUntil: "load" });
await page.waitForSelector(".rooms--resolved");
await page.waitForTimeout(1000);
const words = await page.evaluate(() => {
  const root = document.getElementById("root").cloneNode(true);
  for (const image of root.querySelectorAll(".rooms__plate img")) image.remove(); // they wait for the hero photograph, as today
  return root.innerHTML;
});
await browser.close();
if (!words.includes("rooms__heroName")) throw new Error("the front door was not there");
const files = readdirSync(`${args.from}/assets`);
let html = readFileSync(`${args.from}/index.html`, "utf8");
const main = /<link rel="stylesheet" crossorigin href="\/assets\/(index-[^"]+\.css)">/u.exec(html);
const list = JSON.parse(/styles = (\["[^\]]*RoomsHomePage[^\]]*\])/u.exec(html)[1]).map((name) => name.replace("/assets/", ""));
const css = [main[1], ...list].map((name) => { if (!files.includes(name)) throw new Error(name); return readFileSync(`${args.from}/assets/${name}`, "utf8"); }).join("\n");
const once = (from, to) => { if (html.split(from).length !== 2) throw new Error(`not once: ${String(from).slice(0, 60)}`); html = html.replace(from, () => to); };
once(main[0], `<style data-standing="front">${css}</style>`);
once(/<script type="module" crossorigin src=/u.exec(html)[0], '<script type="module" fetchpriority="low" crossorigin src=');
html = html.replaceAll('<link rel="modulepreload" crossorigin', '<link rel="modulepreload" fetchpriority="low" crossorigin');
once('link.crossOrigin = ""; link.href = modules[i];\n    document.head.appendChild(link);', 'link.crossOrigin = ""; link.href = modules[i]; link.setAttribute("fetchpriority", "low");\n    document.head.appendChild(link);');
const open = html.indexOf('<div id="root">'), close = html.lastIndexOf("</div>");
html = `${html.slice(0, open)}<div id="root" data-standing="front">${words}</div>${html.slice(close + 6)}`;
writeFileSync(`${args.to}/index.html`, html);
console.log(JSON.stringify({ words: words.length, css: css.length, page: html.length }));
