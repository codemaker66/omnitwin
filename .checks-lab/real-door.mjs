// The one file that people's browsers get, in real engines: built as a release builds it, loaded by a page as Studio's
// first module loads it, with Studio's own reader of a room, over a platform that answers by the model's own rules.
// Run from the repository's root: node .checks-lab/real-door.mjs <engine>...
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, normalize } from "node:path";
import { pathToFileURL } from "node:url";

const root = process.cwd();
const web = createRequire(join(root, "packages/web/package.json"));
const playwright = web("@playwright/test");
const { build } = createRequire(web.resolve("vite"))("esbuild");
const at = (file) => join(root, "packages/studio-bridge", file);
const bundle = async (options) => (await build({ bundle: true, format: "esm", target: "es2022", write: false, logLevel: "warning", ...options })).outputFiles[0].text;
const platform = await import(`data:text/javascript;base64,${Buffer.from(await bundle({
  platform: "node", stdin: { resolveDir: at("src/model/protocol"), contents: 'export { handle, currentOf, serverWith } from "./server.ts"; export { documentOf, piece, PLAN, planOf } from "./made-up.ts";' },
})).toString("base64")}`);
const signOut = await bundle({ entryPoints: [at("src/sign-out.ts")] });
const { moduleFor, settingsFrom } = await import(pathToFileURL(at("scripts/build.mjs")).href);
const { handle, currentOf, serverWith, documentOf, piece, PLAN, planOf } = platform;

let server = null;
let answers = true;
let asked = [];
const twoTables = (kind) => documentOf(...[1, 5].map((place) => piece(place, { assetDefinitionId: kind })));
const stored = () => { const { revision, document } = currentOf(server.plans[PLAN]); return [revision, document.room.pieces[0]?.positionX]; };

const api = createServer((request, response) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("end", () => {
    // A page with no storage is one of no origin too, and says "null".
    const cors = { "access-control-allow-origin": request.headers.origin ?? "*", "access-control-allow-credentials": "true", vary: "Origin" };
    if (request.method === "OPTIONS") {
      response.writeHead(204, { ...cors, "access-control-allow-methods": "GET, POST, PUT", "access-control-allow-headers": request.headers["access-control-request-headers"] ?? "" });
      response.end();
      return;
    }
    asked.push(`${request.method} ${request.url}`);
    if (!answers) return;
    const auth = { token: request.headers.authorization?.replace(/^Bearer /u, "") ?? null, claimSecret: request.headers["x-plan-claim-secret"] ?? null };
    const [, , ref, what] = request.url.split("/").map(decodeURIComponent);
    const wanted = request.method === "PUT"
      ? { what: "save", ref, auth, saveId: request.headers["idempotency-key"], body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }
      : { what: what === "state" ? "state" : "load", ref, auth };
    const { server: next, answer } = handle(server, wanted, "a browser", new Date().toISOString());
    server = next;
    if (answer.kind !== "response") { response.destroy(); return; }
    response.writeHead(answer.status, { ...cors, "content-type": "application/json; charset=utf-8" });
    response.end(JSON.stringify(answer.json));
  });
});
const listen = (one) => new Promise((ready) => { one.listen(0, "127.0.0.1", () => { ready(`http://127.0.0.1:${String(one.address().port)}`); }); });
const apiAt = await listen(api);
const signInKey = `pk_test_${Buffer.from("clerk.venue.example$").toString("base64")}`;
const bridge = await moduleFor(settingsFrom({ VITE_API_URL: apiAt, VITE_CLERK_PUBLISHABLE_KEY: signInKey }));

