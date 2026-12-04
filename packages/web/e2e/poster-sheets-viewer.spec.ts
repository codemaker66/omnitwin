import { readFileSync } from "node:fs";
import { createServer } from "node:http";
import { extname, resolve, sep } from "node:path";
import { expect, test as base, type Page } from "@playwright/test";

// The three poster review sheets (/posters/, /posters-weddings/, /posters-corporate-tours/) are static pages with
// their own Content-Security-Policy. This worker serves public/ over real HTTP with the header vercel.json gives them,
// so the shared chooser and viewer (public/posters/viewer.js) run as they do on venviewer.com.
interface HeaderRule { source: string; headers: { key: string; value: string }[] }

const test = base.extend<object, { sheets: string }>({
  sheets: [async ({ browserName: _browserName }, use) => {
    const web = resolve(import.meta.dirname, "..");
    const root = resolve(web, "public");
    const vercel = JSON.parse(readFileSync(resolve(web, "vercel.json"), "utf8")) as { headers: HeaderRule[] };
    const rule = vercel.headers.find((h) => h.source.startsWith("/:collection(posters|") && h.source.endsWith("/:path*"));
    if (rule === undefined) throw new Error("vercel.json has no header rule for the poster sheets");
    const pageHeaders = Object.fromEntries(rule.headers.map((h) => [h.key, h.value]));
    const mime: Record<string, string> = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css",
      ".json": "application/json", ".jpg": "image/jpeg" };
    const server = createServer((request, response) => {
      const pathname = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      const file = resolve(root, `.${decodeURIComponent(pathname)}`, ...(pathname.endsWith("/") ? ["index.html"] : []));
      if (!file.startsWith(`${root}${sep}`)) { response.writeHead(403).end(); return; }
      try {
        const body = readFileSync(file);
        response.writeHead(200, { ...pageHeaders, "Content-Type": mime[extname(file)] ?? "application/octet-stream", "Content-Length": body.length });
        response.end(body);
      } catch { response.writeHead(404).end(); }
    });
    await new Promise<void>((ready, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", ready); });
    const address = server.address();
    if (address === null || typeof address === "string") throw new Error("The sheet server did not bind");
    try {
      await use(`http://127.0.0.1:${String(address.port)}`);
    } finally {
      server.closeAllConnections();
      await new Promise<void>((closed) => { server.close(() => { closed(); }); });
    }
  }, { scope: "worker", timeout: 30_000 }],
});

function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on("console", (message) => { if (message.type() === "error") problems.push(message.text()); });
  page.on("pageerror", (error) => { problems.push(error.message); });
  return problems;
}

const codes = (page: Page): Promise<string[]> =>
  page.locator(".poster-card").evaluateAll((cards) => cards.map((card) => (card as HTMLElement).dataset["code"] ?? ""));

// No view outside the Hall is published yet (the first set was rejected on 4 Dec 2026). Until one is, the test gives
// GW03 a stand-in in the page it is served, its own poster images, so that the chooser and the viewer's second view
// are still exercised; nothing of the kind is in public/.
async function withStandIn(page: Page): Promise<void> {
  await page.route("**/posters-weddings/", async (route) => {
    const response = await route.fetch();
    const html = await response.text();
    const body = html.includes("data-outside=") ? html
      : html.replace('data-code="GW03"', 'data-code="GW03" data-outside="./images/GW03_full.jpg" data-outside-thumb="./images/GW03.jpg"');
    await route.fulfill({ response, body });
  });
}

test("the chooser opens the viewer in either view; the viewer switches, pages and closes onto its poster", async ({ page, sheets }) => {
  const problems = watch(page);
  await withStandIn(page);
  await page.goto(`${sheets}/posters-weddings/`);
  const card = page.locator(".poster-card[data-outside]").first();
  await expect(card).toHaveCount(1);
  const code = await card.getAttribute("data-code") ?? "";
  const all = await codes(page);
  const next = all[(all.indexOf(code) + 1) % all.length] ?? "";

  await card.locator(".poster-frame").click();
  await expect(page.locator(".pc-chooser")).toBeVisible();
  await expect(page.locator(".pc-opt").first()).toBeFocused();
  await page.keyboard.press("ArrowDown");
  await expect(page.locator('.pc-opt[data-mode="outside"]')).toBeFocused();
  await page.keyboard.press("Enter");

  const viewer = page.getByRole("dialog");
  await expect(viewer).toBeVisible();
  await expect(page).toHaveURL(new RegExp(`#${code}-outside$`));
  await expect(page.locator('.pv-mode[data-mode="outside"]')).toHaveAttribute("aria-pressed", "true");
  await expect(page.locator(".pv-dl")).toHaveAttribute("download", `Trades_Hall_${code}_outside_the_Hall.jpg`);
  await expect(page.locator(".sheet")).toHaveJSProperty("inert", true);

  await page.keyboard.press("o");
  await expect(page).toHaveURL(new RegExp(`#${code}$`));
  await expect(page.locator(".pv-dl")).toHaveAttribute("download", `Trades_Hall_${code}_A1.jpg`);

  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".pv-code")).toHaveText(next);
  await expect(page).toHaveURL(new RegExp(`#${next}(-outside)?$`));

  await page.keyboard.press("Escape");
  await expect(viewer).toBeHidden();
  await expect(page).toHaveURL(`${sheets}/posters-weddings/`);
  await expect(page.locator(`.poster-card[data-code="${next}"] .poster-frame`)).toBeFocused();
  expect(problems).toEqual([]);
});

