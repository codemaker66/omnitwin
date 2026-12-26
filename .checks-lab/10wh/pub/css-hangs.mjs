// Does the page still look at a line that may be dead (T-1066) while its style sheet has not come?
// Two pages from the worktree's own index.html, laid out as the build lays them out (the app's script and the style sheet
// at the end of <head>): without the block, and with the block that the real plugin writes. The server never answers for a .css or .js.
//   node css-hangs.mjs pages     writes pages/before.html and pages/after.html, and says what stands before #vv-bootstrap (no browser)
//   node css-hangs.mjs browser   opens each at /login and at / for 14 s in plain Chromium: is #vv-bootstrap there, was the small question asked?
//   node css-hangs.mjs scrollbar the first screen against a page as long as the real one, with the scrollbar that Playwright hides
import { createRequire } from "node:module"; import { mkdirSync, readFileSync, writeFileSync } from "node:fs"; import { pathToFileURL } from "node:url"; import http from "node:http";
const web = process.env.WEB; const here = import.meta.dirname; process.chdir(web);
const need = createRequire(`${web}/package.json`); const vitePath = pathToFileURL(need.resolve("vite").replace(/index\.cjs$/u, "dist/node/index.js")).href;
const esbuild = createRequire(need.resolve("vite/package.json"))("esbuild");
const out = `${here}/plugin.mjs`;
await esbuild.build({ entryPoints: ["src/lib/front-door-block-plugin.ts"], bundle: true, platform: "node", format: "esm", outfile: out, external: ["vite"], define: { "import.meta.env": "{}" }, logLevel: "error" });
writeFileSync(out, readFileSync(out, "utf8").replace(/from "vite"/gu, `from ${JSON.stringify(vitePath)}`));
const { frontDoorBlockPlugin } = await import(pathToFileURL(out).href);
const plugin = frontDoorBlockPlugin(); plugin.configResolved({ root: web, env: { DEV: false }, define: { "import.meta.env.VITE_DEPLOY_ENV": '"production"' } });
const source = readFileSync("index.html", "utf8").replace(/ *<link rel="stylesheet" href="\/src[^>]*>\r?\n/gu, "").replace(/ *<script type="module" src="\/src\/main.tsx"><\/script>\r?\n/u, "")
  .replace("</head>", '  <script type="module" crossorigin src="/assets/index-x.js"></script>\n    <link rel="stylesheet" crossorigin href="/assets/index-x.css">\n  </head>');
const pages = { before: source, after: await plugin.transformIndexHtml.handler(source) };
mkdirSync(`${here}/pages`, { recursive: true });
for (const [name, html] of Object.entries(pages)) {
  writeFileSync(`${here}/pages/${name}.html`, html);
  const upTo = html.slice(html.indexOf('<link rel="stylesheet"'), html.indexOf('<div id="vv-bootstrap"')).replace(/<!--[\s\S]*?-->/gu, "").replace(/<template[\s\S]*?<\/template>/gu, "");
  console.log(name, "| scripts that wait for the style sheet, before #vv-bootstrap:", (upTo.match(/<script>/gu) ?? []).length);
}
const mode = process.argv[2]; if (mode === "pages") process.exit(0);
const { chromium } = need("@playwright/test");
let asked = []; const css = process.env.CSS === undefined ? "" : readFileSync(process.env.CSS, "utf8");
const server = http.createServer((q, a) => {
  asked.push(`${q.method} ${q.url}`); const page = /page=(\w+)/u.exec(q.headers.cookie ?? "")?.[1] ?? "before";
  if (/\.js$/u.test(q.url)) return; if (/\.css$/u.test(q.url)) { if (mode === "scrollbar") { a.writeHead(200, { "content-type": "text/css" }); a.end(css); } return; }
  if (/\.(webp|svg|png|webmanifest)/u.test(q.url)) { a.writeHead(404); a.end(); return; }
  a.writeHead(200, { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" }); a.end(q.method === "HEAD" ? undefined : pages[page]);
}).listen(5719, "127.0.0.1");
const browser = await chromium.launch({ headless: true, channel: "chromium", ...(mode === "scrollbar" ? { ignoreDefaultArgs: ["--hide-scrollbars"] } : {}) });
const visit = async (name, path) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } }); await context.addCookies([{ name: "page", value: name, url: "http://127.0.0.1:5719" }]);
  const page = await context.newPage(); asked = []; await page.goto(`http://127.0.0.1:5719${path}`, { waitUntil: "commit" }); return { context, page };
};
if (mode === "browser") for (const path of ["/login", "/"]) for (const name of ["before", "after"]) {
  const { context, page } = await visit(name, path); await new Promise((r) => setTimeout(r, 13_500));
  const there = await page.evaluate(() => ({ opening: document.getElementById("vv-bootstrap") !== null, readyState: document.readyState }));
  console.log(path, name, JSON.stringify(there), "small questions:", asked.filter((x) => x.startsWith("HEAD")).length); await context.close();
}
if (mode === "scrollbar") {
  const { context, page } = await visit("after", "/"); await page.waitForSelector("#vv-front-door", { timeout: 9000 });
  const look = () => page.evaluate(() => ({ window: innerWidth, forThePage: document.documentElement.clientWidth, logInEndsAt: document.querySelector(".rooms__navLogin").getBoundingClientRect().right }));
  const standing = await look(); await page.evaluate(() => { const more = document.createElement("div"); more.style.height = "4000px"; document.body.append(more); }); console.log("standing", JSON.stringify(standing), "| page as long as the real one", JSON.stringify(await look())); await context.close();
}
await browser.close(); server.close(); process.exit(0);
