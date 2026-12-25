// A release switches over: the new page asks for one of its files, and the build before answers that there is none. What does a visitor see, what gets them
// out of it, and what does the same browser do on another day? The built site in three real browsers, each case with a server and a browser profile of its own.
// Over https with a certificate that each browser trusts: Firefox takes "immutable" at its word only there, and Chrome keeps nothing of a site it does not trust.
//   node store.mjs <site before> <site after> <folder for pictures> <folder with key.pem, cert.pem, ca.pem and spki.txt> [case filter]
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { createServer } from "node:https";
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { extname, join } from "node:path";
const browsers = createRequire(join(process.cwd(), "package.json"))("@playwright/test");
const [before, after, out, trust, only = ""] = process.argv.slice(2); mkdirSync(out, { recursive: true });
let bad = 0; const say = (...words) => console.log("LAB", ...words), wrong = (...words) => { bad += 1; say("WRONG", ...words); };
const pause = (ms) => new Promise((done) => { setTimeout(done, ms); });

// The mend without its last word: it does not read the file to its end.
const hasty = `${after}-hasty`; rmSync(hasty, { recursive: true, force: true }); cpSync(after, hasty, { recursive: true });
let changed = 0;
for (const page of [join(hasty, "index.html"), ...readdirSync(join(hasty, "route-documents")).map((name) => join(hasty, "route-documents", name))]) {
  const text = readFileSync(page, "utf8"), less = text.replace('.then(function (answer) { return answer.blob(); })', ""); if (less !== text) { changed += 1; writeFileSync(page, less); }
}
say(`${changed} pages of the hasty copy do not read to the end`);

const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".webp": "image/webp", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".woff2": "font/woff2", ".json": "application/json", ".webmanifest": "application/manifest+json" };
const YEAR = "public, max-age=31536000, immutable";
/** What the hosting says of an address (vercel.json). */
const keep = (path) => path.startsWith("/assets/") ? YEAR : /^\/(images|media|rooms|room-plans|demo)\//u.test(path) ? "public, max-age=3600, stale-while-revalidate=604800" : "public, max-age=0, must-revalidate";
const named = (site, like) => { const all = readdirSync(join(site, "assets")).filter((name) => like.test(name)); if (all.length !== 1) throw new Error(`${site} ${like}: ${all.join(" ") || "none"}`); return `/assets/${all[0]}`; };
const page = (site) => readFileSync(join(site, "index.html"), "utf8");
const FILES = {
  "the app's first script": (site) => /<script type="module"[^>]* src="([^"]+)"/u.exec(page(site))[1],
  "the piece it needs (react-vendor)": (site) => named(site, /^react-vendor-.*\.js$/u),
  "the site's style sheet": (site) => /<link rel="stylesheet" crossorigin href="([^"]+)"/u.exec(page(site))[1],
  "the page's own part": (site) => named(site, /^LegalPage-.*\.js$/u),
  "the page's own style sheet": (site) => named(site, /^LegalPage-.*\.css$/u),
};

