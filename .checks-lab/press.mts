// A press on a Plan link leads away. Does the older planner's code go out with it on the way to Studio? The page's own inline script
// in a real browser, as it was before and as it is now.
//   node --import tsx press.mts <packages/web, absolute> [tries]
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";
const web = process.argv[2]!, all = Number(process.argv[3] ?? 5);
const { chromium } = createRequire(`${web}/package.json`)("@playwright/test");
const { plannerRoutePreloadScript } = await import(pathToFileURL(`${web}/src/lib/home-route-preload-plugin.ts`).href);
const now: string = plannerRoutePreloadScript({ modules: ["assets/EditorPage-abc.js"], styles: [] }, "/");
const before = now.replace("unlessInStudio(prefetch, true)", "unlessInStudio(prefetch)");
if (before === now) throw new Error("the script has changed: nothing to hold it against");
const browser = await chromium.launch();
const counted: Record<string, number> = {};
for (const [which, script, says, waits, tries] of [["before", before, "open", 60, all], ["before", before, "open", 400, all], ["now", now, "open", 60, all], ["now", now, "open", 400, all], ["now", now, "closed", 30, 5]] as const) {
  const front = `<!doctype html><title>front</title><script>${script}</script><a href="/plan?space=grand-hall" style="font-size:40px" onpointerdown="__vvPlannerPrefetch()">Plan Grand Hall</a>`;
  let fetched = 0;
  for (let n = 0; n < tries; n += 1) {
    const context = await browser.newContext();
    await context.route((url: URL) => url.hostname === "stand.test", async (route: any) => {
      const { pathname } = new URL(route.request().url());
      if (pathname === "/studio/state.json") { await new Promise((done) => setTimeout(done, waits)); await route.fulfill({ json: { studio: says } }).catch(() => undefined); return; }
      const [contentType, body] = pathname === "/" ? ["text/html", front] : pathname === "/plan" ? ["text/html", "<!doctype html><h1>The planner's address</h1>"] : ["text/javascript", ""];
      await route.fulfill({ contentType, body }).catch(() => undefined);
    });
    const page = await context.newPage();
    let code = 0;
    page.on("request", (request: any) => { if (request.url().includes("EditorPage")) code += 1; });
    await page.goto("http://stand.test/");
    // Where the site says no, somebody who only reaches for the link and stays has the files brought.
    if (says === "closed") await page.evaluate(() => { (window as any).__vvPlannerPrefetch(); });
    else { await page.getByRole("link").click(); await page.getByRole("heading").waitFor(); }
    await page.waitForTimeout(150);
    fetched += code > 0 ? 1 : 0;
    await context.close();
  }
  counted[`${which} ${says}`] = (counted[`${which} ${says}`] ?? 0) + fetched;
  console.log(`${which}, the site says ${says} after ${waits} ms: the code went out in ${fetched} of ${tries}`);
}
await browser.close();
const right = (counted["before open"] ?? 0) > 0 && counted["now open"] === 0 && counted["now closed"] === 5;
console.log(right ? "right" : "WRONG"); process.exit(right ? 0 : 1);