test("a link opens its poster, and the back button closes the viewer", async ({ page, sheets }) => {
  const problems = watch(page);
  await page.goto(`${sheets}/posters-corporate-tours/`);
  await page.locator('.poster-card[data-code="C02"] .poster-frame').click();
  await expect(page).toHaveURL(/#C02$/);
  await page.goBack();
  await expect(page.getByRole("dialog")).toBeHidden();
  await expect(page).toHaveURL(`${sheets}/posters-corporate-tours/`);

  await page.goto(`${sheets}/posters-corporate-tours/#T02`);
  await expect(page.getByRole("dialog")).toBeVisible();
  await expect(page.locator(".pv-code")).toHaveText("T02");
  await expect(page.locator(".pv-dl")).toHaveAttribute("download", "Trades_Hall_T02_A1.jpg");
  expect(problems).toEqual([]);
});

test("on the combined sheet the viewer pages only through the posters the filter shows", async ({ page, sheets }) => {
  const problems = watch(page);
  await page.goto(`${sheets}/posters/`);
  await page.locator('.filter-pill[data-filter="corporate"]').click();
  await expect(page.locator('[data-section="weddings"]')).toBeHidden();
  await page.locator('.poster-card[data-code="C04"] .poster-frame').click();
  await expect(page.locator(".pv-counter")).toHaveText("4 / 4");
  await page.keyboard.press("ArrowRight");
  await expect(page.locator(".pv-code")).toHaveText("C01");
  await expect(page.locator(".pv-counter")).toHaveText("1 / 4");
  await page.keyboard.press("Escape");
  await page.locator('.filter-pill[data-filter="all"]').click();
  await expect(page.locator('[data-section="weddings"]')).toBeVisible();
  expect(problems).toEqual([]);
});

test.describe("on a 360-pixel phone", () => {
  test.use({ viewport: { width: 360, height: 740 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true });

  test("every sheet fits the screen, the viewer's controls fit it, and a swipe moves to the next poster", async ({ page, sheets }) => {
    const problems = watch(page);
    for (const sheet of ["posters-weddings", "posters-corporate-tours", "posters"]) {
      await page.goto(`${sheets}/${sheet}/`);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, sheet).toBe(0);
    }
    await page.goto(`${sheets}/posters-weddings/#FW01`);
    await expect(page.getByRole("dialog")).toBeVisible();
    const outside = await page.evaluate(() => {
      const width = window.innerWidth;
      return [".pv-head", ".pv-tools", ".pv-close", ".pv-slide[aria-hidden='false'] .pv-frame"]
        .map((selector) => [selector, document.querySelector(selector)?.getBoundingClientRect()] as const)
        .filter(([, box]) => box === undefined || box.left < -0.5 || box.right > width + 0.5)
        .map(([selector]) => selector);
    });
    expect(outside).toEqual([]);

    const frame = await page.locator(".pv-slide[aria-hidden='false'] .pv-frame").boundingBox();
    if (frame === null) throw new Error("the viewer shows no frame");
    const cdp = await page.context().newCDPSession(page);
    const y = frame.y + frame.height / 2;
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: frame.x + frame.width * 0.8, y, id: 1 }] });
    for (let step = 1; step <= 10; step += 1) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: frame.x + frame.width * (0.8 - step * 0.07), y, id: 1 }] });
    }
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
    await expect(page.locator(".pv-code")).toHaveText("FW02");
    await expect(page).toHaveURL(/#FW02$/);
    expect(problems).toEqual([]);
  });
});