/** The site on a port of its own. `gone` says how the file is answered while it is "not there". */
async function serve(site, file, gone) {
  const state = { site, file, asked: [], since: 0, ...gone };
  const missing = () => state.times !== undefined ? state.asked.length <= state.times : Date.now() - state.since < state.forMs;
  const server = createServer({ key: readFileSync(join(trust, "key.pem")), cert: readFileSync(join(trust, "cert.pem")) }, (request, response) => {
    const path = decodeURIComponent(new URL(request.url, "http://x").pathname);
    const send = (status, headers, body) => { response.writeHead(status, headers); response.end(request.method === "HEAD" ? undefined : body); };
    if (path.includes("..")) { send(400, {}, ""); return; }
    if (path === state.file && request.method === "GET") {
      state.since ||= Date.now(); state.asked.push(Date.now() - state.since);
      if (missing() && state.how === "never answered") return;
      // The answer breaks off half way, as when the line drops.
      if (missing() && state.how === "cut off") { const body = readFileSync(join(state.site, path)); response.writeHead(200, { "content-type": TYPES[extname(path)], "cache-control": YEAR, "content-length": body.length }); response.write(body.subarray(0, body.length >> 1)); setTimeout(() => request.socket.destroy(), 50); return; }
      if (missing()) { send(404, { "content-type": "text/plain; charset=utf-8", "cache-control": state.kept ? YEAR : "no-store", ...(state.kept ? { age: "390", "last-modified": new Date(Date.now() - 390_000).toUTCString() } : {}) }, "There is no such file.\n"); return; }
      // The answer begins at once and its end takes a while, as on a slow line.
      if (state.slowEnd) { const body = readFileSync(join(state.site, path)); response.writeHead(200, { "content-type": TYPES[extname(path)], "cache-control": YEAR, "content-length": body.length }); response.write(body.subarray(0, 200)); setTimeout(() => response.end(body.subarray(200)), state.slowEnd); return; }
    }
    const on = join(state.site, path);
    if (extname(path) && existsSync(on) && statSync(on).isFile()) { send(200, { "content-type": TYPES[extname(path)] ?? "application/octet-stream", "cache-control": keep(path) }, readFileSync(on)); return; }
    if (extname(path)) { send(404, { "cache-control": "no-store" }, ""); return; }
    const own = join(state.site, "route-documents", `${path.slice(1).replaceAll("/", "-")}.html`);
    send(200, { "content-type": TYPES[".html"], "cache-control": keep("/") }, readFileSync(existsSync(own) ? own : join(state.site, "index.html")));
  });
  await new Promise((done) => { server.listen(0, "127.0.0.1", done); });
  return { state, address: `https://localhost:${server.address().port}`, close: () => { server.closeAllConnections(); return new Promise((done) => { server.close(done); }); } };
}

/** What is on the screen: the page itself (whole, or bare of a style sheet), the words with a way on, or neither. */
const seen = (tab) => tab.evaluate(() => {
  const heading = document.querySelector("h1.lg-title"), words = document.querySelector('[role="alert"] h1');
  if (heading !== null && heading.getClientRects().length > 0) return [...document.querySelectorAll('link[rel="stylesheet"][crossorigin]')].some((link) => link.sheet === null) ? "open, BARE of a style sheet" : "open";
  return words !== null ? `says "${words.textContent}"` : "";
}).catch(() => "");
/** Waits until something settles on the screen, and stays so for a moment. */
async function settles(tab, limit = 20_000) {
  const start = Date.now(); let last = "", at = 0;
  while (Date.now() - start < limit) {
    const now = await seen(tab); if (now !== last) { last = now; at = Date.now(); }
    if (now !== "" && Date.now() - at > (now === "open" ? 700 : 1_500)) return `${now} after ${at - start} ms`;
    await pause(40);
  }
  return last === "" ? `nothing after ${limit} ms` : last;
}
const isOpen = (what) => /^open after/u.test(what);

/** A browser with a store on the disk, as a visitor's: closed and opened again it is another day. */
async function anotherDay(browser, profile) {
  if (browser === "firefox" && !existsSync(join(profile, "cert9.db"))) for (const words of [["-N", "--empty-password"], ["-A", "-t", "C,,", "-n", "lab", "-i", join(trust, "ca.pem")]]) execFileSync("certutil", ["-d", `sql:${profile}`, ...words]);
  const own = browser === "chromium" ? { channel: "chromium", args: [`--ignore-certificate-errors-spki-list=${readFileSync(join(trust, "spki.txt"), "utf8").trim()}`] } : {};
  const context = await browsers[browser].launchPersistentContext(profile, { viewport: { width: 390, height: 844 }, locale: "en-GB", ...own });
  return { context, tab: context.pages()[0] ?? await context.newPage() };
}

