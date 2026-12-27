// The kit as it is handed over, in real engines: packed on this machine, loaded by a page as a plain module with nothing
// else installed, with the page's own two storages listened to. Run from the repository's root:
//   node .checks-lab/kit-page.mjs <packed folder> <engine>...
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { existsSync, readFileSync } from "node:fs";
import { join, normalize } from "node:path";

const root = process.cwd();
const [folder, ...engines] = process.argv.slice(2);
const playwright = createRequire(process.env.KIT_WEB ?? join(root, "packages/web/package.json"))("@playwright/test");
const TYPES = { js: "text/javascript", json: "application/json" };
const asked = [];
const pages = createServer((request, response) => {
  const path = new URL(request.url, "http://x").pathname;
  asked.push(path);
  const file = path.startsWith("/kit/") ? normalize(join(folder, path.slice(5))) : normalize(join(root, "packages/studio", path));
  const ours = path === "/" || existsSync(file);
  response.writeHead(ours ? 200 : 404, { "content-type": path === "/" ? "text/html" : TYPES[file.split(".").at(-1)] ?? "application/octet-stream" });
  response.end(path === "/" ? "<!doctype html><title>a page</title>" : ours ? readFileSync(file) : "");
});
const origin = await new Promise((ready) => { pages.listen(0, "127.0.0.1", () => { ready(`http://127.0.0.1:${pages.address().port}`); }); });
const same = (found, wanted) => { const [a, b] = [JSON.stringify(found), JSON.stringify(wanted)]; if (a !== b) throw new Error(`found ${a}, wanted ${b}`); };

/** In the page: a plan is served and opened with Studio's own reader. */
const START = async ([name, as, readOnly]) => {
  const { control, open, checks, proposed } = await import("/kit/venviewer-bridge-fake.js");
  const { decode } = await import("/plan-link.js");
  const kit = control();
  kit.serve(await (await fetch(`/kit/fixtures/${name}.json`)).json(), as);
  kit.readOnly(readOnly);
  const outcome = await open({ ref: "event2", page: "3d", decode: (record) => decode(record), version: "lab" });
  Object.assign(globalThis, { kit, outcome, checks: { ...checks, ...proposed } });
  return [outcome.kind, outcome.plan?.status.get().words ?? null];
};
const CASES = {
  "a plan opens with Studio's own reader, a change is saved on the kit's clock, and the checks judge it": async (page) => {
    same(await page.evaluate(START, ["dinner", "owner", null]), ["plan", "Saved"]);
    same(await page.evaluate(async () => {
      const { store, status } = outcome.plan;
      const room = JSON.parse(store.read("room"));
      room.objects[0].positionX += 0.01;
      store.transaction("a nudge", (tx) => { tx.write("room", JSON.stringify({ ...room, rev: room.rev + 1 })); tx.write("groups", JSON.stringify({ version: 1, current: [[room.objects[0].id, room.objects[1].id]], prior: [] })); });
      const before = status.get().words;
      await kit.tick(5000);
      return [before, status.get().words, checks["K-ONE"](kit.report(), { change: "group with an entrance move" }), checks["K-ONE"](kit.report(), {}).ok];
    }), ["Saving", "Saved", { ok: true, lines: [] }, false]);
  },
  "a call on the page's own storage is heard in each of its forms, and what is not a plan's is let by": async (page) => {
    await page.evaluate(START, ["dinner", "owner", null]);
    same(await page.evaluate(() => {
      kit.forget();
      localStorage.setItem("vv:trades-hall:06:draft/x", "1");
      localStorage.getItem("vv:trades-hall:06:event");
      sessionStorage.removeItem("vv:hall-review:06:2:room");
      localStorage["vv:studio:layout-trial"] = "2";
      window.localStorage.setItem("another", "3");
      return [kit.report().rawStorage, localStorage.getItem("another"), localStorage.length > 0];
    }), [[
      { key: "vv:trades-hall:06:draft/", call: "write" }, { key: "vv:trades-hall:06:event", call: "read" }, { key: "vv:hall-review:06:2:", call: "remove" }, { key: "vv:studio:layout-trial", call: "write" },
    ], "3", true]);
  },
  "a call before open has answered is told of": async (page) => {
    same(await page.evaluate(async () => {
      const { control, open, checks } = await import("/kit/venviewer-bridge-fake.js");
      const kit = control();
      kit.serve(await (await fetch("/kit/fixtures/dinner.json")).json());
      localStorage.getItem("vv:trades-hall:06:event");
      await open({ ref: "event2", page: "3d", decode: (record) => record.objects });
      return checks["K-GATE"](kit.report(), { entryImported: "after" }).ok;
    }), false);
  },
  "a plan that Studio's reader refuses, and one that the platform keeps to somebody else": async (page) => {
    same(await page.evaluate(START, ["zero-scale", "owner", null]), ["refused", "View only: this plan cannot be shown exactly"]);
    same(await page.evaluate(async () => {
      const { control, open } = await import("/kit/venviewer-bridge-fake.js");
      const kit = control();
      kit.answer("no-access");
      const { kind, plan, words } = await open({ ref: "event2", page: "3d", decode: () => null });
      return [kind, plan, words.length > 0];
    }), ["no-access", null, true]);
  },
};

let wrong = 0;
for (const engine of engines) {
  const browser = await playwright[engine].launch();
  console.log(`== ${engine} ${browser.version()}`);
  for (const [name, run] of Object.entries(CASES)) {
    const context = await browser.newContext();
    const page = await context.newPage();
    page.on("pageerror", (error) => { console.log(`    page error: ${error.message}`); });
    asked.length = 0;
    try {
      await page.goto(origin);
      await run(page);
      const others = asked.filter((path) => path !== "/" && path !== "/favicon.ico" && !path.startsWith("/kit/") && !existsSync(join(root, "packages/studio", path)));
      same(others, []);
      console.log(`  ok   ${name}`);
    } catch (error) {
      wrong += 1;
      console.log(`  NOT  ${name}\n       ${String(error.message).split("\n")[0]}`);
    }
    await context.close();
  }
  await browser.close();
}
pages.close();
console.log(wrong === 0 ? "all right" : `${wrong} wrong`);
process.exit(wrong === 0 ? 0 : 1);
