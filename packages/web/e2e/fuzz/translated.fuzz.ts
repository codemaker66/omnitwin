import { expect, test } from "@playwright/test";
import type * as TranslatedPages from "../../src/test/fuzz/translated-pages.js";
import { WEB_ORIGIN } from "../journeys/support/addresses.js";

// ---------------------------------------------------------------------------
// Random pages, each translated the way its browser does it, while React goes
// on changing them (src/test/fuzz/translated-pages.ts): no word of React's may
// be missing or out of date, whatever the browser did to the line it is in.
//
//   pnpm --filter @omnitwin/web exec playwright install chromium firefox webkit   (once)
//   pnpm --filter @omnitwin/web exec playwright test -c playwright.fuzz.config.ts -g "translated pages"
//   (FUZZ_SEED=7 repeats a run, FUZZ_PAGES=5000 tries more)
//
// It needs the web server, which the configuration starts, and no stack.
// ---------------------------------------------------------------------------

const SEED = Number(process.env["FUZZ_SEED"] ?? Date.now() % 1_000_000);
const PAGES = Number(process.env["FUZZ_PAGES"] ?? 1_500);

for (const [name, groups] of [
  ["chromium", [["font", "font first"], ["font then"]]],
  ["webkit", [["parts", "sentence"]]],
  ["firefox", [["own texts"]]],
] as const) {
  test(`translated pages in ${name}`, async ({ playwright }) => {
    const browser = await playwright[name].launch();
    const page = await browser.newPage();
    const lost: string[] = [];
    page.on("pageerror", (error) => { lost.push(error.message); });
    // An empty page of the web server's own origin, so that it can load the module and nothing else is in the way.
    await page.route(`${WEB_ORIGIN}/random-pages`, (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Random pages</title>" }));
    await page.goto(`${WEB_ORIGIN}/random-pages`);
    for (const ways of groups) {
      const found = await page.evaluate(async ([seed, pages, some]) => {
        const address: string = "/src/test/fuzz/translated-pages.ts";
        const { tryRandomPages } = await (import(address) as Promise<typeof TranslatedPages>);
        return tryRandomPages(seed, pages, some);
      }, [SEED, PAGES, ways] as const);
      process.stdout.write(`${name}, ${ways.join(" and ")}, seed ${String(SEED)}: ${String(PAGES)} pages, ${String(found.translations)} translations, ${String(found.asDrawn)} lines as drawn, ${String(found.asLeft)} as the browser left them, ${String(found.wrong.length)} wrong\n`);
      expect(found.wrong).toEqual([]);
      // A run in which nothing was translated, or nothing ever put back, would have tried nothing.
      expect(Math.min(found.translations, found.asDrawn, found.asLeft)).toBeGreaterThan(PAGES);
    }
    expect(lost).toEqual([]);
    await browser.close();
  });
}