async function play(browser, name, { site, file, gone, returns, pressAfter, heals }, expected) {
  const label = `${browser} | ${name}`; if (only !== "" && !label.includes(only)) return;
  const profile = mkdtempSync(join(tmpdir(), "visitor-")), story = [];
  const path = FILES[file](site), host = await serve(site, path, gone), go = (tab) => tab.goto(`${host.address}/privacy`, { waitUntil: "commit" });
  try {
    let { context, tab } = await anotherDay(browser, profile);
    await go(tab); const first = await settles(tab, 40_000); story.push(["comes", first]);
    if (!isOpen(first)) {
      await tab.screenshot({ path: join(out, `${browser}-${name.replaceAll(/[^a-z0-9]+/giu, "-").slice(0, 90)}.png`), timeout: 5_000 }).catch(() => undefined);
      if (heals) host.state.times = 0;
      const button = tab.getByRole("button", { name: "Try again" });
      if (await button.count() > 0) { if (pressAfter) await pause(pressAfter); await button.click(); story.push(["presses Try again", await settles(tab)]); }
      await go(tab); story.push(["types the address anew", await settles(tab)]);
    }
    const until = host.state.asked.length;
    await context.close(); await pause(300);
    if (returns) { host.state.site = returns; host.state.file = FILES[file](returns); }
    ({ context, tab } = await anotherDay(browser, profile)); await go(tab); story.push([returns ? "comes back after the change" : "comes back another day", await settles(tab)]); await context.close();
    say(`${label}: ${story.map(([what, how]) => `${what}: ${how}`).join("; ")} [asked the server ${until} times, ${host.state.asked.length - until} on the other day]`);
    if (returns && FILES[file](returns) !== path) say(`   (the file has another name after the change, so this proves nothing)`);
    const locked = story.filter(([, how]) => !isOpen(how)).map(([what]) => what).join(", ") || "never";
    if (expected !== undefined && !expected.test(locked)) wrong(`${label}: not open when: ${locked}; expected ${expected}`);
  } catch (error) { wrong(`${label}: ${String(error).split("\n")[0]}`); }
  await host.close(); rmSync(profile, { recursive: true, force: true });
}

const once = (kept, more = {}) => ({ times: 1, kept, ...more }), NEVER = /^never$/u;
const cases = (browser) => [
  ...Object.keys(FILES).flatMap((file) => [
    [`${file}, refused once and kept for a year | page as it was`, { site: before, file, gone: once(true) }, undefined],
    [`${file}, refused once and kept for a year | page with the mend`, { site: after, file, gone: once(true) }, NEVER],
    [`${file}, refused once, not to be kept | page as it was`, { site: before, file, gone: once(false) }, undefined],
    [`${file}, refused once, not to be kept | page with the mend`, { site: after, file, gone: once(false) }, NEVER],
  ]),
  ["the piece it needs (react-vendor), locked out before the change | comes back", { site: before, returns: after, file: "the piece it needs (react-vendor)", gone: once(true) }, /^(?!.*comes back)/u],
  ["the piece it needs (react-vendor), its end comes a second later | page with the mend", { site: after, file: "the piece it needs (react-vendor)", gone: once(true, { slowEnd: 1_000 }) }, NEVER],
  ["the piece it needs (react-vendor), its end comes a second later | the mend does not read to the end", { site: hasty, file: "the piece it needs (react-vendor)", gone: once(true, { slowEnd: 1_000 }) }, undefined],
  ["the page's own part, its end comes a second later | the mend does not read to the end", { site: hasty, file: "the page's own part", gone: once(true, { slowEnd: 1_000 }) }, undefined],
  // The rules of T-1066, which this change stands beside: a file that breaks off, or never answers.
  ...["the app's first script", "the piece it needs (react-vendor)"].flatMap((file) => [
    [`${file}, cut off once | page with the mend`, { site: after, file, gone: { times: 1, how: "cut off" } }, NEVER],
    [`${file}, cut off every time until "Try again" | page with the mend`, { site: after, file, gone: { times: Infinity, how: "cut off" }, heals: true }, /^comes$/u],
    [`${file}, never answered until "Try again" | page with the mend`, { site: after, file, gone: { times: Infinity, how: "never answered" }, heals: true }, /^comes$/u],
  ]),
  ...[2_000, 6_000].flatMap((forMs) => ["the piece it needs (react-vendor)", "the page's own part"].flatMap((file) => [
    [`${file}, late by ${forMs / 1000} s, not to be kept | page with the mend`, { site: after, file, gone: { forMs, kept: false }, pressAfter: forMs }, undefined],
    [`${file}, late by ${forMs / 1000} s and kept for a year | page with the mend`, { site: after, file, gone: { forMs, kept: true }, pressAfter: forMs }, undefined],
  ])),
];
await Promise.all(["chromium", "firefox", "webkit"].map(async (browser) => { for (const [name, how, expected] of cases(browser)) await play(browser, name, how, expected); say(`${browser} is through after ${Math.round(performance.now() / 1000)} s`); }));
say(bad === 0 ? "every case is as expected" : `${bad} cases are not as expected`); process.exit(bad === 0 ? 0 : 1);
