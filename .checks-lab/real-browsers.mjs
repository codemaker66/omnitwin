// The browser half in three real engines, over two made-up servers on this runner: the page's own, and one of another
// origin that answers as the API does. Run from the repository's root: node .checks-lab/real-browsers.mjs <engine>...
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

const web = createRequire(join(process.cwd(), "packages/web/package.json"));
const playwright = web("@playwright/test");
const { build } = createRequire(web.resolve("vite"))("esbuild");
const built = await build({ entryPoints: [".checks-lab/page-entry.ts"], bundle: true, format: "iife", target: "es2022", write: false, logLevel: "warning" });
const script = built.outputFiles[0].text;
console.log(`the half with what it needs: ${String(script.length)} characters, not shortened`);

const PLAN = "11111111-1111-4111-8111-111111111111";
const SAVE = "22222222-2222-4222-8222-222222222222";
const asked = [];
const seen = (what) => asked.filter((one) => what(one));
let maxAge = 7200;
let origin = "";

const pages = createServer((request, response) => {
  if (request.url === "/half.js") { response.writeHead(200, { "content-type": "text/javascript" }); response.end(script); return; }
  if (request.url === "/favicon.ico") { response.writeHead(204); response.end(); return; }
  response.writeHead(200, { "content-type": "text/html", "set-cookie": "a_cookie=1; Path=/" });
  response.end(`<!doctype html><title>A page</title><button id="b">press</button><script src="/half.js"></script>`);
});
const api = createServer((request, response) => {
  const chunks = [];
  request.on("data", (chunk) => chunks.push(chunk));
  request.on("aborted", () => { asked.push({ method: `${request.method} aborted`, url: request.url, headers: {} }); });
  request.on("end", () => {
    asked.push({ method: request.method, url: request.url, headers: request.headers, body: Buffer.concat(chunks).toString("utf8"), at: Date.now() });
    // As @fastify/cors answers with the API's settings: any header that is asked for, and the origins it knows.
    const cors = { "access-control-allow-origin": origin, "access-control-allow-credentials": "true", vary: "Origin" };
    if (request.method === "OPTIONS") {
      response.writeHead(204, { ...cors, "access-control-allow-methods": "GET, HEAD, POST, PUT, PATCH, DELETE, OPTIONS", "access-control-allow-headers": request.headers["access-control-request-headers"] ?? "", "access-control-max-age": String(maxAge) });
      response.end();
      return;
    }
    if (request.url.includes("redirected")) { response.writeHead(302, { ...cors, location: "/plans/elsewhere" }); response.end(); return; }
    if (request.url.includes("silent")) return;
    if (request.url.includes("html")) { response.writeHead(200, { ...cors, "content-type": "text/html" }); response.end("<p>hello</p>"); return; }
    if (request.url.includes("cut")) { response.writeHead(200, { ...cors, "content-type": "application/json", "content-length": "400" }); response.write('{"data":{"a'); setTimeout(() => response.destroy(), 50); return; }
    if (request.url.includes("refused")) { response.writeHead(409, { ...cors, "content-type": "application/json; charset=utf-8" }); response.end('{"code":"REVISION_CONFLICT"}'); return; }
    response.writeHead(200, { ...cors, "content-type": "application/json; charset=utf-8" });
    response.end('{"data":{"ok":true}}');
  });
});
const listen = (server) => new Promise((ready) => { server.listen(0, "127.0.0.1", () => { ready(`http://127.0.0.1:${String(server.address().port)}`); }); });
origin = await listen(pages);
const apiAt = await listen(api);
const address = `${origin}/studio/index.html?api=${encodeURIComponent(apiAt)}&plan=ABC234&view=room`;
const wait = (ms) => new Promise((done) => { setTimeout(done, ms); });
const until = async (what, ms = 5_000) => { const end = Date.now() + ms; while (!(await what())) { if (Date.now() > end) return false; await wait(50); } return true; };

const results = [];
const same = (found, wanted) => { const [a, b] = [JSON.stringify(found), JSON.stringify(wanted)]; if (a !== b) throw new Error(`found ${a}, wanted ${b}`); };

