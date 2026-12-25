import { mkdirSync, writeFileSync } from "node:fs";
import { expect, test, type Browser, type BrowserContext, type Page } from "@playwright/test";
import { dice, seedFrom } from "../../src/test/fuzz/seeded.js";
import { API_ORIGIN, WEB_ORIGIN } from "../journeys/support/addresses.js";
import { journeyStack, signIn, type JourneyPerson } from "../journeys/support/stack.js";

// Lab only. The same page twice, the same presses in both. One has its texts replaced after every step, as a browser's
// translation replaces them, but with the same words: whatever the two then say differently is what a translated page got wrong.

const SEED = Number(process.env["FUZZ_SEED"] ?? 1);
const STEPS = Number(process.env["TWIN_STEPS"] ?? 40);
const GROUPS = [
  { name: "twins visitor", as: null, pages: ["/", "/pricing", "/venues/trades-hall/rooms/grand-hall", "/captures"] },
  { name: "twins floor", as: "hallkeeper", pages: ["/hallkeeper/today", "/hallkeeper/rooms", "/diary"] },
  { name: "twins office", as: "admin", pages: ["/dashboard?view=enquiries", "/dashboard?view=pipeline", "/dashboard?view=proposals", "/dashboard?view=pricing", "/dashboard?view=team"] },
] as const;

interface Said { readonly words: readonly string[]; readonly focus: string; readonly dialogs: number; readonly lost: boolean }
interface Difference { readonly page: string; readonly steps: readonly string[]; readonly onlyUntranslated: string; readonly onlyTranslated: string; readonly focus: readonly [string, string] | null; readonly dialogs: readonly [number, number] | null; readonly lost: boolean }

const CANDIDATES = "a[href^='/'], button:not([disabled]), [role=tab], [role=button], summary, select, input, label, [role=option], [role=radio], [role=checkbox], [role=switch]";

/** A press may open another page whole. What is read or changed while the old one goes is done again in the new one. */
async function inThePage<T>(page: Page, act: () => Promise<T>): Promise<T> {
  for (let left = 8; ; left -= 1) {
    try { return await act(); } catch (error) {
      if (left === 0 || !/context was destroyed|because of a navigation|Cannot find context|no page yet/u.test(String(error))) throw error;
      await page.waitForLoadState("domcontentloaded").catch(() => undefined);
      await page.waitForTimeout(250);
    }
  }
}

/** How a translation exchanges words: one element for each text (Chrome, Edge), or, where texts stand side by side, one text for all of them: a new one (Safari) or the first of the page's own (Firefox). */
type Way = "font" | "new texts" | "own texts";
const WAY = process.env["TWIN_WAY"] ?? "font";

async function translateInKind(page: Page, how: Way): Promise<void> {
  await inThePage(page, () => page.evaluate((way) => {
    if (!document.querySelector("body")) throw new Error("no page yet");
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const texts: Text[] = [], done = new Set<Text>();
    while (walker.nextNode() !== null) if (walker.currentNode instanceof Text) texts.push(walker.currentNode);
    for (const text of texts) {
      const parent = text.parentElement;
      if (done.has(text) || parent === null || text.data.trim() === "" || parent.closest("script, style, noscript, font, svg, textarea, option, [translate='no'], .notranslate") !== null) continue;
      if (way === "font") {
        const tag: string = "font";
        const outer = document.createElement(tag), inner = document.createElement(tag);
        inner.textContent = text.data;
        outer.append(inner);
        text.replaceWith(outer);
        continue;
      }
      const beside: Text[] = [text];
      for (let next = text.nextSibling; next instanceof Text; next = next.nextSibling) beside.push(next);
      const after = beside.at(-1)?.nextSibling ?? null, words = beside.map((one) => one.data).join("");
      for (const one of beside) { one.remove(); done.add(one); }
      const stands = way === "own texts" ? text : document.createTextNode("");
      stands.data = words;
      // Not parent.insertBefore: that is the guard's own, and would tell it that React puts something here. No browser calls it.
      if (after === null) parent.append(stands); else (after as ChildNode).before(stands);
    }
  }, how));
}

async function said(page: Page): Promise<Said> {
  return inThePage(page, () => page.evaluate(() => {
    if (!document.querySelector("body")) throw new Error("no page yet");
    const at = document.activeElement;
    return {
      words: document.body.innerText.replaceAll(/([.,·:;!?%£()–—-])/gu, " $1 ").split(/\s+/u).filter((word) => word !== ""),
      focus: at === null ? "" : `${at.tagName.toLowerCase()} ${at.getAttribute("aria-label") ?? ""} ${(at.textContent ?? "").replaceAll(/\s+/gu, "").slice(0, 60)}`,
      dialogs: [...document.querySelectorAll("[role=dialog], [role=alertdialog], dialog[open], [role=menu], [role=listbox]")].filter((element) => element.getClientRects().length > 0).length,
      lost: document.querySelector("[data-testid^='error-boundary-']") !== null,
    };
  }));
}