// As Studio's first module is to be: the bridge first, and Studio's own code only once the plan is there.
const FIRST = `
  const { open } = await import("./bridge/venviewer-bridge.js");
  const link = await import("./plan-link.js");
  const ref = new URLSearchParams(location.search).get("plan");
  const outcome = await open({ ref, page: "3d", decode: (record) => link.decode(record), version: "lab" });
  const move = (to) => { const room = JSON.parse(outcome.plan.store.read("room")); room.objects[0].positionX = to; outcome.plan.store.write("room", JSON.stringify(room)); };
  const says = () => { const { words, keptOn } = outcome.plan.status.get(); return [words, keptOn]; };
  const first = () => { const room = JSON.parse(outcome.plan.store.read("room")); return [link.decode(room)?.length ?? null, room.objects[0].positionX]; };
  Object.assign(globalThis, { outcome, move, says, first });
  document.title = "open";
`;
const TYPES = { js: "text/javascript", json: "application/json", html: "text/html" };
const pages = createServer((request, response) => {
  const path = new URL(request.url, "http://x").pathname;
  // A page of no origin asks for a module as for anything of another's.
  const send = (type, body) => { response.writeHead(200, { "content-type": type, "access-control-allow-origin": "*" }); response.end(body); };
  if (path === "/studio/") { send("text/html", `<!doctype html><title>waits</title><button id="b">press</button><script type="module">${FIRST}</script>`); return; }
  if (path === "/studio/bridge/venviewer-bridge.js") { send("text/javascript", bridge); return; }
  if (path === "/sign-out.js") { send("text/javascript", signOut); return; }
  if (path === "/elsewhere") { send("text/html", "<!doctype html><title>elsewhere</title>"); return; }
  if (path === "/in-a-frame") { send("text/html", `<!doctype html><title>a frame</title><iframe sandbox="allow-scripts" src="/studio/?plan=${PLAN}"></iframe>`); return; }
  const file = normalize(join(root, "packages", path));
  if (!path.startsWith("/studio/") || !file.startsWith(join(root, "packages", "studio")) || !existsSync(file)) { response.writeHead(404); response.end(); return; }
  send(TYPES[file.split(".").at(-1)] ?? "application/octet-stream", readFileSync(file));
});
const origin = await listen(pages);
const address = `${origin}/studio/?plan=${PLAN}`;
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const until = async (what, ms = 10_000) => { const end = Date.now() + ms; while (!(await what())) { if (Date.now() > end) return false; await wait(100); } return true; };
const same = (found, wanted) => { const [a, b] = [JSON.stringify(found), JSON.stringify(wanted)]; if (a !== b) throw new Error(`found ${a}, wanted ${b}`); };

async function opened(context, to = address) {
  const page = await context.newPage();
  page.on("pageerror", (error) => { console.log(`    page error: ${error.message}`); });
  await page.goto(to);
  await page.waitForFunction(() => document.title === "open", null, { timeout: 25_000 });
  return page;
}
const settled = (page, want) => until(() => page.evaluate((words) => says()[0] === words, want), 20_000);

/** Somebody who is signed in, as the sign-in library tells a page. */
async function signedIn(context, person) {
  await context.addCookies([{ name: "__client_uat", value: "1766600000", url: origin }]);
  await context.route("https://clerk.venue.example/**", (route) => route.fulfill({
    contentType: "text/javascript", headers: { "access-control-allow-origin": "*" },
    body: `window.Clerk = { status: "loading", user: undefined, session: undefined, addListener: () => () => {}, load() { Object.assign(this, { status: "ready", user: { id: ${JSON.stringify(person)} }, session: { getToken: async () => ${JSON.stringify(`token of ${person}`)} } }); return Promise.resolve(); } };`,
  }));
}