const CASES = {
  "the storages: kept, read, found by how they begin, and full by this engine's own name": async ({ context }) => {
    const page = await open(context);
    same(await page.evaluate(() => {
      const { device } = window.half;
      device.set("local", "vv:a", "1"); device.set("tab", "vv:b", "2");
      return [device.get("local", "vv:a"), device.get("tab", "vv:a"), device.keys("local", "vv:"), device.keys("tab", "vv:")];
    }), ["1", null, ["vv:a"], ["vv:b"]]);
    const full = await page.evaluate(() => {
      const { device } = window.half;
      const large = "x".repeat(1_000_000);
      for (let at = 0; at < 40; at += 1) {
        try { device.set("local", `fill ${String(at)}`, large); } catch (error) {
          let name = "";
          try { localStorage.setItem("again", large); } catch (own) { name = own.name; }
          return [error.name, error.failure, at > 1, name, device.get("local", "vv:a")];
        }
      }
      return "never full";
    });
    console.log(`    full: ${JSON.stringify(full)}`);
    same(full.slice(1, 3), ["full", true]);
    same(full[4], "1");
  },
  "another tab's write is heard, and this tab's own is not": async ({ context }) => {
    const [one, two] = [await open(context), await open(context)];
    // A plain page's own listener beside the bridge's: when neither hears it, it is the engine that did not tell.
    const listen = (page) => page.evaluate(() => { window.heard = []; window.plain = []; window.addEventListener("storage", ({ key }) => { window.plain.push(key); }); window.half.device.onOtherTab((key) => { window.heard.push(key); }); });
    const [third] = await Promise.all([context.waitForEvent("page"), one.evaluate(() => { window.open(location.href); })]);
    await third.waitForFunction(() => window.half !== undefined);
    for (const page of [one, two, third]) await listen(page);
    await one.evaluate(() => { window.half.device.set("local", "from one", "1"); window.half.device.set("tab", "of the tab", "1"); });
    const came = await until(() => two.evaluate(() => window.heard.length > 0));
    await wait(300);
    const told = await Promise.all([one, two, third].map((page) => page.evaluate(() => [window.heard, window.plain, localStorage.getItem("from one"), document.visibilityState])));
    console.log(`    bridge, plain listener, what it reads, seen: ${JSON.stringify(told)}`);
    same([came, told[0][0], told[1][0]], [true, [], ["from one"]]);
    await one.evaluate(() => { localStorage.clear(); });
    same(await until(() => two.evaluate(() => window.heard.length > 1)), true);
    same(await two.evaluate(() => window.heard[1]), null);
  },
  "one tab has the lock, and the next has it when that one is closed": async ({ context }) => {
    const [one, two] = [await open(context), await open(context)];
    const hold = (page) => page.evaluate(() => { window.has = 0; window.stop = window.half.lock.hold("a plan", (has) => { window.has += has ? 1 : -1; }, false); return window.half.lock.available; });
    same([await hold(one), await until(() => one.evaluate(() => window.has === 1)), await hold(two)], [true, true, true]);
    await wait(300);
    same(await two.evaluate(() => window.has), 0);
    await one.close();
    same(await until(() => two.evaluate(() => window.has === 1)), true);
    const three = await open(context);
    await hold(three);
    await three.evaluate(() => { window.stop(); });
    await two.evaluate(() => { window.stop(); });
    await wait(300);
    same([await two.evaluate(() => window.has), await three.evaluate(() => window.has)], [1, 0]);
    const four = await open(context);
    await hold(four);
    same(await until(() => four.evaluate(() => window.has === 1)), true);
  },
  "a tab that takes it from the one that has it has it at once, and the other is told, waits, and has it back": async ({ context }) => {
    const [one, two] = [await open(context), await open(context)];
    const hold = (page, take) => page.evaluate((how) => { window.told ??= []; window.stop = window.half.lock.hold("a plan", (has) => { window.told.push(has); }, how); }, take);
    const told = (page) => page.evaluate(() => window.told);
    await hold(one, false);
    same(await until(() => one.evaluate(() => window.told.length === 1)), true);
    await hold(two, true);
    same(await until(() => two.evaluate(() => window.told.length === 1)), true);
    same(await until(() => one.evaluate(() => window.told.length === 2)), true);
    await wait(1500);
    same([await told(one), await told(two)], [[true, false], [true]]);
    await two.evaluate(() => { window.stop(); });
    same(await until(() => one.evaluate(() => window.told.length === 3)), true);
    same([await told(one), await told(two)], [[true, false, true], [true]]);
  },
  "a request says what it must and no more, and every kind of answer is told apart": async ({ context }) => {
    const page = await open(context);
    asked.length = 0;
    const answers = await page.evaluate(async ([plan, save]) => {
      const { network } = window.half;
      const [person, maker] = [{ token: "a token", claimSecret: null }, { token: null, claimSecret: "a secret" }];
      const said = [];
      said.push(await network.load(plan, maker, 5000));
      said.push(await network.save(plan, save, { document: "é" }, person, 5000));
      said.push(await network.load("redirected", person, 5000));
      said.push(await network.load("html", person, 5000));
      said.push(await network.load("cut", person, 5000));
      said.push(await network.load("refused", person, 5000));
      const from = performance.now();
      said.push(await network.load("silent", person, 700));
      const took = performance.now() - from;
      said.push(took >= 650 && took < 2500);
      return said;
    }, [PLAN, SAVE]);
    console.log(`    ${JSON.stringify(answers)}`);
    same(answers, [
      { kind: "response", status: 200, isJson: true, json: { data: { ok: true } } }, { kind: "response", status: 200, isJson: true, json: { data: { ok: true } } },
      { kind: "response", status: 0, isJson: false, json: null }, { kind: "response", status: 200, isJson: false, json: null }, answers[4],
      { kind: "response", status: 409, isJson: true, json: { code: "REVISION_CONFLICT" } }, { kind: "none", why: "timeout" }, true,
    ]);
    // Cut short is no answer that says anything, whichever of the two ways the engine tells it.
    same(answers[4].isJson === true, false);
    same(seen(({ url }) => url.includes("elsewhere")).length, 0);
    const real = seen(({ method }) => method === "GET" || method === "PUT");
    same(real.map(({ headers }) => [headers.cookie ?? null, headers.referer ?? null]).flat().filter((one) => one !== null), []);
    same([real[0].headers["x-plan-claim-secret"], real[0].headers.authorization ?? null], ["a secret", null]);
    same([real[1].headers["idempotency-key"], real[1].headers.authorization, real[1].headers["x-plan-claim-secret"] ?? null, real[1].body], [SAVE, "Bearer a token", null, '{"document":"é"}']);
    same(asked.some(({ url }) => decodeURIComponent(url).includes("secret") || url.includes("view=")), false);
  },
  "a save sent as the page goes arrives without it": async ({ context }) => {
    // Twice: with the browser's leave from the API still good, as after an earlier save, and with none.
    for (const known of [true, false]) {
      maxAge = known ? 7200 : 0;
      const page = await open(context);
      const plan = known ? PLAN : PLAN.replace(/^1/u, "9");
      if (known) await page.evaluate(([one, save]) => window.half.network.save(one, save, { document: "first" }, { token: "a token", claimSecret: null }, 5000), [plan, SAVE]);
      asked.length = 0;
      await page.evaluate(([one, save]) => {
        window.half.page.on("hidden", () => { void window.half.network.save(one, save, { document: "last" }, { token: "a token", claimSecret: null }, 10000); });
      }, [plan, SAVE]);
      await page.goto(`${origin}/another-page`);
      const came = await until(() => seen(({ method, body }) => method === "PUT" && body.includes("last")).length > 0, 4_000);
      console.log(`    ${known ? "with" : "without"} the API's leave at hand: ${came ? "it arrived" : "IT DID NOT ARRIVE"}; keepalive asked: ${asked.map(({ method }) => method).join(" ")}`);
      results.push({ measure: `a save as the page goes, ${known ? "leave at hand" : "no leave"}`, came });
      if (known) same(came, true);
      await page.close();
    }
    maxAge = 7200;
  },
  "the larger store keeps what it says it kept, over a reload, and opens again after it was closed": async ({ context }) => {
    const page = await open(context);
    const text = "é".repeat(1_500_000);
    await page.evaluate(async (large) => { const { large: store } = window.half; await store.put("vv:a", large); await store.put("vv:b", "2"); await store.put("other", "3"); }, text);
    await page.reload();
    same(await page.evaluate(async (large) => { const { large: store } = window.half; return [(await store.get("vv:a")) === large, await store.get("nothing"), await store.keys("vv:")]; }, text), [true, null, ["vv:a", "vv:b"]]);
    // Another page takes the whole database away, as clearing a site's data does: the next call has a new one.
    const other = await open(context);
    same(await other.evaluate(() => new Promise((done) => { const request = indexedDB.deleteDatabase("venviewer-bridge"); request.onsuccess = () => done("gone"); request.onerror = () => done("error"); request.onblocked = () => done("blocked"); })), "gone");
    same(await page.evaluate(async () => { const { large: store } = window.half; const none = await store.get("vv:b"); await store.put("vv:b", "4"); const again = await store.get("vv:b"); await store.remove("vv:b"); return [none, again, await store.get("vv:b")]; }), [null, "4", null]);
  },
  "a page asks before it goes only while it is told to, and leaves for where it is sent": async ({ context }) => {
    const page = await open(context);
    const asks = [];
    page.on("dialog", (dialog) => { asks.push(dialog.type()); void dialog.accept(); });
    // Without a press on the page no engine asks, whatever the page wants.
    await page.click("#b");
    await page.evaluate(() => { window.half.page.askBeforeLeaving(true); window.half.page.askBeforeLeaving(false); });
    await page.goto(address);
    same(asks, []);
    await page.click("#b");
    await page.evaluate(() => { window.half.page.askBeforeLeaving(true); });
    await page.goto(address);
    same(asks, ["beforeunload"]);
    await page.evaluate((plan) => { window.half.page.go({ kind: "plan", ref: plan }); }, PLAN);
    same(await until(() => page.url().includes(PLAN)), true);
    same(new URL(page.url()).searchParams.get("view"), "room");
    await page.waitForFunction(() => window.half !== undefined);
    await page.evaluate(() => { window.mark = 1; window.half.page.reload(); });
    same(await until(() => page.evaluate(() => window.half !== undefined && window.mark === undefined).catch(() => false)), true);
    await page.evaluate(() => { window.half.page.go({ kind: "sign-in" }); });
    same(await until(() => page.url().includes("/login?returnTo=%2Fstudio")), true);
  },
  "off the line and on it again, and back by the browser's own button": async ({ context }) => {
    const page = await open(context);
    await page.evaluate(() => { window.heard = []; for (const what of ["online", "offline", "hidden", "restored"]) window.half.page.on(what, () => { window.heard.push(what); }); });
    await context.setOffline(true);
    same(await until(() => page.evaluate(() => window.heard.includes("offline") && !window.half.page.online())), true);
    same(await page.evaluate((plan) => window.half.network.load(plan, { token: null, claimSecret: null }, 3000), PLAN), { kind: "none", why: "failed" });
    await context.setOffline(false);
    same(await until(() => page.evaluate(() => window.heard.includes("online") && window.half.page.online())), true);
    await page.goto(`${origin}/another-page`);
    await page.goBack();
    await page.waitForFunction(() => window.half !== undefined);
    const heard = await page.evaluate(() => window.heard ?? null);
    console.log(`    back again: ${heard === null ? "the page was made anew" : JSON.stringify(heard)}`);
    if (heard !== null) same(heard.slice(-2), ["hidden", "restored"]);
  },
  "a secret is random, kept, and gives the plan its id": async ({ context }) => {
    const page = await open(context);
    const [id, kept, secret, second] = await page.evaluate(() => { const { claims } = window.half; const planId = claims.newPlanId(); return [planId, claims.keepFor(planId), claims.forPlan(planId), claims.newPlanId()]; });
    same([/^[0-9a-f]{8}-[0-9a-f]{4}-8[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(id), kept, /^[0-9a-f]{64}$/u.test(secret), id !== second], [true, true, true, true]);
    await page.reload();
    same(await page.evaluate((planId) => window.half.claims.forPlan(planId), id), secret);
  },
};

async function open(context) {
  const page = await context.newPage();
  page.on("pageerror", (error) => { console.log(`    page error: ${error.message}`); });
  await page.goto(address);
  await page.waitForFunction(() => window.half !== undefined);
  return page;
}

let wrong = 0;
for (const engine of process.argv.slice(2)) {
  const browser = await playwright[engine].launch();
  console.log(`== ${engine} ${browser.version()}`);
  for (const [name, run] of Object.entries(CASES)) {
    const context = await browser.newContext();
    try {
      await Promise.race([run({ context, engine }), wait(60_000).then(() => { throw new Error("over a minute"); })]);
      console.log(`  ok   ${name}`);
      results.push({ engine, name, ok: true });
    } catch (error) {
      // Playwright's own WebKit on Linux tells no page of another's write, a plain listener's neither. Real Safari does (measured on a Mac).
      if (engine === "webkit" && name.startsWith("another tab's write is heard")) { console.log(`  KNOWN of this engine: ${name}`); await context.close().catch(() => undefined); continue; }
      wrong += 1;
      console.log(`  NOT  ${name}\n       ${String(error.message).slice(0, 900)}`);
      results.push({ engine, name, ok: false, why: String(error.message).slice(0, 900) });
    }
    await context.close().catch(() => undefined);
  }
  await browser.close();
}
if (process.env.LAB_OUT !== undefined) writeFileSync(join(process.env.LAB_OUT, "real-browsers.json"), JSON.stringify(results, null, 1));
pages.close();
api.closeAllConnections();
api.close();
console.log(wrong === 0 ? "all right" : `${String(wrong)} wrong`);
process.exit(wrong === 0 ? 0 : 1);