/** Both at rest: neither has changed its words for 400 ms, or four seconds have gone. */
async function settled(pages: readonly [Page, Page]): Promise<readonly [Said, Said]> {
  const until = Date.now() + 4_000;
  let last: readonly [Said, Said] = [await said(pages[0]), await said(pages[1])];
  while (Date.now() < until) {
    await pages[0].waitForTimeout(400);
    const now: readonly [Said, Said] = [await said(pages[0]), await said(pages[1])];
    if (JSON.stringify(now) === JSON.stringify(last)) return now;
    last = now;
  }
  return last;
}

function onlyIn(some: readonly string[], others: readonly string[]): string {
  const left = new Map<string, number>();
  for (const word of others) left.set(word, (left.get(word) ?? 0) + 1);
  return some.filter((word) => { const count = left.get(word) ?? 0; if (count === 0) return true; left.set(word, count - 1); return false; }).join(" ").slice(0, 400);
}

async function names(page: Page): Promise<readonly string[]> {
  return inThePage(page, () => page.evaluate((selector) => [...document.querySelectorAll(selector)].filter((element) => {
    const box = element.getBoundingClientRect();
    return box.width > 2 && box.height > 2 && box.top >= 0 && box.left >= 0 && box.bottom <= window.innerHeight && box.right <= window.innerWidth;
  }).map((element) => (element.getAttribute("aria-label") ?? (element.textContent ?? "")).replaceAll(/\s+/gu, "").slice(0, 50)), CANDIDATES));
}