const CASES = {
  "a plan with nobody signed in: it opens, a change is saved, and with no connection it opens again from this device": async ({ context }) => {
    const page = await opened(context);
    same([await page.evaluate(() => first()), await page.evaluate(() => says())], [[2, 0], ["Saved", "device"]]);
    await page.evaluate(() => move(3));
    same([await until(() => stored()[0] === 2), stored(), await settled(page, "Saved")], [true, [2, 3], true]);
    answers = false;
    await page.reload();
    await page.waitForFunction(() => document.title === "open", null, { timeout: 25_000 });
    same([await page.evaluate(() => first()), await page.evaluate(() => outcome.kind)], [[2, 3], "plan"]);
    await page.evaluate(() => move(4));
    same(await settled(page, "Offline: kept on this device"), true);
    answers = true;
    same([await until(() => stored()[0] === 3, 70_000), stored(), await settled(page, "Saved")], [true, [3, 4], true]);
  },
  "somebody signed in: their own plan opens, is saved, and goes from this device with their sign-out": async ({ context }) => {
    await signedIn(context, "anna");
    server = serverWith([planOf(twoTables(kind), { owner: "anna" })]);
    const page = await opened(context);
    await page.evaluate(() => move(2));
    same([await until(() => stored()[0] === 2), await settled(page, "Saved")], [true, true]);
    await page.goto(`${origin}/elsewhere`);
    same(await page.evaluate(() => Object.keys(localStorage).some((key) => key.includes("anna/"))), true);
    const told = await page.evaluate(async () => { const { heldForPerson, removeCleanCopiesOf } = await import("/sign-out.js"); return [heldForPerson("anna"), removeCleanCopiesOf("anna"), Object.keys(localStorage).filter((key) => key.includes("anna/"))]; });
    same(told, [[], { removed: 1, kept: [] }, []]);
  },
  "somebody else's plan: they are told so, and nothing of Studio's is given": async ({ context }) => {
    await signedIn(context, "ben");
    server = serverWith([planOf(twoTables(kind), { owner: "anna" })]);
    const page = await opened(context);
    same(await page.evaluate(() => [outcome.kind, outcome.code, outcome.plan]), ["no-access", "not-yours", null]);
  },
  "a page that its browser gives no storage at all: the plan opens, says that only this tab has the work, and saves it": async ({ context }) => {
    const page = await context.newPage();
    page.on("pageerror", (error) => { console.log(`    page error: ${error.message}`); });
    await page.goto(`${origin}/in-a-frame`);
    const frame = () => page.frames().find((one) => one.url().includes("/studio/"));
    const refused = await frame().evaluate(() => { try { return typeof localStorage; } catch (error) { return error.name; } });
    same([refused, await until(() => frame().evaluate(() => document.title === "open").catch(() => false), 25_000)], ["SecurityError", true]);
    same(await frame().evaluate(() => [first(), says()]), [[2, 0], ["Saved", "tab"]]);
    answers = false;
    await frame().evaluate(() => move(5));
    same(await until(() => frame().evaluate(() => says()[0] === "Offline: kept in this tab"), 20_000), true);
    answers = true;
    same([await until(() => stored()[0] === 2, 70_000), stored()], [true, [2, 5]]);
  },
  "nothing comes back and this device has no copy: it says so, and trying again opens the plan": async ({ context }) => {
    answers = false;
    const page = await opened(context);
    same(await page.evaluate(() => [outcome.kind, outcome.plan, outcome.actions.map(({ id }) => id), outcome.words.length > 0]), ["unreachable", null, ["retry"], true]);
    answers = true;
    await page.evaluate(() => { document.title = "over"; void outcome.act("retry"); });
    same(await until(() => page.evaluate(() => document.title === "open" && outcome.kind === "plan").catch(() => false), 20_000), true);
  },
  "two tabs: what is done in one stands in the other, and one of them saves": async ({ context }) => {
    const [one, two] = [await opened(context), await opened(context)];
    await two.evaluate(() => move(6));
    same([await until(() => stored()[1] === 6, 20_000), await settled(two, "Saved")], [true, true]);
    const came = await until(() => one.evaluate(() => first()[1] === 6), 5_000);
    console.log(`    the other tab: ${came ? "has it" : "has not"}; ${asked.filter((what) => what.startsWith("PUT")).length} save(s)`);
    same([came, stored()], [true, [2, 6]]);
  },
};

/** The kind of table, by Studio's own list. */
let kind = null;
const results = [];
let wrong = 0;
for (const engine of process.argv.slice(2)) {
  const browser = await playwright[engine].launch();
  console.log(`== ${engine} ${browser.version()}`);
  if (kind === null) {
    const page = await browser.newPage();
    await page.goto(`${origin}/elsewhere`);
    kind = await page.evaluate(async () => (await import("/studio/plan-link.js")).catalogue["round-table-6ft"].id);
    await page.close();
  }
  for (const [name, run] of Object.entries(CASES)) {
    [server, answers, asked] = [serverWith([planOf(twoTables(kind), { owner: null })]), true, []];
    const context = await browser.newContext();
    try {
      await Promise.race([run({ context, engine }), wait(150_000).then(() => { throw new Error("over two and a half minutes"); })]);
      console.log(`  ok   ${name}`);
      results.push({ engine, name, ok: true });
    } catch (error) {
      // Playwright's own WebKit on Linux tells no page of another's write (real-browsers.mjs says how that was found out).
      if (engine === "webkit" && name.startsWith("two tabs")) { console.log(`  KNOWN of this engine: ${name}`); await context.close().catch(() => undefined); continue; }
      wrong += 1;
      console.log(`  NOT  ${name}\n       ${String(error.message).slice(0, 900)}\n       asked: ${asked.slice(-8).join(", ")}`);
      results.push({ engine, name, ok: false, why: String(error.message).slice(0, 900) });
    }
    await context.close().catch(() => undefined);
  }
  await browser.close();
}
if (process.env.LAB_OUT !== undefined) writeFileSync(join(process.env.LAB_OUT, "real-door.json"), JSON.stringify(results, null, 1));
for (const one of [pages, api]) { one.closeAllConnections(); one.close(); }
console.log(wrong === 0 ? "all right" : `${String(wrong)} wrong`);
process.exit(wrong === 0 ? 0 : 1);
