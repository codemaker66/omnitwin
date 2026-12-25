import { expect, test, type Page } from "@playwright/test";
import { signInAs } from "./support/planner-save-server.js";
import { unreadableText } from "./support/readability.js";

// Pictures of the internal preview page at phone, tablet and desktop size.
const OUT = process.env.LAB_OUT ?? "test-results";
const API = "http://localhost:3001";
const SIZES = [[390, 844], [768, 1024], [1024, 768], [1121, 800], [1440, 900]] as const;
const refused = { status: 401, json: { error: "Authentication required", code: "UNAUTHORIZED" } };

async function serve(page: Page, answer: "none" | "refused" | "broken"): Promise<void> {
  await page.route(`${API}/ai/status*`, (route) => { void route.fulfill(refused); });
  await page.route(`${API}/truth-mode/summary*`, (route) => { void route.fulfill(refused); });
  await page.route(`${API}/assets/runtime-packages/latest*`, (route) => {
    void route.fulfill(answer === "none" ? { json: { data: null } } : answer === "refused" ? refused : { status: 500, json: { error: "Internal server error", code: "INTERNAL" } });
  });
}

async function settle(page: Page): Promise<void> {
  await page.evaluate(() => document.fonts.ready.then(() => undefined));
  await expect(page.locator("canvas")).toHaveAttribute("data-backend", /^(webgpu|webgl2)$/u, { timeout: 30_000 });
  await page.waitForTimeout(700);
}

for (const [width, height] of SIZES) {
  test(`the page at ${String(width)}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await serve(page, "none");
    await page.goto("/dev/trades-hall-visual");
    await settle(page);
    await page.screenshot({ path: `${OUT}/page-${String(width)}.png` });
    const boxes = await page.evaluate(() => Object.fromEntries([".visual-topbar", ".visual-evidence-line", ".visual-stage", ".visual-bottom", ".visual-phase-card", ".visual-panel"].map((one) => {
      const box = document.querySelector(one)?.getBoundingClientRect();
      return [one, box === undefined ? "none" : [box.x, box.y, box.width, box.height].map((n) => Math.round(n)).join(" ")];
    })));
    console.log(`BOXES ${String(width)}: ${JSON.stringify(boxes)}`);
    // A whole phase card can be seen, or scrolled to with the page.
    const shell = page.locator(".visual-shell");
    const card = page.locator(".visual-phase-card").first();
    if (width > 1120) {
      const cut = await card.evaluate((one) => { const box = one.getBoundingClientRect(), band = one.closest(".visual-bottom")?.getBoundingClientRect(); return band === undefined ? 0 : Math.round(box.bottom - band.bottom); });
      console.log(`CARD ${String(width)}: its foot is ${String(cut)} px below the band's`);
    } else {
      await shell.evaluate((one) => { one.scrollTop = 420; });
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${OUT}/page-${String(width)}-scrolled.png` });
      await shell.evaluate((one) => { one.scrollTop = one.scrollHeight; });
      await page.waitForTimeout(200);
      await page.screenshot({ path: `${OUT}/page-${String(width)}-foot.png` });
      await shell.evaluate((one) => { one.scrollTop = 0; });
      await page.locator(".visual-topbar").hover();
      await page.mouse.wheel(0, 300);
      await expect.poll(() => shell.evaluate((one) => Math.round(one.scrollTop)), { message: "the page scrolls from its top bar" }).toBeGreaterThan(200);
      await shell.evaluate((one) => { one.scrollTop = 0; });
    }
    await page.getByRole("button", { name: "Expand Overlay controls" }).click();
    await page.waitForTimeout(300);
    await page.screenshot({ path: `${OUT}/page-${String(width)}-overlays.png` });
    expect.soft(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth), "not wider than the screen").toBeLessThanOrEqual(1);
    // The helper lays the page's see-through panels on white: here they lie on black, so its answers are read, not asserted.
    for (const part of [".visual-topbar", ".visual-bottom", ".visual-panel"]) {
      console.log(`TEXT ${String(width)} ${part}: ${JSON.stringify(await unreadableText(page, part, part))}`);
    }
  });

  test(`a room without an outline, and a refused package, at ${String(width)}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await serve(page, "refused");
    await page.goto("/dev/trades-hall-visual?venue=trades-hall&room=lady-convenors-room");
    await settle(page);
    await expect(page.getByText("No outline is recorded for the Lady Convenor's Room. Neither the room nor its planning overlays are drawn.")).toBeVisible();
    await expect(page.getByText("The registered package was not read: only a signed-in Venviewer administrator can load it.").first()).toBeVisible();
    await page.screenshot({ path: `${OUT}/no-outline-${String(width)}.png` });
  });
}

for (const [width, height] of [[390, 844], [1121, 900], [1440, 900]] as const) {
  test(`a capture on its way, and one that cannot be drawn, at ${String(width)}`, async ({ page }) => {
    test.setTimeout(120_000);
    await page.setViewportSize({ width, height });
    await serve(page, "none");
    let fail: (() => void) | undefined;
    const held = new Promise<void>((resolve) => { fail = resolve; });
    await page.route("**/splats/trades-hall/**", async (route) => { await held; await route.fulfill({ status: 404, body: "" }); });
    await page.goto("/dev/trades-hall-visual?venue=trades-hall&room=reception-room&staged=1");
    await expect(page.getByText(/Loading runtime asset chunks/u).first()).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}/capture-loading-${String(width)}.png` });
    if (width > 1120) {
      const said = await page.locator(".visual-runtime-status").evaluate((one) => [one.scrollWidth - one.clientWidth, one.scrollHeight - one.clientHeight]);
      expect.soft(said, "how far it has come is said whole").toEqual([0, 0]);
    } else {
      await page.getByRole("button", { name: "Expand Visual layer" }).click();
      await page.waitForTimeout(300);
      await page.screenshot({ path: `${OUT}/capture-loading-${String(width)}-layer.png` });
    }
    await expect(page.getByText("The capture is drawn without the outline.")).toBeVisible();
    fail?.();
    await expect(page.getByText("The capture is drawn without the outline.")).toHaveCount(0, { timeout: 30_000 });
    await expect(page.getByRole("button", { name: "Hybrid", exact: true })).toHaveAttribute("aria-pressed", "true");
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${OUT}/capture-failed-${String(width)}.png` });
    console.log(`FAILED ${String(width)}: ${await page.locator(width > 1120 ? ".visual-runtime-status" : ".visual-evidence-line").innerText()}`);
  });
}

test("the showcase deck looks as before", async ({ page }) => {
  // Venviewer's own administrators alone may open it.
  await signInAs(page, { id: "00000000-0000-4000-8000-0000000000a1", email: "deck@venviewer.test", role: "admin", platformRole: "admin", venueId: null, name: "Deck Reader" });
  for (const [width, height] of [[390, 844], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await page.goto("/demo");
    await expect(page.locator(".demo-showcase")).toBeVisible({ timeout: 30_000 });
    await page.waitForTimeout(900);
    await page.screenshot({ path: `${OUT}/deck-${String(width)}.png` });
  }
});