async function press(page: Page, index: number): Promise<void> {
  const spot = await inThePage(page, () => page.evaluate(([selector, at]) => {
    const element = [...document.querySelectorAll(selector)].filter((one) => {
      const box = one.getBoundingClientRect();
      return box.width > 2 && box.height > 2 && box.top >= 0 && box.left >= 0 && box.bottom <= window.innerHeight && box.right <= window.innerWidth;
    })[at];
    const box = element?.getBoundingClientRect();
    return box === undefined ? null : { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  }, [CANDIDATES, index] as const));
  if (spot !== null) await page.mouse.click(spot.x, spot.y);
}

async function aPage(browser: Browser, who: JourneyPerson | null, now: Date): Promise<readonly [BrowserContext, Page]> {
  const context = await browser.newContext({ baseURL: WEB_ORIGIN, serviceWorkers: "block", timezoneId: "Europe/London", viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
  // Only reading: a change is refused in both, so that neither has what the other wrote.
  await context.route(/.*/u, async (route) => {
    const request = route.request(), url = new URL(request.url());
    const reads = ["GET", "HEAD", "OPTIONS"].includes(request.method());
    if (url.origin === WEB_ORIGIN || (url.origin === API_ORIGIN && reads) || ["data:", "blob:"].includes(url.protocol)) await route.continue().catch(() => undefined);
    else await route.abort("connectionrefused").catch(() => undefined);
  });
  if (who !== null) await signIn(context, who, { metTheDiaryBefore: true });
  const page = await context.newPage();
  await page.clock.setFixedTime(now);
  return [context, page];
}

for (const group of GROUPS) {
  test(`${group.name} (seed ${String(SEED)})`, async ({ browser }) => {
    test.setTimeout(11 * 60_000);
    const stack = await journeyStack();
    const who = group.as === null ? null : stack.people[group.as];
    const differences: Difference[] = [];
    const errors: string[] = [], skipped: string[] = [], late: string[] = [];
    let compared = 0;
    const only = process.env["TWIN_PAGE"];
    const pages = group.pages.filter((page) => only === undefined || page === only);
    for (const [at, path] of pages.entries()) {
      const way: Way = WAY === "font" ? "font" : at % 2 === 0 ? "new texts" : "own texts";
      const roll = dice(SEED ^ seedFrom(`${group.name} ${path}`));
      const now = new Date();
      const [plainContext, plain] = await aPage(browser, who, now);
      const [otherContext, translated] = await aPage(browser, who, now);
      translated.on("pageerror", (error) => { errors.push(`${path}: ${error.message}`); });
      const steps: string[] = [];
      const open = async (): Promise<void> => {
        steps.length = 0;
        for (const page of [plain, translated]) {
          await page.goto(path, { waitUntil: "domcontentloaded", timeout: 60_000 });
          await page.waitForFunction(() => (document.getElementById("root")?.textContent ?? "").trim().length > 20, null, { timeout: 15_000 }).catch(() => undefined);
        }
        // Both have the same page before the first press, however long the slower one takes to open.
        const ready = Date.now() + 25_000;
        while (Date.now() < ready) {
          const [a, b] = await settled([plain, translated]);
          if (a.words.length > 25 && a.words.join(" ") === b.words.join(" ")) break;
        }
      };
      await open();
      const until = Date.now() + 80_000;
      for (let step = 0; step < STEPS && Date.now() < until; step += 1) {
        const before = [await said(plain), await said(translated)] as const;
        // What already differs untranslated (one read came later) says nothing about translation: only what differs besides counts.
        const already = [onlyIn(before[0].words, before[1].words), onlyIn(before[1].words, before[0].words)] as const;
        if (already[0] !== "" || already[1] !== "") skipped.push(`${path}: before the step, only plain "${already[0].slice(0, 200)}", only the other "${already[1].slice(0, 200)}"`);
        if (process.env["TWIN_CONTROL"] !== "1") await translateInKind(translated, way);
        const [here, there] = [await names(plain), await names(translated)];
        if (here.length === 0 || here.join("|") !== there.join("|")) { skipped.push(`${path}: the presses differ after ${JSON.stringify(steps.slice(-2))}: ${String(here.length)} and ${String(there.length)}, ${here.filter((name) => !there.includes(name)).join("|").slice(0, 200)} / ${there.filter((name) => !here.includes(name)).join("|").slice(0, 200)}`); await open(); continue; }
        if (roll.chance(0.15)) {
          const by = roll.pick([600, 600, -400]);
          steps.push(`scrolled by ${String(by)}`);
          for (const page of [plain, translated]) { await page.mouse.move(640, 450); await page.mouse.wheel(0, by); }
        } else if (roll.chance(0.2)) {
          const key = roll.pick(["ArrowRight", "ArrowLeft", "Escape", "Tab", "ArrowDown"]);
          steps.push(`pressed ${key}`);
          await plain.keyboard.press(key); await translated.keyboard.press(key);
        } else {
          const index = roll.between(0, here.length - 1);
          steps.push(`pressed "${here[index] ?? ""}"`);
          await press(plain, index); await press(translated, index);
        }
        let [a, b] = await settled([plain, translated]);
        compared += 1;
        let [gone, stale] = [onlyIn(a.words, b.words), onlyIn(b.words, a.words)];
        const same = (): boolean => (gone === "" || gone === already[0]) && (stale === "" || stale === already[1]) && a.focus === b.focus && a.dialogs === b.dialogs && !b.lost;
        if (same()) continue;
        // One of the two may only have had its answer later. Old words that nobody took away are still there after twelve seconds.
        const first = `${path} ${JSON.stringify(steps.slice(-3))}: only plain "${gone.slice(0, 120)}", only the other "${stale.slice(0, 120)}"`, given = Date.now() + 12_000;
        while (!same() && !b.lost && Date.now() < given) {
          await plain.waitForTimeout(1_000);
          [a, b] = await settled([plain, translated]);
          [gone, stale] = [onlyIn(a.words, b.words), onlyIn(b.words, a.words)];
        }
        if (same()) { late.push(first); continue; }
        differences.push({ page: path, steps: steps.slice(-6), onlyUntranslated: gone, onlyTranslated: stale, plainSays: a.words.join(" ").slice(0, 1500), otherSays: b.words.join(" ").slice(0, 1500), focus: a.focus === b.focus ? null : [a.focus, b.focus], dialogs: a.dialogs === b.dialogs ? null : [a.dialogs, b.dialogs], lost: b.lost });
        await open();
      }
      await plainContext.close();
      await otherContext.close();
    }
    mkdirSync("test-results/fuzz-monkey", { recursive: true });
    writeFileSync(`test-results/fuzz-monkey/${group.name.replaceAll(" ", "-")}-${String(SEED)}.json`, JSON.stringify({ seed: SEED, compared, differences, late, errors, skipped }, null, 2));
    process.stdout.write(`\n${group.name}: ${String(compared)} steps compared (${WAY}); words differ after ${String(differences.filter((one) => one.onlyTranslated !== "" || one.onlyUntranslated !== "").length)}, focus after ${String(differences.filter((one) => one.focus !== null).length)}, dialogs after ${String(differences.filter((one) => one.dialogs !== null).length)}, page lost after ${String(differences.filter((one) => one.lost).length)}; ${String(errors.length)} errors nobody caught; ${String(skipped.length)} times the two differed before the step.\n`);
    expect(compared).toBeGreaterThan(only === undefined ? 20 : 4);
  });
}
